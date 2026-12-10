/*
 * Recette du lot 2 (CA), sans rien écrire ailleurs que dans une base locale.
 *
 *   npm run recette:ca                  comparaison seule
 *   npm run recette:ca -- --servir      comparaison, puis base servie pour l'écran
 *                                       (RECETTE_RPC_URL=http://127.0.0.1:54400)
 *
 * 1. Crée une base PGlite migrée comme la production (tests/aide/base-test.ts).
 * 2. Y lance la VRAIE collecte Airtable (reprise complète, puis incrémentale),
 *    en lecture seule sur Airtable (jeton AIRTABLE_TOKEN de .env.local).
 * 3. Relit Airtable par un chemin indépendant (requête brute, règles du cadrage
 *    réécrites ici, sommes en centimes entiers) et compare, au centime, chaque
 *    commercial et chaque bloc avec les fonctions SQL des écrans.
 * N'affiche que des identifiants techniques et des montants, jamais un nom.
 */
import { createServer } from 'node:http';

import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { executerCollecteAirtable } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { jourParis } from '../src/lib/temps/paris.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';
import { FONCTIONS_ECRANS, rpcPglite } from '../tests/aide/rpc-pglite.ts';

const JOURS = ['2026-11-23', '2026-11-28', '2026-12-01'];
const SEMAINES = [
  ['2026-11-23', '2026-11-29'],
  ['2026-11-30', '2026-12-06'],
] as const;
const PORT = 54400;

const jeton = process.env.AIRTABLE_TOKEN?.trim();
if (!jeton) throw new Error('recette : variable d’environnement AIRTABLE_TOKEN absente (lancer avec --env-file=.env.local)');

const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;

// ---------- 1 et 2 : collecte réelle dans une base locale ----------
const base = await creerBaseMigree();
const horloge = () => new Date(); // recette : vraie heure, base jetable
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const collecter = () =>
  executerCollecteAirtable({ depotCollectes, creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jeton });

async function comptes() {
  const { rows } = await base.query<{ c: number; t: number; d: number }>(
    'select (select count(*) from airtable_commerciaux)::int c, (select count(*) from airtable_transactions)::int t, (select count(*) from airtable_devis)::int d',
  );
  return rows[0]!;
}

let debut = Date.now();
const complete = await collecter();
console.log(`collecte ${complete.mode} : ${complete.lignes} lignes en ${((Date.now() - debut) / 1000).toFixed(1)} s ; avertissement : ${complete.avertissement ?? 'aucun'}`);
const apresComplete = await comptes();
debut = Date.now();
const incrementale = await collecter();
console.log(`collecte ${incrementale.mode} : ${incrementale.lignes} lignes en ${((Date.now() - debut) / 1000).toFixed(1)} s`);
const apresIncrementale = await comptes();
console.log(`comptes après complète ${JSON.stringify(apresComplete)} ; après incrémentale ${JSON.stringify(apresIncrementale)}`);

// ---------- 3 : lecture indépendante d'Airtable ----------
type Cellules = Record<string, unknown>;
async function lireBrut(tableId: string, champs: string[], formule?: string): Promise<{ id: string; fields: Cellules }[]> {
  const tout: { id: string; fields: Cellules }[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${tableId}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const c of champs) url.searchParams.append('fields[]', c);
    if (formule) url.searchParams.set('filterByFormula', formule);
    if (offset) url.searchParams.set('offset', offset);
    const reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    if (!reponse.ok) throw new Error(`recette, lecture brute ${tableId} : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: { id: string; fields: Cellules }[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 250));
  } while (offset);
  return tout;
}

const normaliser = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() || null : null);

const commerciaux = (await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.statut.id, C.champs.perimetre.id]))
  .filter((r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom)
  .map((r) => ({ id: r.id, nom: normaliser(r.fields[C.champs.hubspotName.id]), perimetre: r.fields[C.champs.perimetre.id] as string | undefined }));
const P = C.champs.perimetre.options;
const blocDe = (perimetre: string | undefined) =>
  perimetre === P.equipe.nom || perimetre === P.equipeCaSeulement.nom ? 'equipe' : perimetre === P.freelance.nom ? 'freelances' : 'non_attribue';
const parNom = new Map<string, typeof commerciaux>();
for (const c of commerciaux) if (c.nom) parNom.set(c.nom, [...(parNom.get(c.nom) ?? []), c]);

const transactions = (
  await lireBrut(
    T.id,
    [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.dealCloser.id],
    `AND(NOT(IS_BEFORE({${T.champs.dateCa.id}}, '2026-11-01')), IS_BEFORE({${T.champs.dateCa.id}}, '2027-01-01'))`,
  )
).map((r) => ({
  date: r.fields[T.champs.dateCa.id] as string,
  centimes: typeof r.fields[T.champs.montantFinal.id] === 'number' ? Math.round((r.fields[T.champs.montantFinal.id] as number) * 100) : 0,
  dealCloser: r.fields[T.champs.dealCloser.id],
}));
const aujourdhui = jourParis(new Date());
console.log(`lecture indépendante : ${commerciaux.length} actifs, ${transactions.length} transactions datées de novembre et décembre 2026`);

/** Attendu, en centimes, par clé « bloc » ou « commercial:<record_id> ». */
function attendu(debutP: string, finP: string): Map<string, number> {
  const somme = new Map<string, number>();
  const ajouter = (cle: string, c: number) => somme.set(cle, (somme.get(cle) ?? 0) + c);
  for (const c of commerciaux) if (blocDe(c.perimetre) !== 'non_attribue') ajouter(`commercial:${c.id}`, 0);
  for (const t of transactions) {
    if (t.date < debutP || t.date > finP) continue;
    ajouter('total', t.centimes);
    const nom = normaliser(t.dealCloser);
    const candidats = nom ? (parNom.get(nom) ?? []) : [];
    if (nom === null && typeof t.dealCloser !== 'object' && t.date === aujourdhui) {
      ajouter('en_attente', t.centimes);
    } else if (candidats.length === 1 && blocDe(candidats[0]!.perimetre) !== 'non_attribue') {
      ajouter(blocDe(candidats[0]!.perimetre), t.centimes);
      ajouter(`commercial:${candidats[0]!.id}`, t.centimes);
    } else {
      ajouter('non_attribue', t.centimes);
    }
  }
  return somme;
}

/** Obtenu par les fonctions SQL des écrans, en centimes (lu en texte, sans flottant). */
async function obtenu(fonction: 'ca_jour' | 'ca_semaine', jour: string): Promise<Map<string, number>> {
  const { rows } = await base.query<{ bloc: string; ligne: string; commercial_record_id: string | null; ca: string }>(
    `select bloc, ligne, commercial_record_id, ca::text from ${fonction}($1::date, $2::date)`,
    [jour, aujourdhui],
  );
  const centimes = (s: string) => Number(s.replace('.', ''));
  return new Map(rows.map((r) => [r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc, centimes(r.ca)]));
}

let ecarts = 0;
const euros = (c: number | undefined) => (c === undefined ? 'absent' : (c / 100).toFixed(2));
async function comparer(libelle: string, fonction: 'ca_jour' | 'ca_semaine', jour: string, debutP: string, finP: string) {
  const a = attendu(debutP, finP);
  const o = await obtenu(fonction, jour);
  console.log(`\n${libelle}`);
  console.log('clé | Airtable | dashboard | écart');
  for (const cle of [...new Set([...a.keys(), ...o.keys()])].sort()) {
    const va = a.get(cle) ?? 0;
    const vo = o.get(cle);
    const ecart = vo === undefined ? 'ABSENT' : vo === va ? '0' : euros(vo - va);
    if (ecart !== '0' && !(vo === undefined && va === 0)) ecarts++;
    console.log(`${cle} | ${euros(va)} | ${euros(vo)} | ${ecart}`);
  }
}

for (const jour of JOURS) await comparer(`JOUR ${jour}`, 'ca_jour', jour, jour, jour);
for (const [lundi, dimanche] of SEMAINES) {
  await comparer(`SEMAINE ${lundi} au ${dimanche}`, 'ca_semaine', lundi, lundi, dimanche);
  const { rows } = await base.query<{ ca_equipe: string; objectif: string; reste_a_faire: string; projection: string | null }>(
    'select ca_equipe::text, objectif::text, reste_a_faire::text, projection::text from synthese_semaine($1::date, $2::date)',
    [lundi, aujourdhui],
  );
  console.log(`synthèse : ${JSON.stringify(rows[0])}`);
}

// Projection de la semaine en cours (règle C11), recalculée ici en centimes depuis la lecture brute.
{
  const FERIES_NOV_DEC_2026 = new Set(['2026-11-01', '2026-11-11', '2026-12-25']); // reconnaissance §7
  const ouvre = (j: string) => {
    const jour = new Date(`${j}T12:00:00Z`).getUTCDay();
    return jour >= 1 && jour <= 5 && !FERIES_NOV_DEC_2026.has(j);
  };
  const decaler = (j: string, n: number) => new Date(Date.parse(`${j}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const lundi = decaler(aujourdhui, -((new Date(`${aujourdhui}T12:00:00Z`).getUTCDay() + 6) % 7));
  const jours = Array.from({ length: 7 }, (_, i) => decaler(lundi, i));
  const parJour = new Map(jours.map((j) => [j, attendu(j, j).get('equipe') ?? 0]));
  const n = jours.filter((j) => j < aujourdhui && ouvre(j)).length;
  const restants = jours.filter((j) => j >= aujourdhui && ouvre(j)).length;
  const caTermines = jours.filter((j) => j < aujourdhui).reduce((t, j) => t + parJour.get(j)!, 0);
  const caOuvresTermines = jours.filter((j) => j < aujourdhui && ouvre(j)).reduce((t, j) => t + parJour.get(j)!, 0);
  const projection = n === 0 ? null : caTermines + Math.floor((caOuvresTermines * restants) / n + 0.5);
  console.log(`\nSEMAINE EN COURS (${lundi}, aujourd'hui ${aujourdhui})`);
  console.log(`CA équipe par jour (Airtable) : ${jours.map((j) => `${j} ${euros(parJour.get(j))}`).join(' ; ')}`);
  console.log(
    `Airtable : n ${n}, CA jours ouvrés terminés ${euros(caOuvresTermines)}, CA jours terminés ${euros(caTermines)}, jours ouvrés restants ${restants}, projection ${projection === null ? 'absente' : euros(projection)}`,
  );
  const { rows } = await base.query<{ projection: string | null }>(
    `select ca_equipe::text, reste_a_faire::text, jours_ouvres_termines, jours_ouvres_restants, ca_jours_termines::text,
            ca_jours_ouvres_termines::text, rythme::text, projection::text from synthese_semaine($1::date, $1::date)`,
    [aujourdhui],
  );
  console.log(`Dashboard : ${JSON.stringify(rows[0])}`);
  const obtenue = rows[0]!.projection;
  if ((obtenue === null) !== (projection === null) || (projection !== null && obtenue !== euros(projection))) ecarts++;
}
console.log(`\nécarts : ${ecarts}`);
if (ecarts > 0) process.exitCode = 1;

// ---------- Base servie pour la recette de l'écran ----------
if (process.argv.includes('--servir')) {
  createServer((requete, reponse) => {
    const fonction = /^\/rpc\/([a-z_]+)$/.exec(requete.url ?? '')?.[1];
    if (requete.method !== 'POST' || !fonction || !(FONCTIONS_ECRANS as readonly string[]).includes(fonction)) {
      reponse.writeHead(404).end();
      return;
    }
    let corps = '';
    requete.on('data', (morceau) => (corps += morceau));
    requete.on('end', () => {
      rpcPglite(base, fonction, corps ? (JSON.parse(corps) as Record<string, unknown>) : {})
        .then((lignes) => reponse.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(lignes)))
        .catch((erreur: Error) => {
          console.error(`rpc ${fonction} : ${erreur.message}`);
          reponse.writeHead(400).end(erreur.message);
        });
    });
  }).listen(PORT, '127.0.0.1', () => console.log(`base de recette servie sur http://127.0.0.1:${PORT} (Ctrl+C pour arrêter)`));
}
