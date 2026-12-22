/*
 * Recette du lot 6 (vue détaillée), sans rien écrire ailleurs que dans une base locale jetable.
 *
 *   npm run recette:kpi
 *
 * 1. Crée une base PGlite migrée comme la production (tests/aide/base-test.ts).
 * 2. Y lance les VRAIES collectes, en lecture seule sur les sources :
 *      Airtable (reprise complète, clients, inscriptions, désinscriptions, liens) ;
 *      Flunter et Aircall (GET /v1/calls seulement) sur JOURS_APPELS jours.
 *    Le secret PHONE_HASH_SECRET de .env.local hache les numéros (jamais affiché).
 * 3. Relit Airtable par un chemin indépendant (requêtes brutes, règles réécrites ici,
 *    centimes entiers, arrondis en entiers exacts) et compare au centime :
 *      - taux de désinscription de mars, octobre, novembre et décembre 2026 (jusqu'à hier), par commercial (C22) ;
 *      - CA net par format et par spécialité de novembre 2026 ;
 *      - CA net et clients par « Type de client en 2026 », novembre 2026 ;
 *      - clients 2025 non appelés depuis plus de 60 jours (C23) : le dernier appel est
 *        recalculé ici depuis les lignes BRUTES d'appels sortants (sans appels_sortants,
 *        sans C3 : un doublon C3 a la même minute, il ne change pas le maximum).
 * N'affiche que des identifiants techniques, des comptes et des montants, jamais un nom
 * ni un numéro.
 */
import { createHmac } from 'node:crypto';

import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette kpi : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}

const jeton = exiger('AIRTABLE_TOKEN');
const secret = exiger('PHONE_HASH_SECRET');
exiger('FLUNTER_API_KEY');
const SEUIL = 60;
const JOURS_APPELS = SEUIL + 5;
const MOIS = { octobre: ['2026-10-01', '2026-10-31'], novembre: ['2026-11-01', '2026-11-30'] } as const;

const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;

// ---------- 1 et 2 : collectes réelles dans une base locale ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const depotAppels = creerDepotAppelsPglite(base, horloge);
let t0 = Date.now();
const collecte = await executerCollecteAirtable({
  depotCollectes,
  creerDepot: () => creerDepotAirtablePglite(base, horloge),
  lireJeton: () => jeton,
  hacherNumero: hacheurClientsDepuisEnv(process.env),
});
console.log(`collecte airtable ${collecte.mode} : ${collecte.lignes} lignes en ${((Date.now() - t0) / 1000).toFixed(0)} s ; avertissement : ${collecte.avertissement ?? 'aucun'}`);
for (const table of ['regle_reinscription', 'regle_liens_clients']) {
  const { rows } = await base.query<{ etat: string; motif: string | null }>(`select etat, motif from ${table}`);
  console.log(`${table} : ${JSON.stringify(rows[0] ?? null)}`);
}
t0 = Date.now();
const flunter = await executerCollecteFlunter({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours: JOURS_APPELS });
console.log(`collecte flunter : ${flunter.statut === 'succes' ? `${flunter.lignes} appels en ${((Date.now() - t0) / 1000).toFixed(0)} s` : flunter.message}`);
t0 = Date.now();
const aircall = await executerCollecteAircall({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours: JOURS_APPELS });
console.log(`collecte aircall : ${aircall.statut === 'succes' ? `${aircall.lignes} appels en ${((Date.now() - t0) / 1000).toFixed(0)} s` : aircall.message}`);

const maintenant = new Date();
const FORMAT_JOUR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const jourParis = (instant: Date | string) => FORMAT_JOUR.format(typeof instant === 'string' ? new Date(instant) : instant);
const aujourdhui = jourParis(maintenant);
console.log(`instant de la recette : ${maintenant.toISOString()} (jour de Paris ${aujourdhui})`);

// ---------- 3 : lecture indépendante d'Airtable ----------
type Brut = { id: string; createdTime: string; fields: Record<string, unknown> };
async function lireBrut(tableId: string, champs: string[], formule?: string): Promise<Brut[]> {
  const tout: Brut[] = [];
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
    const page = (await reponse.json()) as { records: Brut[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 250));
  } while (offset);
  return tout;
}

const normaliser = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() || null : null);
const P = C.champs.perimetre.options;
const blocDe = (perimetre: unknown) =>
  perimetre === P.equipe.nom || perimetre === P.equipeCaSeulement.nom ? 'equipe' : perimetre === P.freelance.nom ? 'freelances' : null;
const commerciaux = (await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.statut.id, C.champs.perimetre.id]))
  .filter((r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom)
  .map((r) => ({ id: r.id, nom: normaliser(r.fields[C.champs.hubspotName.id]), bloc: blocDe(r.fields[C.champs.perimetre.id]) }));
const parNom = new Map<string, typeof commerciaux>();
for (const c of commerciaux) if (c.nom) parNom.set(c.nom, [...(parNom.get(c.nom) ?? []), c]);
/** Rattachement par nom normalisé, unique parmi les actifs, à un commercial affiché ; sinon null. */
function rattacher(nomBrut: unknown): { id: string; bloc: string } | null {
  const nom = normaliser(nomBrut);
  const candidats = nom ? (parNom.get(nom) ?? []) : [];
  return candidats.length === 1 && candidats[0]!.bloc !== null ? { id: candidats[0]!.id, bloc: candidats[0]!.bloc } : null;
}

function divArrondie(a: bigint, b: bigint): bigint {
  const n = 2n * a + b;
  const d = 2n * b;
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
}
const euros = (c: number) => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2);
const tauxPct = (num: number, den: number) => (den > 0 ? (Number(divArrondie(BigInt(num) * 1000n, BigInt(den))) / 10).toFixed(1) : 'null');
const centimes = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);
const cles = (bloc: string, commercial: string | null) => (commercial ? [`commercial:${commercial}`, bloc, 'total'] : [bloc, 'total']);
const cleSql = (r: { ligne: string; bloc: string; commercial_record_id: string | null }) =>
  r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;

let ecarts = 0;
function ligne(cle: string, attendu: string, obtenu: string) {
  const ok = attendu === obtenu;
  if (!ok) ecarts++;
  console.log(`${cle} | ${attendu} | ${obtenu} | ${ok ? '0' : 'ÉCART'}`);
}

const TY = T.champs.type.options;
const transactions = (
  await lireBrut(T.id, [
    T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.type.id, T.champs.dealCloser.id, T.champs.format.id, T.champs.specialite.id,
    T.champs.inscriptions.id, T.champs.desinscriptions.id,
  ])
).map((r) => {
  const att = rattacher(r.fields[T.champs.dealCloser.id]);
  const liens = (champ: string) => (Array.isArray(r.fields[champ]) ? (r.fields[champ] as string[]) : []);
  return {
    id: r.id,
    date: typeof r.fields[T.champs.dateCa.id] === 'string' ? (r.fields[T.champs.dateCa.id] as string) : null,
    c: centimes(r.fields[T.champs.montantFinal.id]),
    type: r.fields[T.champs.type.id] === TY.inscription.nom ? 'inscription' : r.fields[T.champs.type.id] === TY.desinscription.nom ? 'desinscription' : 'autre',
    commercial: att?.id ?? null,
    // en_attente ne vaut que pour une vente datée d'aujourd'hui : hors des périodes comparées.
    bloc: att?.bloc ?? 'non_attribue',
    format: r.fields[T.champs.format.id],
    specialite: r.fields[T.champs.specialite.id],
    inscriptions: liens(T.champs.inscriptions.id),
    desinscriptions: liens(T.champs.desinscriptions.id),
  };
});
console.log(`\nlecture indépendante : ${commerciaux.length} actifs, ${transactions.length} transactions`);
const dans = (t: { date: string | null }, [debut, fin]: readonly [string, string]) => t.date !== null && t.date >= debut && t.date <= fin;

// ---------- C22 ----------
// Décembre s'arrête à hier : une vente d'aujourd'hui sans commercial est « en attente » (non relu ici).
const hier = new Date(Date.parse(`${aujourdhui}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const PERIODES_C22: Record<string, readonly [string, string]> = { mars: ['2026-03-01', '2026-03-31'], ...MOIS, décembre: ['2026-12-01', hier < '2026-12-31' ? hier : '2026-12-31'] };
for (const [nomMois, bornes] of Object.entries(PERIODES_C22)) {
  console.log(`\nTAUX DE DÉSINSCRIPTION, ventes de ${nomMois} 2026 (clé | Airtable | dashboard | écart)`);
  const a = new Map<string, { ins: number; des: number; nIns: number; nDes: number }>();
  const vide = () => ({ ins: 0, des: 0, nIns: 0, nDes: 0 });
  for (const t of transactions.filter((x) => dans(x, bornes) && x.type !== 'autre')) {
    for (const cle of cles(t.bloc, t.commercial)) {
      const s = a.get(cle) ?? vide();
      if (t.type === 'inscription') a.set(cle, { ...s, ins: s.ins + t.c, nIns: s.nIns + 1 });
      else a.set(cle, { ...s, des: s.des - t.c, nDes: s.nDes + 1 });
    }
  }
  const { rows } = await base.query<{ bloc: string; ligne: string; commercial_record_id: string | null; mi: string; md: string; tm: string | null; ni: number; nd: number; tn: string | null; mure: boolean }>(
    `select bloc, ligne, commercial_record_id, montant_inscrit::text as mi, montant_desinscrit::text as md, taux_montant_pct::text as tm,
            nb_inscriptions as ni, nb_desinscriptions as nd, taux_nombre_pct::text as tn, mure
       from taux_desinscription('personnalisee', $1::date, $2::date, $3::date)`,
    [bornes[1], aujourdhui, bornes[0]],
  );
  console.log(`période mûre : ${rows[0]?.mure}`);
  for (const r of rows) {
    const s = a.get(cleSql(r)) ?? vide();
    ligne(
      cleSql(r),
      `${euros(s.ins)} ; ${euros(s.des)} ; ${tauxPct(s.des, s.ins)} % ; ${s.nIns} ; ${s.nDes} ; ${tauxPct(s.nDes, s.nIns)} %`,
      `${r.mi} ; ${r.md} ; ${r.tm ?? 'null'} % ; ${r.ni} ; ${r.nd} ; ${r.tn ?? 'null'} %`,
    );
  }
}

// ---------- Format et spécialité, novembre ----------
const FO = T.champs.format.options;
const codeFormat = new Map<unknown, string>([
  [FO.eLearning.nom, 'e_learning'], [FO.classeVirtuelle.nom, 'classe_virtuelle'], [FO.presentiel.nom, 'presentiel'], [FO.hybride.nom, 'hybride'],
  [FO.classeVirtuelleEnDouble.nom, 'classe_virtuelle_en_double'],
]);
for (const dimension of ['format', 'specialite'] as const) {
  console.log(`\nCA NET PAR ${dimension.toUpperCase()}, novembre 2026 (clé|valeur | Airtable | dashboard | écart)`);
  const a = new Map<string, { c: number; n: number }>();
  for (const t of transactions.filter((x) => dans(x, MOIS.novembre))) {
    const valeur =
      dimension === 'format'
        ? t.format === undefined || t.format === null ? 'null' : (codeFormat.get(t.format) ?? 'inconnu')
        : typeof t.specialite === 'string' && t.specialite.trim() !== '' ? t.specialite.trim() : 'null';
    for (const cle of cles(t.bloc, t.commercial)) {
      const s = a.get(`${cle}|${valeur}`) ?? { c: 0, n: 0 };
      a.set(`${cle}|${valeur}`, { c: s.c + t.c, n: s.n + 1 });
    }
  }
  const { rows } = await base.query<{ bloc: string; ligne: string; commercial_record_id: string | null; valeur: string | null; ca: string; n: number }>(
    `select bloc, ligne, commercial_record_id, valeur, ca::text, nb_transactions as n from ca_par_dimension($1, 'mois', '2026-11-15'::date, $2::date)`,
    [dimension, aujourdhui],
  );
  const vues = new Set<string>();
  for (const r of rows) {
    const cle = `${cleSql(r)}|${r.valeur ?? 'null'}`;
    vues.add(cle);
    const s = a.get(cle) ?? { c: 0, n: 0 };
    ligne(cle, `${euros(s.c)} ; ${s.n}`, `${r.ca} ; ${r.n}`);
  }
  for (const [cle, s] of a) if (!vues.has(cle)) ligne(cle, `${euros(s.c)} ; ${s.n}`, 'absent');
}

// ---------- Nouveaux et existants, novembre ----------
{
  console.log('\nCA NET PAR TYPE DE CLIENT, novembre 2026 (clé|rattaché|type | Airtable | dashboard | écart)');
  const clients = new Map(
    (await lireBrut(CL.id, [CL.champs.typeClient2026.id])).map((r) => [r.id, typeof r.fields[CL.champs.typeClient2026.id] === 'string' ? (r.fields[CL.champs.typeClient2026.id] as string) : null]),
  );
  const inscriptions = new Map((await lireBrut(I.id, [I.champs.rpps.id])).map((r) => [r.id, Array.isArray(r.fields[I.champs.rpps.id]) ? (r.fields[I.champs.rpps.id] as string[]) : []]));
  const desinscriptions = new Map(
    (await lireBrut(DS.id, [DS.champs.lienInscriptions.id])).map((r) => [r.id, Array.isArray(r.fields[DS.champs.lienInscriptions.id]) ? (r.fields[DS.champs.lienInscriptions.id] as string[]) : []]),
  );
  console.log(`lecture indépendante : ${clients.size} clients, ${inscriptions.size} inscriptions, ${desinscriptions.size} désinscriptions`);
  const unique = (l: string[]) => (l.length === 1 ? l[0]! : null);
  const a = new Map<string, { c: number; n: number; clients: Set<string> }>();
  for (const t of transactions.filter((x) => dans(x, MOIS.novembre))) {
    const ins = t.type === 'inscription' ? unique(t.inscriptions) : t.type === 'desinscription' ? unique(desinscriptions.get(unique(t.desinscriptions) ?? '') ?? []) : null;
    const client = ins !== null ? unique(inscriptions.get(ins) ?? []) : null;
    const rattache = client !== null && clients.has(client);
    const cleType = `${rattache}|${rattache ? (clients.get(client!) ?? 'null') : 'null'}`;
    for (const cle of cles(t.bloc, t.commercial)) {
      const s = a.get(`${cle}|${cleType}`) ?? { c: 0, n: 0, clients: new Set<string>() };
      if (rattache) s.clients.add(client!);
      a.set(`${cle}|${cleType}`, { c: s.c + t.c, n: s.n + 1, clients: s.clients });
    }
  }
  const { rows } = await base.query<{ disponible: boolean; bloc: string; ligne: string; commercial_record_id: string | null; client_rattache: boolean; type_client: string | null; ca: string; nc: number; n: number }>(
    `select disponible, bloc, ligne, commercial_record_id, client_rattache, type_client, ca::text, nb_clients as nc, nb_transactions as n
       from clients_par_type('mois', '2026-11-15'::date, $1::date)`,
    [aujourdhui],
  );
  if (rows[0]?.disponible !== true) ligne('clients_par_type disponible', 'true', String(rows[0]?.disponible));
  else {
    const vues = new Set<string>();
    for (const r of rows) {
      const cle = `${cleSql(r)}|${r.client_rattache}|${r.type_client ?? 'null'}`;
      vues.add(cle);
      const s = a.get(cle) ?? { c: 0, n: 0, clients: new Set() };
      ligne(cle, `${euros(s.c)} ; ${s.clients.size} clients ; ${s.n}`, `${r.ca} ; ${r.nc} clients ; ${r.n}`);
    }
    for (const [cle, s] of a) if (!vues.has(cle)) ligne(cle, `${euros(s.c)} ; ${s.clients.size} clients ; ${s.n}`, 'absent');
  }
}

// ---------- C23 : clients 2025 non appelés depuis plus de 60 jours ----------
{
  console.log(`\nCLIENTS 2025 NON APPELÉS DEPUIS PLUS DE ${SEUIL} JOURS (clé | Airtable + appels bruts | dashboard | écart)`);
  // Hachage réécrit ici : E.164 (séparateurs retirés, 00 → +), HMAC-SHA256 hexadécimal.
  const hacher = (brut: unknown) => {
    if (typeof brut !== 'string') return null;
    let n = brut.trim().replace(/[\s.\-()]/g, '');
    if (n.startsWith('00')) n = `+${n.slice(2)}`;
    return /^\+\d{8,15}$/.test(n) ? createHmac('sha256', secret).update(n, 'utf8').digest('hex') : null;
  };
  const clients = await lireBrut(
    CL.id,
    [CL.champs.totalInscriptions2025.id, CL.champs.proprietaireContact.id, CL.champs.numeroTelephone.id, CL.champs.dernierAppelAircall.id],
    `{${CL.champs.totalInscriptions2025.id}} > 0`,
  );
  const { rows: appels } = await base.query<{ numero_hache: string; dernier: Date }>(`
    select numero_hache, max(debut) as dernier from (
      select numero_hache, started_at as debut from aircall_calls where direction = 'outbound' and numero_hache is not null
      union all
      select numero_hache, debut from flunter_calls where not est_entrant and numero_hache is not null
    ) a group by numero_hache`);
  const dernierParNumero = new Map(appels.map((a) => [a.numero_hache, a.dernier.toISOString()]));
  const { rows: couverture } = await base.query<{ aircall: Date | null; flunter: Date | null }>(
    `select (select min(started_at) from aircall_calls where direction = 'outbound') as aircall, (select min(debut) from flunter_calls where not est_entrant) as flunter`,
  );
  const joursEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
  const a = new Map<string, number[]>();
  let avecChampAirtable = 0;
  for (const c of clients) {
    const att = rattacher(c.fields[CL.champs.proprietaireContact.id]);
    const hache = hacher(c.fields[CL.champs.numeroTelephone.id]);
    const airtable = typeof c.fields[CL.champs.dernierAppelAircall.id] === 'string' ? (c.fields[CL.champs.dernierAppelAircall.id] as string) : null;
    if (airtable) avecChampAirtable++;
    const candidats = [airtable, hache ? (dernierParNumero.get(hache) ?? null) : null].filter((x): x is string => x !== null).sort();
    const dernier = candidats.at(-1) ?? null;
    const etat = dernier !== null ? (joursEntre(jourParis(dernier), aujourdhui) <= SEUIL ? 0 : 1) : hache !== null ? 2 : 3;
    for (const cle of cles(att?.bloc ?? 'non_rattache', att?.id ?? null)) {
      const s = a.get(cle) ?? [0, 0, 0, 0];
      s[etat]!++;
      a.set(cle, s);
    }
  }
  console.log(`lecture indépendante : ${clients.length} clients 2025, dont ${avecChampAirtable} avec « Last Aircall call timestamp » rempli ; ${appels.length} numéros appelés`);
  const { rows } = await base.query<{ disponible: boolean; bloc: string; ligne: string; commercial_record_id: string | null; ap: number; na: number; ja: number; ix: number; aircall: string | null; flunter: string | null; complete: boolean }>(
    `select disponible, bloc, ligne, commercial_record_id, nb_appeles as ap, nb_non_appeles as na, nb_jamais_appeles as ja, nb_numero_inexploitable as ix,
            aircall_depuis::text as aircall, flunter_depuis::text as flunter, couverture_complete as complete
       from clients_non_appeles($1::timestamptz)`,
    [maintenant.toISOString()],
  );
  ligne('couverture Aircall depuis', couverture[0]?.aircall ? jourParis(couverture[0].aircall) : 'null', rows[0]?.aircall ?? 'null');
  ligne('couverture Flunter depuis', couverture[0]?.flunter ? jourParis(couverture[0].flunter) : 'null', rows[0]?.flunter ?? 'null');
  console.log(`couverture complète selon le dashboard : ${rows[0]?.complete}`);
  if (rows[0]?.disponible !== true) ligne('clients_non_appeles disponible', 'true', String(rows[0]?.disponible));
  else
    for (const r of rows) {
      const s = a.get(cleSql(r)) ?? [0, 0, 0, 0];
      ligne(cleSql(r), `${s[0]} appelés ; ${s[1]} non appelés ; ${s[2]} jamais ; ${s[3]} sans numéro`, `${r.ap} appelés ; ${r.na} non appelés ; ${r.ja} jamais ; ${r.ix} sans numéro`);
    }
}

console.log(`\nécarts : ${ecarts}`);
if (ecarts > 0) process.exitCode = 1;
await base.close();
