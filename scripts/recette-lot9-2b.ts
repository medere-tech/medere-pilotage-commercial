/*
 * Recette des lots 9.2a et 9.2b (Semaine en cours, Mois en cours, Historique, côté base), sans rien écrire
 * ailleurs que dans une base locale jetable.
 *
 *   npm run recette:lot9-2b
 *   npm run recette:lot9-2b -- --lundi 2026-12-14 --mois 2026-11-01
 *
 * 1. Base PGlite migrée comme la production, VRAIES collectes en lecture seule : Airtable,
 *    Flunter et Aircall (GET /v1/calls seulement).
 * 2. Les mêmes sources relues BRUTES ; règles du cadrage réécrites ici (centimes entiers).
 * 3. Une semaine et un mois réels, jour par jour et par personne ; projections comme si l'on
 *    était au milieu de la période ; chiffres clés de l'Historique ; rythme d'appels ; enfin,
 *    objectifs INVENTÉS saisis dans la base locale : prorata, statuts, alerte de mi-mois ;
 *    et l'effet des trois réponses à Q36, ancienne règle face à la nouvelle.
 * N'affiche que des comptes, des montants et « commercial n°1 » : jamais un nom, un email ni un numéro.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { normaliserE164 } from '../src/lib/appels/hachage.ts';
import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { lireAppelsAircall } from '../src/lib/collecte/appels/aircall.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { lireAppelsFlunter } from '../src/lib/collecte/appels/flunter.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette lot 9.2b : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}
const option = (nom: string, defaut: string) => {
  const i = process.argv.indexOf(nom);
  return i > 0 ? process.argv[i + 1]! : defaut;
};
const LUNDI = option('--lundi', '2026-12-14');
const MOIS = option('--mois', '2026-11-01');
const jeton = exiger('AIRTABLE_TOKEN');
exiger('PHONE_HASH_SECRET');
const cleFlunter = exiger('FLUNTER_API_KEY');
const aircallId = exiger('AIRCALL_API_ID');
const aircallJeton = exiger('AIRCALL_API_TOKEN');

let ecarts = 0;
function ligne(cle: string, source: string | number | null, base: string | number | null) {
  const ok = String(source) === String(base);
  if (!ok) ecarts++;
  console.log(`${cle} | ${source} | ${base} | ${ok ? '0' : 'ÉCART'}`);
}

// ---------- temps, réécrit ----------
const plusJours = (jour: string, n: number) => new Date(Date.parse(`${jour}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function paris(d: Date) {
  const p = Object.fromEntries(FORMAT.formatToParts(d).map((x) => [x.type, x.value]));
  return { jour: `${p.year}-${p.month}-${p.day}`, heure: `${p.hour}:${p.minute}` };
}
// Fériés de semaine de la fenêtre (de décembre 2025 à décembre 2026), écrits à la main.
const FERIES = new Set(['2025-11-11', '2025-12-25', '2026-01-01', '2026-04-06', '2026-05-01', '2026-05-08', '2026-05-14', '2026-05-25', '2026-07-14', '2026-11-11', '2026-12-25']);
const weekEnd = (jour: string) => [0, 6].includes(new Date(`${jour}T00:00:00Z`).getUTCDay());
const ouvre = (jour: string) => !weekEnd(jour) && !FERIES.has(jour);
const jours = (du: string, au: string) => {
  const r: string[] = [];
  for (let j = du; j <= au; j = plusJours(j, 1)) r.push(j);
  return r;
};

// ---------- 1 : collectes ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const depotAppels = creerDepotAppelsPglite(base, horloge);
// L’annuaire d’abord : un appel sans commercial connu est ignoré (C25).
const finCollecteAirtable = Date.now();
const collecte = await executerCollecteAirtable({ depotCollectes, creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jeton, hacherNumero: hacheurClientsDepuisEnv(process.env) });
console.log(`collecte airtable : ${collecte.lignes} lignes`);
const repriseJours = Math.ceil((Date.now() - Date.parse(`${LUNDI}T00:00:00Z`)) / 86_400_000) + 1;
for (const [nom, executer] of [['flunter', executerCollecteFlunter], ['aircall', executerCollecteAircall]] as const) {
  const r = await executer({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
  if (r.statut !== 'succes') throw new Error(`collecte ${nom} : ${r.message}`);
  console.log(`collecte ${nom} : ${r.lignes} appels`);
}
const maintenant = new Date();
const AUJ = paris(maintenant).jour;

// ---------- 2 : sources relues brutes ----------
type Brut = { id: string; createdTime: string; fields: Record<string, unknown> };
async function lireBrut(table: string, champs: string[]): Promise<Brut[]> {
  const tout: Brut[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${table}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    for (const c of champs) url.searchParams.append('fields[]', c);
    if (offset) url.searchParams.set('offset', offset);
    const reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    if (!reponse.ok) throw new Error(`recette lot 9.2b, lecture brute : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: Brut[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 220));
  } while (offset);
  return tout;
}
const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;
const nomPropre = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '');
const P = C.champs.perimetre.options;
const personnes = (await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.email.id, C.champs.statut.id, C.champs.perimetre.id]))
  .filter((r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom)
  .map((r) => ({ id: r.id, nom: nomPropre(r.fields[C.champs.hubspotName.id]), email: nomPropre(r.fields[C.champs.email.id]), perimetre: r.fields[C.champs.perimetre.id] }))
  .filter((p) => p.perimetre === P.equipe.nom || p.perimetre === P.equipeCaSeulement.nom || p.perimetre === P.freelance.nom);
const equipe = personnes.filter((p) => p.perimetre !== P.freelance.nom);
const suivis = personnes.filter((p) => p.perimetre !== P.equipeCaSeulement.nom);
const parNom = new Map(personnes.map((p) => [p.nom, p.id]));
const parEmail = new Map(suivis.map((p) => [p.email, p.id]));
const numero = new Map([...equipe].sort((a, b) => (a.id < b.id ? -1 : 1)).map((p, i) => [p.id, `commercial n°${i + 1}`]));

const transactions = (await lireBrut(T.id, [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.type.id, T.champs.dealCloser.id]))
  .filter((r) => typeof r.fields[T.champs.dateCa.id] === 'string')
  .map((r) => {
    const m = r.fields[T.champs.montantFinal.id];
    const centimes = typeof m === 'number' ? Math.round(m * 100) : 0;
    const type = r.fields[T.champs.type.id];
    return {
      jour: r.fields[T.champs.dateCa.id] as string, centimes, creeLe: Date.parse(r.createdTime), cree: paris(new Date(r.createdTime)), qui: parNom.get(nomPropre(r.fields[T.champs.dealCloser.id])),
      vente: centimes > 0 && (type === T.champs.type.options.inscription.nom || type === T.champs.type.options.devis.nom),
    };
  });
// Une vente saisie entre la collecte et cette relecture explique un écart sur la période en cours.
const creesDepuis = transactions.filter((t) => t.creeLe > finCollecteAirtable && t.qui);
if (creesDepuis.length > 0) console.log(`transactions créées après la collecte Airtable (absentes de la base locale) : ${creesDepuis.map((t) => `${t.jour} ${(t.centimes / 100).toFixed(2)}`).join(', ')}`);

type Appel = { source: 'aircall' | 'flunter'; id: string; qui: string; numero: string | null; debut: number; fin: number; parle: number };
const bruts: Appel[] = [];
const de = new Date(`${plusJours(LUNDI, -1)}T00:00:00Z`);
for (const a of await lireAppelsAircall({ id: aircallId, jeton: aircallJeton, de, a: maintenant })) {
  const qui = parEmail.get(nomPropre(a.user?.email));
  if (qui) bruts.push({ source: 'aircall', id: String(a.id), qui, numero: normaliserE164(a.raw_digits), debut: a.started_at * 1000, fin: (a.ended_at ?? a.started_at) * 1000, parle: a.answered_at !== null && a.ended_at !== null ? a.ended_at - a.answered_at : 0 });
}
for (const f of await lireAppelsFlunter({ cle: cleFlunter, du: plusJours(LUNDI, -1), au: AUJ })) {
  const qui = parEmail.get(nomPropre(f.user.email));
  const debut = Date.parse(f.createdAt);
  if (qui) bruts.push({ source: 'flunter', id: f.uuid, qui, numero: normaliserE164(f.to), debut, fin: debut + f.callDuration * 1000, parle: f.callDuration });
}
// C3 : même personne, même numéro, même minute de Paris : on garde Aircall, puis le plus tôt.
bruts.sort((a, b) => (a.source !== b.source ? (a.source === 'aircall' ? -1 : 1) : a.debut - b.debut || (a.id < b.id ? -1 : 1)));
const vus = new Set<string>();
const appels = bruts.filter((a) => {
  if (a.numero === null) return true;
  const p = paris(new Date(a.debut));
  const cle = `${a.qui}|${a.numero}|${p.jour} ${p.heure}`;
  if (vus.has(cle)) return false;
  vus.add(cle);
  return true;
});
console.log(`relus bruts : ${transactions.length} transactions, ${bruts.length} appels sortants rattachés, ${appels.length} après doublons`);

// ---------- outils ----------
const euros = (c: number) => (c / 100).toFixed(2);
const arrondi = (x: number) => Math.floor(x + 0.5 + 1e-9);
const idsEquipe = new Set(equipe.map((p) => p.id));
const un = async <L extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await base.query<L>(sql, args)).rows;
const { rows: reglages } = await base.query<{ cle: string; valeur: string }>('select cle, valeur::text from reglages');
const R = Object.fromEntries(reglages.map((r) => [r.cle, Number(r.valeur)]));
const lundiDe = (jour: string) => plusJours(jour, -((new Date(`${jour}T00:00:00Z`).getUTCDay() + 6) % 7));
const finDeMois = (debut: string) => new Date(Date.UTC(Number(debut.slice(0, 4)), Number(debut.slice(5, 7)), 0)).toISOString().slice(0, 10);
const ca = (ids: Set<string>, du: string, au: string, filtre: (jour: string) => boolean = () => true) =>
  transactions.filter((t) => t.qui && ids.has(t.qui) && t.jour >= du && t.jour <= au && filtre(t.jour)).reduce((s, t) => s + t.centimes, 0);
const cibles = [{ nom: 'équipe', id: null as string | null, ids: idsEquipe }, ...equipe.map((p) => ({ nom: numero.get(p.id)!, id: p.id as string | null, ids: new Set([p.id]) }))].sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true }));
const projeter = (ids: Set<string>, du: string, au: string, auj: string) => {
  const o = jours(du, au).filter(ouvre);
  const n = o.filter((j) => j < auj).length;
  return n === 0 ? null : arrondi(ca(ids, du, plusJours(auj, -1)) + (ca(ids, du, plusJours(auj, -1), ouvre) * (o.length - n)) / n);
};
type P = { commercial_record_id: string | null; ca: string; ventes: number; projection: string | null; objectif: string | null; statut: string | null };
const avancement = (periode: string, jour: string, auj: string) =>
  un<P>(`select commercial_record_id, ca::text, nb_ventes as ventes, projection::text, objectif::text, statut from avancement_par_personne($1, $2::date, $3::date) where bloc = 'equipe'`, [periode, jour, auj]);

// ---------- 3 : une semaine et un mois réels ----------
const milieu = (du: string, au: string) => { const o = jours(du, au).filter(ouvre); return o[Math.floor(o.length / 2)]!; };
for (const [periode, du, au] of [['semaine', LUNDI, plusJours(LUNDI, 6)], ['mois', MOIS, finDeMois(MOIS)]] as const) {
  console.log(`\n=== ${periode} du ${du} au ${au} (source brute | base | écart) ===`);
  const parJour = periode === 'semaine'
    ? await un<{ jour: string; ca: string | null }>(`select jour::text, ca_equipe::text as ca from ca_semaine_par_jour($1::date, $2::date)`, [du, AUJ])
    : await un<{ jour: string; ca: string | null }>(`select jour::text, ca_equipe::text as ca from courbe_mois($1::date, $2::date)`, [du, AUJ]);
  if (periode === 'semaine') for (const j of parJour) ligne(j.jour, euros(ca(idsEquipe, j.jour, j.jour)), j.ca);
  else ligne(`jours en écart sur ${jours(du, au).length}`, 0, jours(du, au).filter((j) => parJour.find((x) => x.jour === j)?.ca !== euros(ca(idsEquipe, j, j))).length);
  const somme = parJour.reduce((s, j) => s + Math.round(Number(j.ca ?? 0) * 100), 0);
  const lignes = await avancement(periode, du, AUJ);
  ligne('somme des jours (base) face au CA de la période (source)', euros(ca(idsEquipe, du, au)), euros(somme));
  for (const c of cibles) {
    const l = lignes.find((x) => x.commercial_record_id === c.id)!;
    ligne(`${c.nom} : CA, ventes`, `${euros(ca(c.ids, du, au))}, ${transactions.filter((t) => t.vente && t.qui && c.ids.has(t.qui) && t.jour >= du && t.jour <= au).length}`, `${l.ca}, ${l.ventes}`);
  }
  const auj = milieu(du, au);
  const simulees = await avancement(periode, du, auj);
  for (const c of cibles) {
    const p = projeter(c.ids, du, au, auj);
    ligne(`${c.nom} : projection vue du ${auj}`, p === null ? null : euros(p), simulees.find((x) => x.commercial_record_id === c.id)!.projection);
  }
}

// ---------- courbe : rythme et jours qui décrochent ----------
console.log('\n=== jours qui décrochent (source brute | base | écart) ===');
const objectifHebdo = R.objectif_equipe_hebdo! * 100;
for (const debut of [MOIS, `${AUJ.slice(0, 8)}01`]) {
  const attendu = jours(debut, finDeMois(debut)).filter((j) => ouvre(j) && j < AUJ).filter((j) => {
    const semaine = jours(lundiDe(j), plusJours(lundiDe(j), 6)).filter(ouvre).length;
    return ca(idsEquipe, j, j) * 100 < (objectifHebdo / semaine) * R.seuil_jour_decroche_pct!;
  });
  const vu = await un<{ jour: string }>(`select jour::text from courbe_mois($1::date, $2::date) where decroche order by jour`, [debut, AUJ]);
  ligne(`mois du ${debut}`, attendu.map((j) => j.slice(8)).join(' ') || 'aucun', vu.map((x) => x.jour.slice(8)).join(' ') || 'aucun');
}

// ---------- Historique ----------
console.log('\n=== Historique (source brute | base | écart) ===');
const couverture = `${String(R.debut_couverture_n1).slice(0, 4)}-${String(R.debut_couverture_n1).slice(4, 6)}-${String(R.debut_couverture_n1).slice(6, 8)}`;
const semaines = Array.from({ length: 52 }, (_, i) => plusJours(lundiDe(AUJ), -7 * i)).filter((l) => l >= couverture);
type H = { commercial_record_id: string | null; derniere: string; derniere_ca: string; meilleure: string; meilleure_ca: string; total: string; depuis: string; nb: number };
const debutStats = Date.now();
const stats = await un<H>(`select commercial_record_id, derniere_lundi::text as derniere, derniere_ca::text, meilleure_lundi::text as meilleure, meilleure_ca::text, total::text, depuis::text, nb_semaines as nb from historique_statistiques($1::date) where bloc = 'equipe'`, [AUJ]);
console.log(`(calcul en ${Date.now() - debutStats} ms)`);
for (const c of cibles) {
  const s = stats.find((x) => x.commercial_record_id === c.id)!;
  const terminees = semaines.slice(1).map((l) => ({ l, ca: ca(c.ids, l, plusJours(l, 6)) }));
  const top = [...terminees].sort((a, b) => b.ca - a.ca || (a.l < b.l ? 1 : -1))[0]!;
  ligne(`${c.nom} : dernière, meilleure, total`, `${terminees[0]!.l} ${euros(terminees[0]!.ca)}, ${top.l} ${euros(top.ca)}, ${euros(semaines.reduce((x, l) => x + ca(c.ids, l, plusJours(l, 6)), 0))} depuis ${semaines.at(-1)} (${semaines.length})`,
    `${s.derniere} ${s.derniere_ca}, ${s.meilleure} ${s.meilleure_ca}, ${s.total} depuis ${s.depuis} (${s.nb})`);
}
const [n1] = await un<{ x: string }>(`select couverture || ' ' || semaines_a_partir_du || ' ' || mois_a_partir_du as x from disponibilite_n1()`);
console.log(`N-1 (couverture, première semaine, premier mois) : ${n1!.x}`);

// ---------- rythme d'appels ----------
console.log(`\n=== rythme d’appels, semaine du ${LUNDI} (source brute | base | écart) ===`);
const ouvresSemaine = jours(LUNDI, plusJours(LUNDI, 6)).filter((j) => ouvre(j) && j < AUJ);
const suivisEquipe = suivis.filter((p) => idsEquipe.has(p.id));
const mesures = suivisEquipe.map((p) => {
  const l = appels.filter((a) => a.qui === p.id).map((a) => ({ ...a, jour: paris(new Date(a.debut)).jour })).filter((a) => ouvresSemaine.includes(a.jour));
  const premiers = ouvresSemaine.map((j) => l.filter((a) => a.jour === j).map((a) => a.debut)).filter((x) => x.length > 0).map((x) => {
    const [h, m, s] = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(Math.min(...x))).split(':').map(Number) as [number, number, number];
    return h * 3600 + m * 60 + s;
  });
  return { id: p.id, appels: l.length / ouvresSemaine.length, duree: arrondi(l.reduce((s, a) => s + a.parle, 0)) / ouvresSemaine.length, premier: premiers.length ? arrondi(premiers.reduce((s, x) => s + x, 0) / premiers.length) : null };
});
const moyenne = (l: number[]) => l.reduce((s, x) => s + x, 0) / l.length;
const m = { appels: moyenne(mesures.map((x) => x.appels)), duree: moyenne(mesures.map((x) => x.duree)), premier: moyenne(mesures.flatMap((x) => (x.premier === null ? [] : [x.premier]))) };
const hm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
const depart = Math.floor(R.heure_debut_journee! / 100) * 3600 + (R.heure_debut_journee! % 100) * 60;
const limite = Math.floor(R.heure_limite_premier_appel! / 100) * 3600 + (R.heure_limite_premier_appel! % 100) * 60;
const net = R.seuil_ecart_net_pct! / 100;
type A = { id: string | null; appels: string; duree: number; premier: string | null; a: boolean; d: boolean; p: boolean | null };
const vus2 = await un<A>(`select commercial_record_id as id, appels_par_jour::text as appels, duree_par_jour_secondes as duree, premier_appel as premier, appels_a_surveiller as a, duree_a_surveiller as d, premier_appel_a_surveiller as p from rythme_appels_semaine($1::date, $2::date) where bloc = 'equipe'`, [LUNDI, AUJ]);
const dire = (x: { appels: string; duree: number; premier: string | null }) => `${x.appels} appels, ${x.duree} s, ${x.premier}`;
ligne('moyenne de l’équipe', dire({ appels: (arrondi(m.appels * 10) / 10).toFixed(1), duree: arrondi(m.duree), premier: hm(arrondi(m.premier)) }), dire(vus2.find((x) => x.id === null)!));
for (const x of mesures.sort((a, b) => numero.get(a.id)!.localeCompare(numero.get(b.id)!))) {
  const v = vus2.find((y) => y.id === x.id)!;
  const drapeaux = (l: (boolean | null)[]) => ['appels', 'temps', 'premier appel'].filter((_, i) => l[i]).join(' + ') || 'rien';
  ligne(numero.get(x.id)!, `${dire({ appels: (arrondi(x.appels * 10) / 10).toFixed(1), duree: arrondi(x.duree), premier: x.premier === null ? null : hm(x.premier) })} ; à surveiller : ${drapeaux([x.appels <= m.appels * (1 - net) + 1e-9, x.duree <= m.duree * (1 - net) + 1e-9, x.premier === null ? null : x.premier > limite])}`,
    `${dire(v)} ; à surveiller : ${drapeaux([v.a, v.d, v.p])}`);
}

const ancienne = mesures.filter((x) => x.premier !== null && x.premier - depart >= (m.premier - depart) * (1 + net) - 1e-9);
const nouvelle = mesures.filter((x) => x.premier !== null && x.premier > limite);
console.log(`effet Q36-3, premier appel à surveiller : ${ancienne.length} personne(s) avant (20 % depuis le début de journée), ${nouvelle.length} après (moyenne après ${hm(limite)})`);

// ---------- objectifs inventés, base locale seulement ----------
console.log('\n=== objectifs INVENTÉS, base locale (règle réécrite | base | écart) ===');
const moisSemaine = `${LUNDI.slice(0, 8)}01`;
const finMois = finDeMois(moisSemaine);
const vise = new Map(equipe.map((p, i) => [p.id, 3_500_000 + i * 512_345]));
for (const [id, c] of vise) await base.query(`select enregistrer_objectif('recette locale', $1, $2::date, $3)`, [id, moisSemaine, c / 100]);
const ouvresMois = jours(moisSemaine, finMois).filter(ouvre);
const nbSemaine = jours(LUNDI, plusJours(LUNDI, 6)).filter((j) => ouvre(j) && j <= finMois).length;
const statut = (c: number, but: number, ecoules: number, total: number) => (c >= but ? 'atteint' : c * total >= but * ecoules ? 'dans_le_rythme' : c * total * 100 >= but * ecoules * R.seuil_statut_retard_pct! ? 'un_peu_en_retard' : 'decroche');
if (plusJours(LUNDI, 6) <= finMois) {
  const auj = plusJours(LUNDI, 2);
  const semaine = await avancement('semaine', LUNDI, auj);
  const ouvresS = jours(LUNDI, plusJours(LUNDI, 6)).filter(ouvre);
  for (const p of equipe) {
    const but = arrondi((vise.get(p.id)! * nbSemaine) / ouvresMois.length);
    const l = semaine.find((x) => x.commercial_record_id === p.id)!;
    ligne(`${numero.get(p.id)} : objectif de la semaine`, euros(but), l.objectif);
    ligne(`${numero.get(p.id)} : statut vu du ${auj}`, statut(ca(new Set([p.id]), LUNDI, plusJours(LUNDI, 6)), but, ouvresS.filter((j) => j < auj).length, ouvresS.length), l.statut);
  }
}
// Effet Q36-2, sur les ventes connues le soir de chaque jour : source brute, objectifs inventés.
for (const [nom, du, au, but] of [['semaine', LUNDI, plusJours(LUNDI, 6), (id: string) => arrondi((vise.get(id)! * nbSemaine) / ouvresMois.length)], ['mois', moisSemaine, finMois, (id: string) => vise.get(id)!]] as const) {
  const o = jours(du, au).filter(ouvre);
  for (const auj of o.filter((j) => j <= AUJ).slice(0, 5)) {
    const compte = (inclus: boolean) => {
      const r: Record<string, number> = {};
      for (const p of equipe) {
        const n = o.filter((j) => (inclus ? j <= auj : j < auj)).length;
        const s = n === 0 ? 'sans statut' : statut(ca(new Set([p.id]), du, auj), but(p.id), n, o.length);
        r[s] = (r[s] ?? 0) + 1;
      }
      return Object.entries(r).sort().map(([s, x]) => `${s} ${x}`).join(', ');
    };
    console.log(`effet Q36-2, ${nom}, ${auj} : avant [${compte(true)}] | après [${compte(false)}]`);
  }
}
ligne('objectif du mois de l’équipe', euros([...vise.values()].reduce((s, x) => s + x, 0)), (await un<{ x: string }>(`select objectif::text as x from avancement_equipe('mois', $1::date, $2::date)`, [LUNDI, AUJ]))[0]!.x);
const premierBrief = ouvresMois[Math.ceil(ouvresMois.length / 2)]!;
if (premierBrief <= AUJ) {
  // Brief simulé à 9 h 10 (Paris), sur les ventes connues aujourd'hui : la base locale, jamais Slack.
  const heure = [`${premierBrief}T08:10:00Z`, `${premierBrief}T07:10:00Z`].find((h) => paris(new Date(h)).heure === '09:10')!;
  await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ('airtable', $1::timestamptz - interval '5 minutes', $1::timestamptz - interval '4 minutes', 'succes', 1, 'incrementale')`, [heure]);
  await base.query(`update collect_runs set started_at = $1::timestamptz - interval '5 minutes', finished_at = $1::timestamptz - interval '4 minutes' where status = 'succes'`, [heure]);
  const [o] = await un<{ id: number }>('select ouvrir_alertes($1::timestamptz, false) as id', [heure]);
  await base.query('select * from evaluer_alertes($1, $2::timestamptz)', [o!.id, heure]);
  const vues = await un<{ id: string; d: boolean; ca: string }>(`select commercial_record_id as id, declenchee as d, valeurs->>'ca' as ca from alertes where regle = 'objectif_mi_mois'`);
  for (const p of equipe) {
    const c = ca(new Set([p.id]), moisSemaine, finMois);
    const v = vues.find((x) => x.id === p.id);
    ligne(`${numero.get(p.id)} : alerte de mi-mois au brief du ${premierBrief} (ventes du mois connues aujourd’hui)`, `${euros(c)} ${c < arrondi((vise.get(p.id)! * R.seuil_mi_mois_pct!) / 100)}`, v ? `${Number(v.ca).toFixed(2)} ${v.d}` : null);
  }
}

console.log(`\nécarts au total : ${ecarts}`);
await base.close();
process.exit(ecarts === 0 ? 0 : 1);
