/*
 * Recette du lot 8 bis, sans rien écrire ailleurs que dans une base locale jetable.
 *
 *   npm run recette:lot8bis
 *
 * 1. Crée une base PGlite migrée comme la production (tests/aide/base-test.ts). Légère en
 *    mémoire : de la table Commerciaux seulement (lue et convertie par le code de la
 *    collecte), et des appels Flunter et Aircall (GET /v1/calls seulement) depuis le
 *    09/11/2026, premier jour de la fenêtre de 28 jours du 07/12/2026. Ni transactions,
 *    ni inscriptions, ni clients. PHONE_HASH_SECRET hache les numéros (jamais affiché).
 * 2. Pour chaque jour ouvré du 07/12 au 18/12/2026 : alertes_activite(jour) (la fonction
 *    du moteur) est comparée, commercial par commercial, à un recalcul INDÉPENDANT écrit
 *    ici sur les tables brutes des collectes, sans aucune fonction SQL du dashboard :
 *    Commerciaux relus bruts dans Airtable (statut, périmètre, email), rattachement par
 *    email (C25), sortants, doublons C3, jours ouvrés C6, premier appel (B), moyenne sur
 *    28 jours sans jours sans appel (C) : tous réécrits.
 * 3. Les moyennes de la semaine (moyennes_activite_semaine) des semaines du 07/12 et du
 *    14/12 sont comparées au même recalcul.
 * 4. Trois cas vérifiés un par un dans les appels bruts.
 * 5. Une absence fictive (base locale seulement) : alertes supprimées le jour absent,
 *    moyennes recalculées sans ces jours, comparées au recalcul indépendant.
 * N'affiche que des comptes, des heures et des libellés anonymes (commercial n°1, n°2…) :
 * jamais un nom, un email, un numéro ni un identifiant Airtable.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { lireEnregistrements } from '../src/lib/airtable/lecture.ts';
import { lireSchemaAirtable } from '../src/lib/airtable/schema.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { CHAMPS_LUS, creerConvertisseurs } from '../src/lib/collecte/airtable/conversion.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette lot 8 bis : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}

const jeton = exiger('AIRTABLE_TOKEN');
exiger('PHONE_HASH_SECRET');
exiger('FLUNTER_API_KEY');

const C = AIRTABLE.tables.commerciaux;
const DEBUT_APPELS = '2026-11-09';
const PREMIER_JOUR = '2026-12-07';
const DERNIER_JOUR = '2026-12-18';

// ---------- 1 : base locale, commerciaux et appels réels ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
{
  const schema = await lireSchemaAirtable({ baseId: AIRTABLE.base.id, jeton });
  const convertir = creerConvertisseurs(schema);
  const lignes = (await lireEnregistrements({ baseId: AIRTABLE.base.id, table: C, champs: [...CHAMPS_LUS.commerciaux], jeton }))
    .map((e) => convertir.commercial(e).ligne)
    .filter((l) => l.statut === 'actif');
  await creerDepotAirtablePglite(base, horloge).enregistrer('airtable_commerciaux', lignes);
  console.log(`commerciaux actifs chargés (code de la collecte) : ${lignes.length}`);
}
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const depotAppels = creerDepotAppelsPglite(base, horloge);
const repriseJours = Math.ceil((Date.now() - Date.parse(`${DEBUT_APPELS}T00:00:00Z`)) / 86_400_000) + 1;
let t0 = Date.now();
const flunter = await executerCollecteFlunter({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
console.log(`collecte flunter : ${flunter.statut === 'succes' ? `${flunter.lignes} appels en ${((Date.now() - t0) / 1000).toFixed(0)} s` : flunter.message}`);
t0 = Date.now();
const aircall = await executerCollecteAircall({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
console.log(`collecte aircall : ${aircall.statut === 'succes' ? `${aircall.lignes} appels en ${((Date.now() - t0) / 1000).toFixed(0)} s` : aircall.message}`);
console.log(`mémoire utilisée (rss) : ${Math.round(process.memoryUsage().rss / 1_048_576)} Mo`);

let ecarts = 0;
function ligne(cle: string, attendu: string, obtenu: string) {
  const ok = attendu === obtenu;
  if (!ok) ecarts++;
  console.log(`${cle} | ${attendu} | ${obtenu} | ${ok ? '0' : 'ÉCART'}`);
}

// ---------- 2 : recalcul indépendant ----------
// Commerciaux relus bruts (sans la conversion de la collecte) : actifs, email normalisé unique.
type Brut = { id: string; fields: Record<string, unknown> };
async function lireBrut(tableId: string, champs: string[]): Promise<Brut[]> {
  const tout: Brut[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${tableId}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const c of champs) url.searchParams.append('fields[]', c);
    if (offset) url.searchParams.set('offset', offset);
    const reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    if (!reponse.ok) throw new Error(`recette, lecture brute ${tableId} : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: Brut[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
  } while (offset);
  return tout;
}
const normaliserEmail = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() || null : null);
const actifs = (await lireBrut(C.id, [C.champs.email.id, C.champs.statut.id, C.champs.perimetre.id])).filter(
  (r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom,
);
const parEmailListe = new Map<string, string[]>();
for (const r of actifs) {
  const e = normaliserEmail(r.fields[C.champs.email.id]);
  if (e) parEmailListe.set(e, [...(parEmailListe.get(e) ?? []), r.id]);
}
const parEmail = new Map([...parEmailListe].filter(([, l]) => l.length === 1).map(([e, l]) => [e, l[0]!]));
// C7, C8 : bloc Équipe = périmètre « Équipe » seul (ni « CA seulement » ni freelances).
const equipe = actifs.filter((r) => r.fields[C.champs.perimetre.id] === C.champs.perimetre.options.equipe.nom).map((r) => r.id).sort();
const libelle = new Map(equipe.map((id, i) => [id, `commercial n°${i + 1}`]));
console.log(`\ncommerciaux actifs relus bruts : ${actifs.length} ; bloc Équipe : ${equipe.length}`);

// Jours ouvrés (C6) réécrits : lundi-vendredi, fériés fixes, lundi de Pâques, Ascension, lundi de Pentecôte.
function paques(annee: number): Date {
  const a = annee % 19, b = Math.floor(annee / 100), c = annee % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(annee, mois - 1, jour));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusJours = (jour: string, n: number) => iso(new Date(Date.parse(`${jour}T00:00:00Z`) + n * 86_400_000));
function feries(annee: number): Set<string> {
  const p = iso(paques(annee));
  return new Set([...['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((md) => `${annee}-${md}`), plusJours(p, 1), plusJours(p, 39), plusJours(p, 50)]);
}
const estOuvre = (jour: string) => {
  const js = new Date(`${jour}T00:00:00Z`).getUTCDay();
  return js !== 0 && js !== 6 && !feries(Number(jour.slice(0, 4))).has(jour);
};
const ouvresEntre = (debut: string, fin: string) => {
  const r: string[] = [];
  for (let j = debut; j <= fin; j = plusJours(j, 1)) if (estOuvre(j)) r.push(j);
  return r;
};

// Heure de Paris réécrite par Intl (jour, minute et secondes depuis minuit).
const FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function paris(instant: Date) {
  const p = Object.fromEntries(FORMAT.formatToParts(instant).map((x) => [x.type, x.value]));
  return { jour: `${p.year}-${p.month}-${p.day}`, minute: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, hms: `${p.hour}:${p.minute}:${p.second}`, ms: instant.getUTCMilliseconds() };
}

// Appels bruts des tables des collectes : sortants, rattachés par email ; doublons C3 réécrits
// (même commercial, même numéro haché, même minute de Paris : Aircall, puis le plus tôt, puis
// le plus petit identifiant ; un appel sans numéro n'est jamais un doublon).
type Appel = { source: string; id: string; commercial: string; hache: string | null; debut: Date; priorite: number };
const appels: Appel[] = [];
{
  const { rows: ac } = await base.query<{ call_id: string; email: string | null; numero_hache: string | null; started_at: Date }>(
    `select a.call_id::text, u.email, a.numero_hache, a.started_at from aircall_calls a join aircall_utilisateurs u on u.aircall_user_id = a.aircall_user_id where a.direction = 'outbound'`,
  );
  for (const a of ac) {
    const c = parEmail.get(normaliserEmail(a.email) ?? '');
    if (c) appels.push({ source: 'aircall', id: a.call_id, commercial: c, hache: a.numero_hache, debut: a.started_at, priorite: 1 });
  }
  const { rows: fl } = await base.query<{ uuid: string; email: string | null; numero_hache: string | null; debut: Date }>(
    `select f.uuid, u.email, f.numero_hache, f.debut from flunter_calls f join flunter_utilisateurs u on u.uuid = f.flunter_user_uuid where not f.est_entrant`,
  );
  for (const f of fl) {
    const c = parEmail.get(normaliserEmail(f.email) ?? '');
    if (c) appels.push({ source: 'flunter', id: f.uuid, commercial: c, hache: f.numero_hache, debut: f.debut, priorite: 2 });
  }
}
const gardes = new Map<string, Appel>();
const avant = (x: Appel, y: Appel) => (x.priorite !== y.priorite ? x.priorite < y.priorite : x.debut.getTime() !== y.debut.getTime() ? x.debut < y.debut : x.id < y.id);
const retenus: Appel[] = [];
for (const a of appels) {
  if (a.hache === null) {
    retenus.push(a);
    continue;
  }
  const cle = `${a.commercial}|${a.hache}|${paris(a.debut).minute}`;
  const g = gardes.get(cle);
  if (!g || avant(a, g)) gardes.set(cle, a);
}
retenus.push(...gardes.values());
console.log(`appels sortants rattachés : ${appels.length} ; après doublons C3 : ${retenus.length}`);

// Par commercial et jour de Paris : nombre d'appels et premier appel.
type Jour = { nb: number; premier: Date };
const parJour = new Map<string, Jour>();
for (const a of retenus) {
  const k = `${a.commercial}|${paris(a.debut).jour}`;
  const j = parJour.get(k);
  if (!j) parJour.set(k, { nb: 1, premier: a.debut });
  else {
    j.nb++;
    if (a.debut < j.premier) j.premier = a.debut;
  }
}

// Réglages lus en base (la recette compare les règles, pas les valeurs par défaut).
const { rows: reg } = await base.query<{ cle: string; valeur: string }>(
  `select cle, valeur::text from reglages where cle in ('heure_limite_premier_appel', 'seuil_baisse_activite_pct', 'jours_min_moyenne_activite')`,
);
const R = Object.fromEntries(reg.map((r) => [r.cle, Number(r.valeur)]));
const limiteSecondes = Math.trunc(R.heure_limite_premier_appel! / 100) * 3600 + (R.heure_limite_premier_appel! % 100) * 60;
console.log(`réglages : heure limite ${R.heure_limite_premier_appel}, seuil ${R.seuil_baisse_activite_pct} %, minimum ${R.jours_min_moyenne_activite} jours`);

type Attendu = { etat: string; nb: number; heure: string | null; tardif: boolean | null; jours: number; total: number; evaluee: boolean; baisse: boolean | null };
function attendu(commercial: string, jour: string, absents: Set<string>): Attendu {
  if (absents.has(`${commercial}|${jour}`)) return { etat: 'absent', nb: parJour.get(`${commercial}|${jour}`)?.nb ?? 0, heure: null, tardif: null, jours: 0, total: 0, evaluee: false, baisse: null };
  const j = parJour.get(`${commercial}|${jour}`);
  let jours = 0;
  let total = 0;
  for (const d of ouvresEntre(plusJours(jour, -28), plusJours(jour, -1))) {
    const x = parJour.get(`${commercial}|${d}`);
    if (x && !absents.has(`${commercial}|${d}`)) {
      jours++;
      total += x.nb;
    }
  }
  if (!j) return { etat: 'sans_appel', nb: 0, heure: null, tardif: null, jours, total, evaluee: false, baisse: null };
  const p = paris(j.premier);
  const [h, m, s] = p.hms.split(':').map(Number) as [number, number, number];
  const secondes = h * 3600 + m * 60 + s;
  const tardif = secondes > limiteSecondes || (secondes === limiteSecondes && p.ms > 0);
  const evaluee = jours >= R.jours_min_moyenne_activite!;
  return { etat: 'present', nb: j.nb, heure: p.hms, tardif, jours, total, evaluee, baisse: evaluee ? j.nb * 100 * jours <= total * (100 - R.seuil_baisse_activite_pct!) : null };
}

type Ligne = { commercial_record_id: string; etat: string; nb_appels: number; heure_premier_appel: string | null; premier_appel_tardif: boolean | null; jours_retenus: number; total_appels_retenus: number; activite_evaluee: boolean; activite_en_baisse: boolean | null };
async function base8bis(jour: string): Promise<Ligne[]> {
  return (await base.query<Ligne>(
    `select commercial_record_id, etat, nb_appels, heure_premier_appel, premier_appel_tardif, jours_retenus, total_appels_retenus, activite_evaluee, activite_en_baisse from alertes_activite($1::date)`,
    [jour],
  )).rows;
}

const JOURS = ouvresEntre(PREMIER_JOUR, DERNIER_JOUR);
console.log(`\n=== Partie 2 : alertes des jours ouvrés du ${PREMIER_JOUR} au ${DERNIER_JOUR} (${JOURS.length} jours) ===`);
console.log('clé | recalcul indépendant | base | écart');
const declenchesB: string[] = [];
const declenchesC: string[] = [];
const totaux = { b: 0, c: 0, sansAppel: 0, nonEvaluee: 0 };
async function comparerJour(jour: string, absents: Set<string>, prefixe = '') {
  const lignes = await base8bis(jour);
  const parCommercial = new Map(lignes.map((l) => [l.commercial_record_id, l]));
  const r = { b: [] as string[], c: [] as string[], sansAppel: [] as string[], nonEvaluee: [] as string[], differences: 0 };
  ligne(`${prefixe}${jour} commerciaux évalués`, String(equipe.length), String(lignes.length));
  for (const id of equipe) {
    const a = attendu(id, jour, absents);
    const l = parCommercial.get(id);
    const vu: Attendu | null = l
      ? { etat: l.etat, nb: l.nb_appels, heure: l.heure_premier_appel, tardif: l.premier_appel_tardif, jours: l.jours_retenus, total: l.total_appels_retenus, evaluee: l.activite_evaluee, baisse: l.activite_en_baisse }
      : null;
    if (a.etat === 'absent' && vu) {
      vu.heure = null;
      vu.tardif = null;
      vu.jours = 0;
      vu.total = 0;
    }
    if (JSON.stringify(a) !== JSON.stringify(vu)) {
      r.differences++;
      console.log(`  écart ${jour} ${libelle.get(id)} : recalcul ${JSON.stringify(a)} / base ${JSON.stringify(vu)}`);
    }
    if (a.tardif) r.b.push(id);
    if (a.baisse) r.c.push(id);
    if (a.etat === 'sans_appel') r.sansAppel.push(id);
    if (a.etat === 'present' && !a.evaluee) r.nonEvaluee.push(id);
  }
  ligne(`${prefixe}${jour} commerciaux en écart (tous champs)`, '0', String(r.differences));
  return r;
}
for (const jour of JOURS) {
  const r = await comparerJour(jour, new Set());
  totaux.b += r.b.length;
  totaux.c += r.c.length;
  totaux.sansAppel += r.sansAppel.length;
  totaux.nonEvaluee += r.nonEvaluee.length;
  declenchesB.push(...r.b.map((id) => `${id}|${jour}`));
  declenchesC.push(...r.c.map((id) => `${id}|${jour}`));
  console.log(`  ${jour} : premier appel tardif ${r.b.map((id) => libelle.get(id)).join(', ') || 'aucun'} ; activité en baisse ${r.c.map((id) => libelle.get(id)).join(', ') || 'aucun'} ; sans appel ${r.sansAppel.length} ; non évaluée (moins de ${R.jours_min_moyenne_activite} jours) ${r.nonEvaluee.length}`);
}
console.log(`totaux sur la période : premier appel tardif ${totaux.b} ; activité en baisse ${totaux.c} ; sans appel ${totaux.sansAppel} ; non évaluée ${totaux.nonEvaluee}`);

// ---------- 3 : moyennes de la semaine ----------
type Moy = { commercial_record_id: string; appels_jours_ouvres: number; appels_par_jour: string | null; heure_moyenne_premier_appel: string | null; jours_retenus: number; jours_absence: number };
async function comparerSemaine(lundi: string, absents: Set<string>, prefixe = '') {
  const { rows } = await base.query<Moy>(
    `select commercial_record_id, appels_jours_ouvres, appels_par_jour::text, heure_moyenne_premier_appel, jours_retenus, jours_absence from moyennes_activite_semaine($1::date, $2::date) where bloc = 'equipe'`,
    [lundi, plusJours(lundi, 7)],
  );
  let differences = 0;
  for (const id of equipe) {
    const jours = ouvresEntre(lundi, plusJours(lundi, 6));
    const presents = jours.filter((j) => !absents.has(`${id}|${j}`));
    const avec = presents.map((j) => parJour.get(`${id}|${j}`)).filter((x): x is Jour => x !== undefined);
    const nb = avec.reduce((s, x) => s + x.nb, 0);
    const parJourMoy = presents.length > 0 ? (Math.floor((nb * 10) / presents.length + 0.5) / 10).toFixed(1) : null;
    let heure: string | null = null;
    if (avec.length > 0) {
      const sec = avec.map((x) => {
        const [h, m, s] = paris(x.premier).hms.split(':').map(Number) as [number, number, number];
        return h * 3600 + m * 60 + s + paris(x.premier).ms / 1000;
      });
      const moy = Math.floor(sec.reduce((a, b) => a + b, 0) / sec.length + 0.5);
      heure = `${String(Math.floor(moy / 3600)).padStart(2, '0')}:${String(Math.floor((moy % 3600) / 60)).padStart(2, '0')}`;
    }
    const a = { nb, parJourMoy, heure, retenus: presents.length, absence: jours.length - presents.length };
    const l = rows.find((x) => x.commercial_record_id === id);
    const vu = l ? { nb: l.appels_jours_ouvres, parJourMoy: l.appels_par_jour, heure: l.heure_moyenne_premier_appel, retenus: l.jours_retenus, absence: l.jours_absence } : null;
    if (JSON.stringify(a) !== JSON.stringify(vu)) {
      differences++;
      console.log(`  écart semaine du ${lundi} ${libelle.get(id)} : recalcul ${JSON.stringify(a)} / base ${JSON.stringify(vu)}`);
    }
  }
  ligne(`${prefixe}semaine du ${lundi} : commerciaux en écart (appels, appels par jour, heure moyenne, jours retenus, absences)`, '0', String(differences));
  const somme = equipe.reduce((s, id) => s + (rows.find((x) => x.commercial_record_id === id)?.appels_jours_ouvres ?? 0), 0);
  console.log(`  semaine du ${lundi} : ${somme} appels passés les jours ouvrés (bloc Équipe, base)`);
}
console.log('\n=== Partie 3 : moyennes de la semaine (jours ouvrés terminés) ===');
for (const lundi of ['2026-12-07', '2026-12-14']) await comparerSemaine(lundi, new Set());
{
  const id = (declenchesC[0] ?? declenchesB[0])?.split('|')[0];
  const { rows } = await base.query(
    `select appels_par_jour::text, heure_moyenne_premier_appel, jours_retenus, jours_absence from moyennes_activite_semaine('2026-12-07', '2026-12-14') where commercial_record_id = $1`,
    [id],
  );
  if (id) console.log(`  semaine du 07/12, ${libelle.get(id)} sans absence (base) : ${JSON.stringify(rows[0])}`);
}

// ---------- 4 : trois cas un par un dans les appels bruts ----------
console.log('\n=== Partie 4 : trois cas vérifiés dans les appels bruts ===');
function detail(id: string, jour: string) {
  const bruts = appels.filter((a) => a.commercial === id && paris(a.debut).jour === jour).sort((x, y) => x.debut.getTime() - y.debut.getTime());
  const parSource = (s: string) => bruts.filter((a) => a.source === s).length;
  const doublons = bruts.length - retenus.filter((a) => a.commercial === id && paris(a.debut).jour === jour).length;
  console.log(`  ${libelle.get(id)} le ${jour} : ${bruts.length} appels sortants bruts (Aircall ${parSource('aircall')}, Flunter ${parSource('flunter')}), doublons C3 ${doublons}, retenus ${bruts.length - doublons}`);
  console.log(`    trois premiers appels bruts (heure de Paris, source) : ${bruts.slice(0, 3).map((a) => `${paris(a.debut).hms} ${a.source}`).join(' ; ') || 'aucun'}`);
}
const casB = declenchesB[0];
const casC = declenchesC[0];
if (casB) {
  const [id, jour] = casB.split('|') as [string, string];
  console.log(`cas 1 : premier appel tardif`);
  detail(id, jour);
  const l = (await base8bis(jour)).find((x) => x.commercial_record_id === id)!;
  ligne('  cas 1 : heure du premier appel (brut / base)', paris(parJour.get(`${id}|${jour}`)!.premier).hms, String(l.heure_premier_appel));
} else console.log('cas 1 : aucun premier appel tardif sur la période');
if (casC) {
  const [id, jour] = casC.split('|') as [string, string];
  console.log(`cas 2 : activité en baisse`);
  detail(id, jour);
  const fen = ouvresEntre(plusJours(jour, -28), plusJours(jour, -1));
  console.log(`    fenêtre : ${fen.length} jours ouvrés ; appels par jour : ${fen.map((d) => parJour.get(`${id}|${d}`)?.nb ?? 0).join(' ')}`);
  const l = (await base8bis(jour)).find((x) => x.commercial_record_id === id)!;
  ligne('  cas 2 : jours retenus / total (brut / base)', `${fen.filter((d) => parJour.has(`${id}|${d}`)).length}/${fen.reduce((s, d) => s + (parJour.get(`${id}|${d}`)?.nb ?? 0), 0)}`, `${l.jours_retenus}/${l.total_appels_retenus}`);
} else console.log('cas 2 : aucune activité en baisse sur la période');
{
  const nonDeclenche = JOURS.flatMap((j) => equipe.map((id) => `${id}|${j}`)).find((k) => {
    const [id, jour] = k.split('|') as [string, string];
    const a = attendu(id, jour, new Set());
    return a.etat === 'present' && a.evaluee && !a.tardif && !a.baisse;
  });
  if (nonDeclenche) {
    const [id, jour] = nonDeclenche.split('|') as [string, string];
    console.log('cas 3 : présent, évalué, aucune alerte');
    detail(id, jour);
    const a = attendu(id, jour, new Set());
    console.log(`    ${a.nb} appels contre une moyenne de ${(a.total / a.jours).toFixed(2)} sur ${a.jours} jours (seuil de déclenchement ≤ ${((a.total / a.jours) * (1 - R.seuil_baisse_activite_pct! / 100)).toFixed(2)})`);
  }
}

// ---------- 5 : absence fictive (base locale seulement) ----------
console.log('\n=== Partie 5 : absence fictive ===');
const cible = (casC ?? casB)?.split('|') as [string, string] | undefined;
if (cible) {
  const [id, jour] = cible;
  // Absence du jour évalué et des deux jours ouvrés d'avant : le jour sort des alertes, les deux autres de la moyenne.
  const avantJour = ouvresEntre(plusJours(jour, -10), plusJours(jour, -1)).slice(-2);
  const du = avantJour[0]!;
  await base.query(`select ajouter_absence('recette-lot8bis', $1, $2::date, $3::date)`, [id, du, jour]);
  const absents = new Set(ouvresEntre(du, jour).map((d) => `${id}|${d}`));
  console.log(`absence fictive de ${libelle.get(id)} du ${du} au ${jour} (${absents.size} jours ouvrés)`);
  const l = (await base8bis(jour)).find((x) => x.commercial_record_id === id)!;
  ligne(`  ${jour} : état`, 'absent', l.etat);
  ligne(`  ${jour} : alertes (tardif, baisse)`, 'null,null', `${l.premier_appel_tardif},${l.activite_en_baisse}`);
  // Jours suivants de la période : moyennes recalculées sans les jours d'absence.
  for (const j of JOURS.filter((x) => x > jour)) await comparerJour(j, absents, 'avec absence : ');
  const lendemain = JOURS.find((x) => x > jour);
  if (lendemain) {
    const sans = attendu(id, lendemain, new Set());
    const avec = (await base8bis(lendemain)).find((x) => x.commercial_record_id === id)!;
    console.log(`  ${lendemain}, ${libelle.get(id)} : moyenne sans absence ${sans.total}/${sans.jours} = ${(sans.total / sans.jours).toFixed(2)} ; avec absence (base) ${avec.total_appels_retenus}/${avec.jours_retenus} = ${(avec.total_appels_retenus / avec.jours_retenus).toFixed(2)} ; alerte baisse ${String(sans.baisse)} → ${String(avec.activite_en_baisse)}`);
  }
  {
    const { rows } = await base.query<{ appels_par_jour: string | null; heure_moyenne_premier_appel: string | null; jours_retenus: number; jours_absence: number }>(
      `select appels_par_jour::text, heure_moyenne_premier_appel, jours_retenus, jours_absence from moyennes_activite_semaine('2026-12-07', '2026-12-14') where commercial_record_id = $1`,
      [id],
    );
    console.log(`  semaine du 07/12, ${libelle.get(id)} avec absence (base) : ${JSON.stringify(rows[0])}`);
  }
  await comparerSemaine(PREMIER_JOUR <= jour && jour < '2026-12-14' ? '2026-12-07' : '2026-12-14', absents, 'avec absence : ');
  await base.query(`select supprimer_absence('recette-lot8bis', id) from absences`);
  const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from reglages_journal where objet = 'absence'`);
  ligne('  journal : ajout et suppression de l’absence fictive', '2', String(rows[0]!.n));
} else console.log('aucune alerte sur la période : pas de cas pour l’absence fictive');

console.log(`\nécarts au total : ${ecarts}`);
await base.close();
process.exit(ecarts === 0 ? 0 : 1);
