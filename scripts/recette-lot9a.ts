/*
 * Recette du lot 9.1a (écran Aujourd'hui, côté base), sans rien écrire ailleurs que dans une
 * base locale jetable.
 *
 *   npm run recette:lot9a
 *   npm run recette:lot9a -- --jour 2026-12-21 --lundi 2026-12-14
 *
 * 1. Base PGlite migrée comme la production, VRAIES collectes en lecture seule : Airtable,
 *    Flunter et Aircall (GET /v1/calls seulement).
 * 2. Airtable, Aircall et Flunter relus BRUTS par l'API ; règles du cadrage réécrites ici
 *    (centimes entiers, Intl pour l'heure de Paris).
 * 3. Un jour et une semaine : CA, ventes et appels du soir et du week-end, plus long trou dans
 *    la journée de travail et son heure de début ; puis, à cet instant : avancement de la
 *    semaine, devis avant et après archivage, jours sans vente, hausses, constat ; enfin, une
 *    journée spéciale saisie dans la base locale (option --journee) et ses effets.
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
  if (!valeur) throw new Error(`recette lot 9.1a : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}
const option = (nom: string, defaut: string) => {
  const i = process.argv.indexOf(nom);
  return i > 0 ? process.argv[i + 1]! : defaut;
};
const JOUR = option('--jour', '2026-12-21');
const LUNDI = option('--lundi', '2026-12-14');
const JOURNEE = option('--journee', '2026-12-17');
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
    if (!reponse.ok) throw new Error(`recette lot 9.1a, lecture brute : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: Brut[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 220));
  } while (offset);
  return tout;
}
const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;
const D = AIRTABLE.tables.devis;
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
const devis = await lireBrut(D.id, [D.champs.statut.id, D.champs.montantFinal.id, D.champs.commercial.id]);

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
console.log(`relus bruts : ${transactions.length} transactions, ${devis.length} devis, ${bruts.length} appels sortants rattachés, ${appels.length} après doublons`);

// ---------- 3 : un jour, une semaine ----------
const euros = (c: number) => (c / 100).toFixed(2);
const idsEquipe = new Set(equipe.map((p) => p.id));
const caEquipe = (du: string, au: string, filtre: (jour: string) => boolean = () => true) =>
  transactions.filter((t) => t.qui && idsEquipe.has(t.qui) && t.jour >= du && t.jour <= au && filtre(t.jour)).reduce((s, t) => s + t.centimes, 0);
const { rows: reglages } = await base.query<{ cle: string; valeur: string }>('select cle, valeur::text from reglages');
const R = Object.fromEntries(reglages.map((r) => [r.cle, Number(r.valeur)]));
const hhmm = (v: number) => `${String(Math.trunc(v / 100)).padStart(2, '0')}:${String(v % 100).padStart(2, '0')}`;
const limite = hhmm(R.heure_fin_journee!);
const ouverture = hhmm(R.heure_debut_journee!);
const un = async <L extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await base.query<L>(sql, args)).rows;

for (const [titre, du, au] of [[`jour ${JOUR}`, JOUR, JOUR], [`semaine du ${LUNDI}`, LUNDI, plusJours(LUNDI, 6)]] as const) {
  console.log(`\n=== ${titre} (source brute | base | écart) ===`);
  if (du === au) {
    ligne('CA équipe (ca_jour)', euros(caEquipe(du, au)), (await un<{ ca: string }>(`select ca::text from ca_jour($1::date) where bloc = 'equipe' and ligne = 'total'`, [du]))[0]!.ca);
    const suivant = jours(plusJours(du, 1), plusJours(du, 10)).find(ouvre)!;
    if (ouvre(du)) ligne('CA du jour ouvré précédent', `${du} ${euros(caEquipe(du, au))}`, (await un<{ x: string }>(`select jour || ' ' || ca_equipe as x from ca_jour_ouvre_precedent($1::date)`, [suivant]))[0]!.x);
  } else {
    ligne('CA équipe (avancement)', euros(caEquipe(du, au)), (await un<{ ca: string }>(`select ca_equipe::text as ca from avancement_equipe('semaine', $1::date)`, [du]))[0]!.ca);
  }
  type S = { bloc: string; ligne: string; commercial_record_id: string | null; appels_soir: number | null; appels_week_end: number | null; duree_soir_secondes: number | null; duree_week_end_secondes: number | null; ventes_soir: number; ventes_week_end: number; montant_soir: string; montant_week_end: string };
  const soir = await un<S>('select * from soir_week_end($1::date, $2::date)', [du, au]);
  const attendu = (ids: Set<string>) => {
    const ap = appels.map((a) => ({ ...a, ...paris(new Date(a.debut)) })).filter((a) => ids.has(a.qui) && a.jour >= du && a.jour <= au);
    const ve = transactions.filter((t) => t.vente && t.qui && ids.has(t.qui) && t.jour >= du && t.jour <= au);
    const aS = ap.filter((a) => !weekEnd(a.jour) && a.heure >= limite), aW = ap.filter((a) => weekEnd(a.jour));
    const vS = ve.filter((t) => !weekEnd(t.jour) && t.cree.jour === t.jour && t.cree.heure >= limite), vW = ve.filter((t) => weekEnd(t.jour));
    const parle = (l: typeof ap) => l.reduce((s, a) => s + a.parle, 0);
    const somme = (l: typeof ve) => euros(l.reduce((s, t) => s + t.centimes, 0));
    return { appels: `${aS.length} / ${aW.length} appels, ${parle(aS)} / ${parle(aW)} s`, ventes: `${vS.length} / ${vW.length} ventes, ${somme(vS)} / ${somme(vW)}` };
  };
  const vuAppels = (s: S) => `${s.appels_soir} / ${s.appels_week_end} appels, ${s.duree_soir_secondes} / ${s.duree_week_end_secondes} s`;
  const vuVentes = (s: S) => `${s.ventes_soir} / ${s.ventes_week_end} ventes, ${s.montant_soir} / ${s.montant_week_end}`;
  for (const bloc of ['equipe', 'freelances']) {
    const membres = personnes.filter((p) => (p.perimetre === P.freelance.nom) === (bloc === 'freelances'));
    const a = attendu(new Set(membres.map((p) => p.id)));
    const s = soir.find((x) => x.bloc === bloc && x.ligne === 'total')!;
    ligne(`${bloc}, soir / week-end, appels`, a.appels, vuAppels(s));
    ligne(`${bloc}, soir / week-end, ventes`, a.ventes, vuVentes(s));
  }
  let differences = 0;
  for (const p of personnes) {
    const a = attendu(new Set([p.id]));
    const s = soir.find((x) => x.commercial_record_id === p.id)!;
    if (a.ventes !== vuVentes(s) || (p.perimetre !== P.equipeCaSeulement.nom && a.appels !== vuAppels(s))) differences++;
  }
  ligne(`personnes en écart sur ${personnes.length}`, 0, differences);

  // Plus long trou et son début, chaque jour et chaque personne.
  let trous = 0, compares = 0;
  for (const j of jours(du, au)) {
    const vu = await un<{ commercial_record_id: string; nb: number; trou: number | null; debut: string | null }>(
      `select commercial_record_id, nb_appels as nb, plus_long_trou_secondes as trou, plus_long_trou_debut as debut from activite_jour($1::date) where ligne = 'commercial'`, [j]);
    let meilleur: { id: string; trou: number; debut: string } | null = null;
    for (const p of suivis) {
      const l = appels.filter((a) => a.qui === p.id && paris(new Date(a.debut)).jour === j).sort((a, b) => a.debut - b.debut);
      // Journée de travail : seuls les appels commencés dans la plage ouvrent ou ferment un trou.
      const plage = l.filter((a) => { const h = paris(new Date(a.debut)).heure; return h >= ouverture && h < limite; });
      let trou: number | null = plage.length > 1 ? 0 : null, debut: string | null = null, fin = plage[0]?.fin ?? 0;
      for (const a of plage.slice(1)) {
        const t = Math.round(Math.max(0, a.debut - fin) / 1000);
        if (t > trou!) { trou = t; debut = paris(new Date(fin)).heure; }
        fin = Math.max(fin, a.fin);
      }
      const x = vu.find((v) => v.commercial_record_id === p.id);
      compares++;
      if (!x || x.nb !== l.length || x.trou !== trou || x.debut !== debut) {
        trous++;
        console.log(`  écart ${j} : ${l.length} appels, ${trou} s, ${debut} / ${x?.nb}, ${x?.trou}, ${x?.debut}`);
      }
      if (idsEquipe.has(p.id) && trou && (!meilleur || trou > meilleur.trou)) meilleur = { id: p.id, trou, debut: debut! };
    }
    const b = (await un<{ commercial_record_id: string; duree_secondes: number; debut: string }>(`select commercial_record_id, duree_secondes, debut from plus_long_trou_jour($1::date) where bloc = 'equipe'`, [j]))[0];
    ligne(`${j} : plus long trou de l’équipe`, meilleur ? `${numero.get(meilleur.id)}, ${meilleur.trou} s, ${meilleur.debut}` : null, b ? `${numero.get(b.commercial_record_id)}, ${b.duree_secondes} s, ${b.debut}` : null);
  }
  ligne(`trous en écart sur ${compares} (personne et jour : appels, durée, heure)`, 0, trous);
}

// ---------- 4 : à cet instant ----------
console.log(`\n=== à cet instant, ${AUJ} (source brute | base | écart) ===`);
const lundi = plusJours(AUJ, -((new Date(`${AUJ}T00:00:00Z`).getUTCDay() + 6) % 7));
const dimanche = plusJours(lundi, 6);
const ouvres = jours(lundi, dimanche).filter(ouvre);
const termines = ouvres.filter((j) => j < AUJ).length;
const apres = ouvres.filter((j) => j > AUJ).length;
const objectif = R.objectif_equipe_hebdo! * 100;
const ca = caEquipe(lundi, dimanche);
const arrondi = (x: number) => Math.floor(x + 0.5 + 1e-9);
const projection = termines > 0 ? arrondi(caEquipe(lundi, plusJours(AUJ, -1)) + (caEquipe(lundi, plusJours(AUJ, -1), ouvre) * (ouvres.length - termines)) / termines) : null;
const reste = Math.max(0, objectif - ca);
const [av] = await un<Record<string, string | number | null>>(
  `select ca_equipe::text as ca, repere_pct::text as repere, repere_montant::text as repere_montant, reste_a_faire::text as reste, avance::text as avance, manque_par_jour::text as manque, dernier_jour_ouvre::text as dernier from avancement_equipe('semaine', $1::date, $1::date)`, [AUJ]);
const ecoules = ouvres.length - apres;
ligne('CA de la semaine en cours', euros(ca), av!.ca!);
ligne('repère (%)', (arrondi((ecoules * 1000) / ouvres.length) / 10).toFixed(1), av!.repere!);
ligne('repère (montant)', euros(arrondi((objectif * ecoules) / ouvres.length)), av!.repere_montant!);
ligne('reste à faire', euros(reste), av!.reste!);
ligne('avance de la projection', projection === null ? null : euros(projection - objectif), av!.avance!);
ligne('à faire par jour ouvré restant', apres > 0 && reste > 0 ? euros(arrondi(reste / apres)) : null, av!.manque!);
ligne('dernier jour ouvré', ouvres.at(-1)!, av!.dernier!);
ligne('constat', ca >= objectif ? 'objectif_atteint' : projection === null ? 'ca_du_jour' : projection >= objectif ? 'projection_suffisante' : 'projection_insuffisante', (await un<{ code: string }>('select code from constat_aujourdhui($1::timestamptz)', [maintenant.toISOString()]))[0]!.code);

const aTraiter = await un<{ commercial_record_id: string | null; motifs: { regle: string; valeurs: Record<string, number | string> }[] }>('select commercial_record_id, motifs from a_traiter($1::timestamptz)', [maintenant.toISOString()]);
const envoyes = devis.filter((d) => {
  const lien = (d.fields[D.champs.commercial.id] as string[] | undefined)?.[0];
  return d.fields[D.champs.statut.id] === D.champs.statut.options.envoye.nom && lien && idsEquipe.has(lien);
});
const plusVieux = (d: Brut, n: number) => maintenant.getTime() - Date.parse(d.createdTime) > n * 86_400_000;
const compter = (l: Brut[]) => `${l.length}, ${euros(l.reduce((s, d) => s + Math.round(Number(d.fields[D.champs.montantFinal.id] ?? 0) * 100), 0))}`;
const archives = envoyes.filter((d) => plusVieux(d, R.seuil_devis_archive_jours!));
const vivants = envoyes.filter((d) => !plusVieux(d, R.seuil_devis_archive_jours!));
const enAttente = vivants.filter((d) => plusVieux(d, R.seuil_devis_jours!));
console.log(`devis de l’équipe AVANT archivage (source) : en attente ${compter(envoyes)} ; à relancer ${compter(envoyes.filter((d) => plusVieux(d, R.seuil_devis_jours!)))}`);
const [attente] = await un<{ x: string }>(`select nb_devis || ', ' || montant as x from devis_en_attente($1::timestamptz) where bloc = 'equipe' and ligne = 'total'`, [maintenant.toISOString()]);
const [archivesBase] = await un<{ x: string }>(`select nb_devis || ', ' || montant as x from devis_archives($1::timestamptz) where bloc = 'equipe'`, [maintenant.toISOString()]);
ligne('devis en attente de l’équipe, APRÈS archivage (brief et écran)', compter(vivants), attente!.x);
ligne('devis archivés de l’équipe', compter(archives), archivesBase!.x);
const vuDevis = aTraiter.flatMap((l) => l.motifs).find((m) => m.regle === 'devis_a_relancer')?.valeurs;
ligne('devis à relancer, APRÈS archivage', compter(enAttente), `${vuDevis?.nb ?? 0}, ${Number(vuDevis?.montant ?? 0).toFixed(2)}`);

const sansVenteAttendu = (ouvreIci: (jour: string) => boolean) => equipe.map((p) => {
  const ventes = transactions.filter((t) => t.vente && t.qui === p.id && t.jour <= AUJ).map((t) => t.jour);
  const derniere = ventes.filter((j) => j < AUJ && ouvreIci(j)).sort().at(-1) ?? plusJours(AUJ, -400);
  return { n: numero.get(p.id)!, serie: ventes.includes(AUJ) ? 0 : jours(plusJours(derniere, 1), plusJours(AUJ, -1)).filter(ouvreIci).length };
}).filter((x) => x.serie >= R.jours_sans_vente!).map((x) => `${x.n} : ${x.serie}`).sort().join(', ') || 'aucune';
const vuSans = aTraiter.flatMap((l) => l.motifs.filter((m) => m.regle === 'jours_sans_vente').map((m) => `${numero.get(l.commercial_record_id!)} : ${m.valeurs.nb_jours}`)).sort();
ligne('personnes sans vente (base locale : aucune absence saisie)', sansVenteAttendu(ouvre), vuSans.join(', ') || 'aucune');

const passes = ouvres.filter((j) => j < AUJ);
const reference = jours(plusJours(lundi, -7), plusJours(lundi, -1)).filter(ouvre).slice(0, passes.length);
const somme = (ids: Set<string>, l: string[]) => transactions.filter((t) => t.qui && ids.has(t.qui) && l.includes(t.jour)).reduce((s, t) => s + t.centimes, 0);
const hausses = [{ n: 'équipe', ids: idsEquipe, place: 0 }, ...equipe.map((p) => ({ n: numero.get(p.id)!, ids: new Set([p.id]), place: 1 }))]
  .map((x) => ({ ...x, ca: somme(x.ids, passes), ref: somme(x.ids, reference) }))
  .filter((x) => x.ref > 0 && (x.ca - x.ref) * 100 >= x.ref * R.seuil_hausse_ca_pct!)
  .sort((a, b) => a.place - b.place || b.ca - b.ref - (a.ca - a.ref));
const vuBien = await un<{ fait: string; commercial_record_id: string | null; ecart: string | null }>(`select fait, commercial_record_id, (valeurs->>'ecart')::numeric(12,2)::text as ecart from ce_qui_va_bien($1::timestamptz)`, [maintenant.toISOString()]);
const attenduBien = [...(ca >= objectif ? ['objectif'] : []), ...hausses.map((h) => `${h.n} +${euros(h.ca - h.ref)}`)].slice(0, 3);
ligne('ce qui va bien', attenduBien.join(', ') || 'rien', vuBien.map((b) => (b.fait === 'hausse_semaine' ? `${b.commercial_record_id ? numero.get(b.commercial_record_id) : 'équipe'} +${b.ecart}` : 'objectif')).join(', ') || 'rien');

// ---------- 5 : journée spéciale, saisie dans la base locale seulement ----------
console.log(`\n=== journée spéciale du ${JOURNEE}, base locale (source brute | base | écart) ===`);
const lundiJ = plusJours(JOURNEE, -((new Date(`${JOURNEE}T00:00:00Z`).getUTCDay() + 6) % 7));
const moyenne = async (jourOuvre: (jour: string) => boolean) => {
  const du = lundiJ, au = plusJours(lundiJ, 6);
  const nbJours = jours(du, au).filter((j) => jourOuvre(j) && j < AUJ).length;
  const l = appels.filter((a) => idsEquipe.has(a.qui)).map((a) => paris(new Date(a.debut)).jour).filter((j) => j >= du && j <= au);
  const dedans = l.filter((j) => jourOuvre(j) && j < AUJ).length;
  const [b] = await un<{ x: string }>(`select max(jours_ouvres_termines) || ' jours, ' || sum(appels_jours_ouvres) || ' appels, ' || sum(appels_hors_jours_ouvres) || ' à part' as x from moyennes_activite_semaine($1::date, $2::date) where commercial_record_id = any($3)`, [du, AUJ, [...idsEquipe]]);
  return [`${nbJours} jours, ${dedans} appels, ${l.filter((j) => !jourOuvre(j)).length} à part`, b!.x] as const;
};
ligne('activité de la semaine, avant saisie', ...(await moyenne(ouvre)));
const caAvant = JSON.stringify(await un(`select * from avancement_equipe('semaine', $1::date)`, [JOURNEE]));
await base.query(`select ajouter_journee_speciale('recette locale', $1::date, 'Journée de recette')`, [JOURNEE]);
const ouvreActivite = (jour: string) => ouvre(jour) && jour !== JOURNEE;
ligne('activité de la semaine, après saisie', ...(await moyenne(ouvreActivite)));
const apresSaisie = await un<{ commercial_record_id: string | null; motifs: { regle: string; valeurs: Record<string, number | string> }[] }>('select commercial_record_id, motifs from a_traiter($1::timestamptz)', [maintenant.toISOString()]);
ligne('personnes sans vente, après saisie', sansVenteAttendu(ouvreActivite), apresSaisie.flatMap((l) => l.motifs.filter((m) => m.regle === 'jours_sans_vente').map((m) => `${numero.get(l.commercial_record_id!)} : ${m.valeurs.nb_jours}`)).sort().join(', ') || 'aucune');
ligne('CA, projection et repère de la semaine : inchangés', 'oui', JSON.stringify(await un(`select * from avancement_equipe('semaine', $1::date)`, [JOURNEE])) === caAvant ? 'oui' : 'non');

console.log(`\nécarts au total : ${ecarts}`);
await base.close();
process.exit(ecarts === 0 ? 0 : 1);
