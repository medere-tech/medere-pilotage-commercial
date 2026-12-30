/*
 * Recette du lot 9.8 : chaque CA total (toutes les ventes) et chaque pourcentage ajouté, face à Airtable.
 *
 *   npm run recette:ca-total
 *
 * 1. Base locale jetable, migrée comme la production, remplie par la VRAIE collecte Airtable (lecture seule).
 *    La base de production n'est ni lue ni écrite.
 * 2. Airtable relu par un chemin indépendant : requête brute, fériés recopiés de docs/reconnaissance.md,
 *    centimes entiers, arrondis en entiers exacts.
 * 3. Les chiffres comparés sont lus par les lecteurs des écrans, sur une semaine passée, un mois passé, la
 *    semaine et le mois en cours.
 * N'affiche que des montants et des comptes.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { creerLecteurAujourdhui } from '../src/lib/aujourdhui/lecteur.ts';
import { creerLecteurTableauDeBord, type ReferenceComparaison } from '../src/lib/ca/lecteur.ts';
import { executerCollecteAirtable } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { creerLecteurKpi } from '../src/lib/kpi/lecteur-kpi.ts';
import { creerLecteurPeriodes } from '../src/lib/periodes/lecteur.ts';
import { decalerJour, jourParis } from '../src/lib/temps/paris.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';
import { rpcPglite } from '../tests/aide/rpc-pglite.ts';

const jeton = process.env.AIRTABLE_TOKEN?.trim();
if (!jeton) throw new Error('recette : variable d’environnement AIRTABLE_TOKEN absente (lancer avec --env-file=.env.local)');
const T = AIRTABLE.tables.transactions;
const C = AIRTABLE.tables.commerciaux;
// Décision de Déthié du 11/12/2026 (Q21), recopiée ici pour un calcul indépendant du réglage en base.
const COUVERTURE = '2026-02-01';
const FERIES = new Set(['2026-01-01', '2026-04-06', '2026-05-01', '2026-05-08', '2026-05-14', '2026-05-25', '2026-07-14', '2026-08-15', '2026-11-01', '2026-11-11', '2026-12-25']);

const base = await creerBaseMigree();
const horloge = () => new Date();
const debut = Date.now();
const collecte = await executerCollecteAirtable({ depotCollectes: creerDepotCollectesPglite(base, horloge), creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jeton });
console.log(`collecte ${collecte.mode} : ${collecte.lignes} lignes en ${((Date.now() - debut) / 1000).toFixed(0)} s`);

type Brute = { createdTime: string; fields: Record<string, unknown> };
async function lireBrut(table: string, champs: string[]): Promise<Brute[]> {
  const tout: Brute[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${table}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const c of champs) url.searchParams.append('fields[]', c);
    if (offset) url.searchParams.set('offset', offset);
    const reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    if (!reponse.ok) throw new Error(`recette, lecture brute ${table} : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: Brute[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 250));
  } while (offset);
  return tout;
}
const normaliser = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '');
const P = C.champs.perimetre.options;
const suivis = new Map<string, string>();
for (const r of await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.statut.id, C.champs.perimetre.id])) {
  if (r.fields[C.champs.statut.id] !== C.champs.statut.options.actif.nom) continue;
  const p = r.fields[C.champs.perimetre.id];
  const bloc = p === P.equipe.nom || p === P.equipeCaSeulement.nom ? 'équipe' : p === P.freelance.nom ? 'freelances' : null;
  if (bloc) suivis.set(normaliser(r.fields[C.champs.hubspotName.id]), bloc);
}
const ventes = (await lireBrut(T.id, [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.dealCloser.id]))
  .filter((r) => typeof r.fields[T.champs.dateCa.id] === 'string')
  .map((r) => ({ jour: r.fields[T.champs.dateCa.id] as string, c: Math.round(Number(r.fields[T.champs.montantFinal.id] ?? 0) * 100), bloc: suivis.get(normaliser(r.fields[T.champs.dealCloser.id])) ?? 'autres' }));

// ---------- Calculs attendus, indépendants du SQL ----------
const auj = jourParis(new Date());
const jours = (d: string, f: string) => {
  const r: string[] = [];
  for (let j = d; j <= f; j = decalerJour(j, 1)) r.push(j);
  return r;
};
const ouvre = (j: string) => ![0, 6].includes(new Date(`${j}T12:00:00Z`).getUTCDay()) && !FERIES.has(j);
const lundi = (j: string) => decalerJour(j, -((new Date(`${j}T12:00:00Z`).getUTCDay() + 6) % 7));
const premier = (j: string) => `${j.slice(0, 8)}01`;
const finMois = (j: string) => decalerJour(premier(decalerJour(premier(j), 32)), -1);
const somme = (js: string[], bloc?: string) => {
  const s = new Set(js);
  return ventes.filter((v) => s.has(v.jour) && (bloc === undefined || v.bloc === bloc)).reduce((t, v) => t + v.c, 0);
};
const euros = (c: number) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
/** Une décimale, demi vers le haut, en entiers exacts. */
function pct(ca: number, ref: number): string {
  if (ref <= 0) return 'aucun';
  const [n, d] = [2n * BigInt(ca - ref) * 1000n + BigInt(ref), 2n * BigInt(ref)];
  const q = n / d;
  return (Number(n % d !== 0n && n < 0n ? q - 1n : q) / 10).toFixed(1);
}

let controles = 0;
let ecarts = 0;
function comparer(quoi: string, airtable: string, ecran: string | null | undefined) {
  controles++;
  const ok = airtable === (ecran ?? 'aucun');
  if (!ok) ecarts++;
  console.log(`${quoi} | ${airtable} | ${ecran ?? 'aucun'} | ${ok ? '0' : 'ÉCART'}`);
}

const rpc = (f: string, a: Record<string, unknown>) => rpcPglite(base, f, a);
const [ca, ecran, periodes, kpi] = [creerLecteurTableauDeBord(rpc), creerLecteurAujourdhui(rpc), creerLecteurPeriodes(rpc), creerLecteurKpi(rpc)];
const total = (l: readonly { bloc: string; ligne: string; ca: string }[]) => l.find((x) => x.bloc === 'total')?.ca;

console.log(`\naujourd’hui : ${auj} ; ${ventes.length} ventes datées\nchiffre | Airtable | écran | écart`);
for (const j of [auj, decalerJour(lundi(auj), -5)]) {
  comparer(`jour ${j}, CA total`, euros(somme([j])), total((await ca.caJour(j)).lignes));
  const avant = jours(decalerJour(j, -15), decalerJour(j, -1)).filter(ouvre).at(-1)!;
  const lu = await ecran.jourPrecedent(j);
  comparer(`jour ouvré avant ${j} : ${avant}, CA total`, `${avant} ${euros(somme([avant]))}`, `${lu.jour} ${lu.caTotal}`);
}
const PERIODES = [
  ['semaine passée', 'semaine', decalerJour(auj, -7)],
  ['semaine d’avant', 'semaine', decalerJour(auj, -14)],
  ['semaine en cours', 'semaine', auj],
  ['mois passé', 'mois', decalerJour(premier(auj), -1)],
  ['mois en cours', 'mois', auj],
] as const;
for (const [nom, periode, j] of PERIODES) {
  const semaine = periode === 'semaine';
  const [d, f] = semaine ? [lundi(j), decalerJour(lundi(j), 6)] : [premier(j), finMois(j)];
  const tous = jours(d, f);
  console.log(`\n${nom}, ${d} au ${f} : équipe ${euros(somme(tous, 'équipe'))}, freelances ${euros(somme(tous, 'freelances'))}, autres ventes ${euros(somme(tous, 'autres'))}`);
  comparer(`${nom}, CA total (carte, tableau, phrase)`, euros(somme(tous)), total(await periodes.parPersonne(periode, j)));
  comparer(`${nom}, CA total (Vue détaillée)`, euros(somme(tous)), total(await kpi.caParLigne(d, f, auj)));
  const refs = semaine ? ([['semaine_precedente', decalerJour(d, -7)], ['semaine_n1', null]] as const) : ([['mois_precedent', premier(decalerJour(d, -1))], ['mois_n1', `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`]] as const);
  for (const [reference, refDebut] of refs) {
    const c = await ca.comparaison(reference as ReferenceComparaison, j);
    const t = c.lignes.find((l) => l.bloc === 'total')!;
    const courant = tous.filter((x) => ouvre(x) && x < auj);
    comparer(`${nom}, ${reference}, CA total comparé`, euros(somme(courant)), t.ca);
    // Référence avant la couverture : jamais de pourcentage, ni pour l'équipe ni pour le total.
    if (refDebut === null || refDebut < COUVERTURE) {
      comparer(`${nom}, ${reference}, pourcentage`, 'aucun', t.ecartPct);
      continue;
    }
    const ref = jours(refDebut, semaine ? decalerJour(refDebut, 6) : finMois(refDebut)).filter(ouvre).slice(0, courant.length);
    comparer(`${nom}, ${reference}, CA total d’alors`, euros(somme(ref)), t.caReference);
    comparer(`${nom}, ${reference}, pourcentage du CA total`, pct(somme(courant), somme(ref)), t.ecartPct);
    comparer(`${nom}, ${reference}, pourcentage de l’équipe`, pct(somme(courant, 'équipe'), somme(ref, 'équipe')), c.lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total')!.ecartPct);
  }
}
const semaines = jours(lundi(decalerJour(COUVERTURE, 6)), decalerJour(lundi(auj), -7)).filter((j) => j === lundi(j));
const parSemaine = semaines.map((l) => somme(jours(l, decalerJour(l, 6))));
const h = await periodes.historiqueTotal();
console.log(`\nHistorique, ${semaines.length} semaines terminées`);
comparer('dernière semaine, CA total', euros(parSemaine.at(-1)!), h.derniereCa);
comparer('meilleure semaine, CA total', euros(Math.max(...parSemaine)), h.meilleureCa);
comparer('dernière semaine, pourcentage face à l’an dernier', 'aucun', h.derniereEcartPct);

console.log(`\n${controles} contrôles, ${ecarts} écart(s)`);
await base.close();
if (ecarts > 0) process.exitCode = 1;
