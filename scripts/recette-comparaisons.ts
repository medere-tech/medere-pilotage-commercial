/*
 * Recette du lot 4 (comparaisons, vue mois, ventes et panier), sans rien écrire
 * ailleurs que dans une base locale jetable.
 *
 *   npm run recette:comparaisons
 *
 * 1. Crée une base PGlite migrée comme la production (tests/aide/base-test.ts).
 * 2. Y lance la VRAIE collecte Airtable (reprise complète), en lecture seule sur
 *    Airtable (jeton AIRTABLE_TOKEN de .env.local).
 * 3. Relit Airtable par un chemin indépendant (requête brute, fériés recopiés de
 *    docs/reconnaissance.md §7, règles C13 et C15 réécrites ici, centimes entiers et
 *    arrondis en entiers exacts) et compare, au centime, pour trois « aujourd'hui »
 *    simulés (un mardi, un vendredi, un premier jour de mois) :
 *      - le CA du mois par commercial et par bloc (ca_mois) ;
 *      - les comparaisons à la semaine précédente et au mois précédent (comparaison_ca),
 *        et l'état des comparaisons N-1 (couverture D1 amendée par Q21 : la plus
 *        tardive du réglage et de la plus ancienne création) ;
 *      - le nombre de ventes et le panier moyen du mois et de la semaine (ventes_par_ligne) ;
 *      - la projection de fin de mois (synthese_mois, C12).
 * N'affiche que des identifiants techniques, des comptes et des montants, jamais un nom.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { executerCollecteAirtable } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { decalerJour, jourParis } from '../src/lib/temps/paris.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

const AUJOURDHUIS = [
  ['mardi', '2026-12-08'],
  ['vendredi', '2026-12-04'],
  ['premier jour du mois', '2026-12-01'],
] as const;

// Fériés de métropole, recopiés de l'API de la DINUM (docs/reconnaissance.md, §7) : chemin indépendant du SQL.
const FERIES = new Set([
  '2025-01-01', '2025-04-21', '2025-05-01', '2025-05-08', '2025-05-29', '2025-06-09', '2025-07-14', '2025-08-15', '2025-11-01', '2025-11-11', '2025-12-25',
  '2026-01-01', '2026-04-06', '2026-05-01', '2026-05-08', '2026-05-14', '2026-05-25', '2026-07-14', '2026-08-15', '2026-11-01', '2026-11-11', '2026-12-25',
]);

const jeton = process.env.AIRTABLE_TOKEN?.trim();
if (!jeton) throw new Error('recette : variable d’environnement AIRTABLE_TOKEN absente (lancer avec --env-file=.env.local)');

const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;

// ---------- 1 et 2 : collecte réelle dans une base locale ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const debut = Date.now();
const collecte = await executerCollecteAirtable({ depotCollectes, creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jeton });
console.log(`collecte ${collecte.mode} : ${collecte.lignes} lignes en ${((Date.now() - debut) / 1000).toFixed(1)} s ; avertissement : ${collecte.avertissement ?? 'aucun'}`);

// ---------- 3 : lecture indépendante d'Airtable ----------
type Cellules = Record<string, unknown>;
async function lireBrut(tableId: string, champs: string[]): Promise<{ id: string; createdTime: string; fields: Cellules }[]> {
  const tout: { id: string; createdTime: string; fields: Cellules }[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${AIRTABLE.base.id}/${tableId}`);
    url.searchParams.set('returnFieldsByFieldId', 'true');
    url.searchParams.set('pageSize', '100');
    for (const c of champs) url.searchParams.append('fields[]', c);
    if (offset) url.searchParams.set('offset', offset);
    const reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    if (!reponse.ok) throw new Error(`recette, lecture brute ${tableId} : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: { id: string; createdTime: string; fields: Cellules }[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 250));
  } while (offset);
  return tout;
}

const normaliser = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() || null : null);
const P = C.champs.perimetre.options;
const blocDe = (perimetre: string | undefined) =>
  perimetre === P.equipe.nom || perimetre === P.equipeCaSeulement.nom ? 'equipe' : perimetre === P.freelance.nom ? 'freelances' : 'non_attribue';

const commerciaux = (await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.statut.id, C.champs.perimetre.id]))
  .filter((r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom)
  .map((r) => ({ id: r.id, nom: normaliser(r.fields[C.champs.hubspotName.id]), bloc: blocDe(r.fields[C.champs.perimetre.id] as string | undefined) }));
const parNom = new Map<string, typeof commerciaux>();
for (const c of commerciaux) if (c.nom) parNom.set(c.nom, [...(parNom.get(c.nom) ?? []), c]);

const TYPES_VENTE = new Set<string>([T.champs.type.options.inscription.nom, T.champs.type.options.devis.nom]);
const brutes = await lireBrut(T.id, [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.dealCloser.id, T.champs.type.id]);
// Décision de Déthié du 11/12/2026 (Q21), recopiée ici pour un calcul indépendant du réglage en base.
const DEBUT_COUVERTURE_Q21 = '2026-02-01';
const couvertureDonnees = jourParis(new Date(brutes.reduce((m, r) => (r.createdTime < m ? r.createdTime : m), '9999')));
const couverture = couvertureDonnees > DEBUT_COUVERTURE_Q21 ? couvertureDonnees : DEBUT_COUVERTURE_Q21;
const toutesTransactions = brutes
  .filter((r) => typeof r.fields[T.champs.dateCa.id] === 'string')
  .map((r) => ({
    date: r.fields[T.champs.dateCa.id] as string,
    centimes: typeof r.fields[T.champs.montantFinal.id] === 'number' ? Math.round((r.fields[T.champs.montantFinal.id] as number) * 100) : 0,
    dealCloser: r.fields[T.champs.dealCloser.id],
    type: r.fields[T.champs.type.id],
  }));
const aujourdhuiReel = jourParis(new Date());
console.log(
  `lecture indépendante : ${commerciaux.length} actifs, ${brutes.length} transactions (${toutesTransactions.length} datées), ` +
    `couverture : données ${couvertureDonnees}, effective ${couverture}, transactions datées après aujourd'hui (${aujourdhuiReel}) : ` +
    `${toutesTransactions.filter((t) => t.date > aujourdhuiReel).length}`,
);

// ---------- Calculs attendus, indépendants du SQL ----------
const ouvre = (j: string) => {
  const d = new Date(`${j}T12:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5 && !FERIES.has(j);
};
function jours(debutP: string, finP: string): string[] {
  const r: string[] = [];
  for (let j = debutP; j <= finP; j = decalerJour(j, 1)) r.push(j);
  return r;
}
const lundiDe = (j: string) => decalerJour(j, -((new Date(`${j}T12:00:00Z`).getUTCDay() + 6) % 7));
const debutMois = (j: string) => `${j.slice(0, 8)}01`;
const finMois = (j: string) => decalerJour(debutMois(decalerJour(debutMois(j), 32)), -1);
const moisPrecedent = (j: string) => debutMois(decalerJour(debutMois(j), -1));

/** Clé d'attribution d'une transaction : bloc et commercial (même règle que recette-ca.ts). */
function attribuer(t: (typeof toutesTransactions)[number], aujourdhui: string): { bloc: string; commercial: string | null } {
  const nom = normaliser(t.dealCloser);
  const candidats = nom ? (parNom.get(nom) ?? []) : [];
  if (nom === null && typeof t.dealCloser !== 'object' && t.date === aujourdhui) return { bloc: 'en_attente', commercial: null };
  if (candidats.length === 1 && candidats[0]!.bloc !== 'non_attribue') return { bloc: candidats[0]!.bloc, commercial: candidats[0]!.id };
  return { bloc: 'non_attribue', commercial: null };
}

type Somme = { centimes: number; ventes: number };
/** Sommes par clé « bloc » ou « commercial:<id> », plus « total », sur un ensemble de jours. */
function sommes(joursRetenus: Set<string>, aujourdhui: string): Map<string, Somme> {
  const r = new Map<string, Somme>();
  const ajouter = (cle: string, c: number, vente: boolean) => {
    const s = r.get(cle) ?? { centimes: 0, ventes: 0 };
    r.set(cle, { centimes: s.centimes + c, ventes: s.ventes + (vente ? 1 : 0) });
  };
  for (const c of commerciaux) if (c.bloc !== 'non_attribue') ajouter(`commercial:${c.id}`, 0, false);
  for (const b of ['equipe', 'freelances', 'non_attribue']) ajouter(b, 0, false);
  for (const t of toutesTransactions) {
    if (!joursRetenus.has(t.date)) continue;
    const vente = TYPES_VENTE.has(t.type as string) && t.centimes > 0;
    const a = attribuer(t, aujourdhui);
    ajouter('total', t.centimes, vente);
    ajouter(a.bloc, t.centimes, vente);
    if (a.commercial) ajouter(`commercial:${a.commercial}`, t.centimes, vente);
  }
  return r;
}

// Arrondi demi vers le haut en entiers exacts : floor(a / b + 1/2) = floor((2a + b) / 2b), b > 0.
function divArrondie(a: bigint, b: bigint): bigint {
  const n = 2n * a + b;
  const d = 2n * b;
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
}
const euros = (c: number | bigint | null | undefined) => (c === null || c === undefined ? 'null' : (Number(c) / 100).toFixed(2));

let ecarts = 0;
function ligne(cle: string, attendu: string, obtenu: string) {
  const ok = attendu === obtenu;
  if (!ok) ecarts++;
  console.log(`${cle} | ${attendu} | ${obtenu} | ${ok ? '0' : 'ÉCART'}`);
}

{
  const { rows } = await base.query<{ c: string | null }>('select couverture_ca()::text as c');
  ligne('couverture effective (couverture_ca)', couverture, rows[0]?.c ?? 'null');
}

for (const [libelle, aujourdhui] of AUJOURDHUIS) {
  console.log(`\n================ AUJOURD'HUI SIMULÉ : ${libelle} ${aujourdhui} ================`);

  // --- CA du mois et ventes / panier (mois et semaine), C13 ---
  for (const [nomPeriode, d, f] of [
    ['MOIS', debutMois(aujourdhui), finMois(aujourdhui)],
    ['SEMAINE', lundiDe(aujourdhui), decalerJour(lundiDe(aujourdhui), 6)],
  ] as const) {
    const attendu = sommes(new Set(jours(d, f)), aujourdhui);
    const { rows } = await base.query<{ bloc: string; ligne: string; commercial_record_id: string | null; ca: string; nb_ventes: number; panier_moyen: string | null }>(
      `select bloc, ligne, commercial_record_id, ca::text, nb_ventes, panier_moyen::text from ventes_par_ligne($1::date, $2::date, $3::date)`,
      [d, f, aujourdhui],
    );
    console.log(`\n${nomPeriode} ${d} au ${f} : CA, ventes, panier (clé | Airtable | dashboard | écart)`);
    for (const r of rows) {
      const cle = r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;
      const a = attendu.get(cle) ?? { centimes: 0, ventes: 0 };
      const panier = a.ventes > 0 ? euros(divArrondie(BigInt(a.centimes), BigInt(a.ventes))) : 'null';
      ligne(cle, `${euros(a.centimes)} ; ${a.ventes} ventes ; panier ${panier}`, `${r.ca} ; ${r.nb_ventes} ventes ; panier ${r.panier_moyen ?? 'null'}`);
    }
    if (nomPeriode === 'MOIS') {
      const { rows: m } = await base.query<{ commercial_record_id: string | null; bloc: string; ligne: string; ca: string }>(
        `select commercial_record_id, bloc, ligne, ca::text from ca_mois($1::date, $1::date)`,
        [aujourdhui],
      );
      const equipe = m.find((x) => x.bloc === 'equipe' && x.ligne === 'total');
      ligne('ca_mois, total équipe', euros(attendu.get('equipe')?.centimes), equipe?.ca ?? 'absent');
    }
  }

  // --- Comparaisons à périmètre égal (C15) ---
  for (const reference of ['semaine_precedente', 'mois_precedent', 'semaine_n1', 'mois_n1'] as const) {
    const semaine = reference.startsWith('semaine');
    const d = semaine ? lundiDe(aujourdhui) : debutMois(aujourdhui);
    const f = semaine ? decalerJour(d, 6) : finMois(aujourdhui);
    let refDebut: string | null;
    if (reference === 'semaine_precedente') refDebut = decalerJour(d, -7);
    else if (reference === 'mois_precedent') refDebut = moisPrecedent(aujourdhui);
    else if (reference === 'mois_n1') refDebut = `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
    else refDebut = null; // semaine N-1 : seul l'état est vérifié ici (les trois jours tombent en semaine ISO 49-50, avant la couverture)
    const refFin = refDebut === null ? null : semaine ? decalerJour(refDebut, 6) : finMois(refDebut);
    const courant = jours(d, f).filter((j) => ouvre(j) && j < aujourdhui);
    const k = courant.length;
    const refJours = refDebut === null ? [] : jours(refDebut, refFin!).filter(ouvre).slice(0, k);
    const motifAttendu = k === 0 ? 'aucun_jour_ecoule' : reference === 'semaine_n1' ? 'reference_non_couverte' : refDebut! < couverture ? 'reference_non_couverte' : 'aucun';

    const { rows } = await base.query<{
      k: number; k_reference: number; motif: string | null; ref_debut: string | null; bloc: string; ligne: string;
      commercial_record_id: string | null; ca: string; ca_reference: string | null; ecart: string | null; ecart_pct: string | null;
    }>(
      `select k, k_reference, motif, ref_debut::text, bloc, ligne, commercial_record_id, ca::text, ca_reference::text, ecart::text, ecart_pct::text
         from comparaison_ca($1, $2::date, $2::date)`,
      [reference, aujourdhui],
    );
    const e = rows[0]!;
    console.log(`\nCOMPARAISON ${reference} : période ${d} au ${f}, référence ${refDebut ?? e.ref_debut ?? '—'} ; jours ouvrés comparés ${courant.join(',') || 'aucun'} / ${refJours.join(',') || 'aucun'}`);
    ligne('k ; k_reference ; motif', `${k} ; ${refDebut === null ? e.k_reference : refJours.length} ; ${motifAttendu}`, `${e.k} ; ${e.k_reference} ; ${e.motif ?? 'aucun'}`);
    if (motifAttendu !== 'aucun') continue;
    const sc = sommes(new Set(courant), aujourdhui);
    const sr = sommes(new Set(refJours), aujourdhui);
    for (const r of rows) {
      const cle = r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;
      const ca = sc.get(cle)?.centimes ?? 0;
      const ref = sr.get(cle)?.centimes ?? 0;
      const pct = ref > 0 ? (Number(divArrondie(BigInt(ca - ref) * 1000n, BigInt(ref))) / 10).toFixed(1) : 'null';
      ligne(
        cle,
        `${euros(ca)} ; réf ${euros(ref)} ; écart ${euros(ca - ref)} ; ${pct} %`,
        `${r.ca} ; réf ${r.ca_reference} ; écart ${r.ecart} ; ${r.ecart_pct ?? 'null'} %`,
      );
    }
  }

  // --- Projection de fin de mois (C12) ---
  {
    const d = debutMois(aujourdhui);
    const tous = jours(d, finMois(aujourdhui));
    const n = tous.filter((j) => ouvre(j) && j < aujourdhui).length;
    const restants = tous.filter((j) => ouvre(j) && j >= aujourdhui).length;
    const termines = sommes(new Set(tous.filter((j) => j < aujourdhui)), aujourdhui).get('equipe')!.centimes;
    const ouvresTermines = sommes(new Set(tous.filter((j) => ouvre(j) && j < aujourdhui)), aujourdhui).get('equipe')!.centimes;
    const projection = n === 0 ? null : BigInt(termines) + divArrondie(BigInt(ouvresTermines) * BigInt(restants), BigInt(n));
    const { rows } = await base.query<{ jours_ouvres_termines: number; jours_ouvres_restants: number; projection: string | null; projection_disponible_le: string | null }>(
      `select jours_ouvres_termines, jours_ouvres_restants, projection::text, projection_disponible_le::text from synthese_mois($1::date, $1::date)`,
      [aujourdhui],
    );
    const s = rows[0]!;
    console.log(`\nPROJECTION DE FIN DE MOIS (C12)`);
    ligne('n ; restants ; projection', `${n} ; ${restants} ; ${euros(projection)}`, `${s.jours_ouvres_termines} ; ${s.jours_ouvres_restants} ; ${s.projection ?? 'null'}`);
    console.log(`projection disponible le (dashboard) : ${s.projection_disponible_le}`);
  }
}

console.log(`\nécarts : ${ecarts}`);
if (ecarts > 0) process.exitCode = 1;
await base.close();
