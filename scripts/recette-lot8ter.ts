/*
 * Recette du lot 8 ter (période de la vue détaillée), sans rien écrire ailleurs que dans une
 * base locale jetable.
 *
 *   npm run recette:lot8ter
 *
 * 1. Base PGlite migrée comme la production, VRAIES collectes en lecture seule : Airtable
 *    (reprise complète), Flunter et Aircall (GET /v1/calls seulement) depuis le 25/10/2026.
 * 2. Novembre 2026 lu par le chemin de l'écran (lirePeriode puis lecteur) avec « Mois
 *    précédent » (si on est en décembre 2026) et avec la période du 01/11 au 30/11 : mêmes
 *    lignes pour tous les indicateurs, et la conversion de l'équipe de la recette du lot 8.
 * 3. Un jour, une semaine, une période à cheval sur deux mois : CA net et nombre de
 *    transactions face à Airtable relu brut, au centime.
 * 4. Taux de désinscription (toutes les ventes de la période) face à Airtable relu brut, et
 *    nombre de jours récents : mars 2026 sans mention « Provisoire », août, novembre et
 *    décembre 2026 avec.
 * 5. Périodes que la conversion ne sait pas traiter : motif, aucune ligne.
 * N'affiche que des comptes et des montants : jamais un nom, un email ni un numéro.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { creerLecteurKpi } from '../src/lib/kpi/lecteur-kpi.ts';
import { lirePeriode, type DemandePeriode } from '../src/lib/kpi/periode.ts';
import { decalerJour, jourParis } from '../src/lib/temps/paris.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';
import { rpcPglite } from '../tests/aide/rpc-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette lot 8 ter : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}
const jeton = exiger('AIRTABLE_TOKEN');
exiger('PHONE_HASH_SECRET');
exiger('FLUNTER_API_KEY');

/** Recette du lot 8, équipe, novembre 2026. */
const ATTENDU = { contacts: 1372, convertis: 51, taux: '3.7' };
const T = AIRTABLE.tables.transactions;

let ecarts = 0;
function ligne(cle: string, attendu: string, obtenu: string) {
  if (attendu !== obtenu) ecarts++;
  console.log(`${cle} | ${attendu} | ${obtenu} | ${attendu === obtenu ? '0' : 'ÉCART'}`);
}

// ---------- 1 : collectes ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const depotAppels = creerDepotAppelsPglite(base, horloge);
const collecte = await executerCollecteAirtable({ depotCollectes, creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jeton, hacherNumero: hacheurClientsDepuisEnv(process.env) });
console.log(`collecte airtable : ${collecte.lignes} lignes ; avertissement : ${collecte.avertissement ?? 'aucun'}`);
const repriseJours = Math.ceil((Date.now() - Date.parse('2026-10-25T00:00:00Z')) / 86_400_000) + 1;
for (const [nom, executer] of [['flunter', executerCollecteFlunter], ['aircall', executerCollecteAircall]] as const) {
  const r = await executer({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
  console.log(`collecte ${nom} : ${r.statut === 'succes' ? `${r.lignes} appels` : r.message}`);
}

const lecteur = creerLecteurKpi((f, a) => rpcPglite(base, f, a));
const aujourdhui = jourParis(new Date());
const historique = await lecteur.historique();
console.log(`jour de Paris : ${aujourdhui} ; historique lu : ${JSON.stringify(historique)}`);

function choisir(parametres: Record<string, string>): { demande: DemandePeriode; mois: string | null } {
  const l = lirePeriode(parametres, aujourdhui, historique);
  if (!l.ok) throw new Error(`recette lot 8 ter : période refusée ${JSON.stringify(parametres)} : ${l.message}`);
  return l.periode;
}
const libre = (du: string, au: string) => choisir({ periode: 'personnalisee', du, au });

// ---------- 2 : novembre ----------
console.log('\n=== Novembre 2026 : « Mois précédent » et période personnalisée ===');
async function tout(p: { demande: DemandePeriode; mois: string | null }) {
  return {
    conversion: await lecteur.conversion(p.demande),
    desinscription: await lecteur.tauxDesinscription(p.demande),
    format: await lecteur.caParDimension('format', p.demande),
    specialite: await lecteur.caParDimension('specialite', p.demande),
    types: await lecteur.clientsParType(p.demande),
    variable: p.mois === null ? null : await lecteur.variableEstime(p.mois),
  };
}
type Tout = Awaited<ReturnType<typeof tout>>;
const conversionEquipe = (t: Tout) => {
  if (!t.conversion.disponible) return `indisponible (${t.conversion.motif})`;
  const e = t.conversion.lignes.find((l) => l.ligne === 'total' && l.bloc === 'equipe');
  return `${e?.nbContacts} contacts ; ${e?.nbConvertis} convertis ; ${e?.tauxPct} %`;
};
const attendu = `${ATTENDU.contacts} contacts ; ${ATTENDU.convertis} convertis ; ${ATTENDU.taux} %`;
const parDates = await tout(libre('2026-11-01', '2026-11-30'));
ligne('conversion équipe, du 01/11 au 30/11', attendu, conversionEquipe(parDates));
if (aujourdhui.startsWith('2026-12')) {
  const parMois = await tout(choisir({ periode: 'mois_precedent' }));
  ligne('conversion équipe, « Mois précédent »', attendu, conversionEquipe(parMois));
  for (const cle of Object.keys(parDates) as (keyof Tout)[]) ligne(`${cle} : lignes identiques par dates et par mois`, 'true', String(JSON.stringify(parDates[cle]) === JSON.stringify(parMois[cle])));
} else {
  console.log('« Mois précédent » n’est plus novembre 2026 : comparaison sautée');
}

// ---------- lecture brute d'Airtable ----------
const bruts: { date: string; centimes: number; type: string }[] = [];
let offset: string | undefined;
do {
  const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${T.id}`);
  url.searchParams.set('returnFieldsByFieldId', 'true');
  for (const c of [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.type.id]) url.searchParams.append('fields[]', c);
  if (offset) url.searchParams.set('offset', offset);
  const reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
  if (!reponse.ok) throw new Error(`recette lot 8 ter, transactions : réponse ${reponse.status}`);
  const page = (await reponse.json()) as { records: { fields: Record<string, unknown> }[]; offset?: string };
  for (const r of page.records) {
    const montant = r.fields[T.champs.montantFinal.id];
    if (typeof r.fields[T.champs.dateCa.id] !== 'string') continue;
    bruts.push({ date: r.fields[T.champs.dateCa.id] as string, centimes: typeof montant === 'number' ? Math.round(montant * 100) : 0, type: String(r.fields[T.champs.type.id]) });
  }
  offset = page.offset;
  await new Promise((r) => setTimeout(r, 250));
} while (offset);
const euros = (c: number) => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2);
const enCentimes = (montant: string) => Math.round(Number(montant) * 100);

// ---------- 3 : CA ----------
console.log('\n=== CA net toutes lignes (Airtable | dashboard | écart) ===');
for (const [nom, du, au] of [['jour du 09/12/2026', '2026-12-09', '2026-12-09'], ['semaine du 07/12/2026', '2026-12-07', '2026-12-13'], ['du 20/11 au 10/12/2026', '2026-11-20', '2026-12-10']] as const) {
  const source = bruts.filter((t) => t.date >= du && t.date <= au);
  const attenduCa = `${euros(source.reduce((s, t) => s + t.centimes, 0))} € ; ${source.length} transactions`;
  for (const dimension of ['format', 'specialite'] as const) {
    const lignes = (await lecteur.caParDimension(dimension, libre(du, au).demande)).filter((l) => l.ligne === 'total' && l.bloc === 'total');
    ligne(`${nom}, par ${dimension}`, attenduCa, `${euros(lignes.reduce((s, l) => s + enCentimes(l.ca), 0))} € ; ${lignes.reduce((s, l) => s + l.nbTransactions, 0)} transactions`);
  }
}

// ---------- 4 : désinscription ----------
console.log('\n=== Taux de désinscription, toutes les ventes (Airtable | dashboard | écart) ===');
const { rows: delai } = await base.query<{ v: string }>(`select valeur::text as v from reglages where cle = 'delai_maturite_desinscriptions_jours'`);
const finDecembre = aujourdhui < '2026-12-31' ? aujourdhui : '2026-12-31';
const TY = T.champs.type.options;
for (const [nom, du, au] of [['mars 2026', '2026-03-01', '2026-03-31'], ['août 2026', '2026-08-01', '2026-08-31'], ['novembre 2026', '2026-11-01', '2026-11-30'], ['décembre 2026 à ce jour', '2026-12-01', finDecembre]] as const) {
  const ventes = bruts.filter((t) => t.date >= du && t.date <= au);
  const somme = (type: string) => ventes.filter((t) => t.type === type);
  const ins = somme(TY.inscription.nom), des = somme(TY.desinscription.nom);
  const i = ins.reduce((s, t) => s + t.centimes, 0), d = -des.reduce((s, t) => s + t.centimes, 0);
  let recents = 0;
  for (let j: string = du; j <= au; j = decalerJour(j, 1)) if (decalerJour(j, Number(delai[0]!.v)) > aujourdhui) recents++;
  const r = await lecteur.tauxDesinscription(libre(du, au).demande);
  const e = r.lignes.find((l) => l.ligne === 'total' && l.bloc === 'total');
  ligne(
    nom,
    `${recents} jours récents ; mention ${recents > 0 ? 'oui' : 'non'} ; ${euros(i)} ; ${euros(d)} ; ${i > 0 ? (Math.round((d * 1000) / i) / 10).toFixed(1) : 'null'} % ; ${ins.length} ; ${des.length}`,
    `${r.periode?.joursRecents} jours récents ; mention ${r.periode?.mure === false ? 'oui' : 'non'} ; ${e?.montantInscrit} ; ${e?.montantDesinscrit} ; ${e?.tauxMontantPct ?? 'null'} % ; ${e?.nbInscriptions} ; ${e?.nbDesinscriptions}`,
  );
}

// ---------- 5 : périodes non traitées ----------
console.log('\n=== Conversion : périodes non traitées ===');
for (const [du, au] of [['2026-03-01', '2026-03-31'], ['2026-12-09', '2026-12-09']] as const) {
  const c = await lecteur.conversion(libre(du, au).demande);
  ligne(`du ${du} au ${au} : disponible`, 'false', String(c.disponible));
  if (!c.disponible) console.log(`  motif : ${c.motif}`);
}

console.log(`\nécarts : ${ecarts}`);
if (ecarts > 0) process.exitCode = 1;
await base.close();
