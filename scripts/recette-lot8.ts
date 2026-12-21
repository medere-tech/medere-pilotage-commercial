/*
 * Recette du lot 8, sans rien écrire ailleurs que dans une base locale jetable.
 *
 *   npm run recette:lot8
 *
 * 1. Crée une base PGlite migrée comme la production (tests/aide/base-test.ts) et y lance
 *    les VRAIES collectes, en lecture seule sur les sources : Airtable (reprise complète,
 *    durée mesurée), Flunter et Aircall (GET /v1/calls seulement) depuis le 25/10/2026.
 *    PHONE_HASH_SECRET de .env.local hache les numéros (jamais affiché).
 * 2. Partie A (C17 amendée) : la liste des clients de N-1 = 2025 calculée par la base depuis
 *    les inscriptions est comparée, client par client et au centime, au rollup Airtable
 *    « Total inscriptions » de l'année (lu brut, champ par ID).
 * 3. Partie B (ADR-006 amendée) : numéros de tous les clients, relus bruts et hachés ici
 *    (E.164 et HMAC réécrits) : vides, illisibles, hachés, partagés ; comparés à la base.
 * 4. Partie C (C26) : taux de conversion de la semaine du 07/12/2026 et du mois de
 *    novembre 2026, recalculés ICI sans aucune fonction SQL du dashboard : appels bruts
 *    (C3, C4 et rattachement par email réécrits), transactions, inscriptions et clients
 *    relus bruts dans Airtable (C2, C13, liens et jours ouvrés C6 réécrits) ; comparés au
 *    contact près, par commercial et par bloc. Puis 10 conversions vérifiées une par une
 *    dans Airtable (lecture d'enregistrements par identifiant).
 * N'affiche que des identifiants techniques, des comptes et des montants : jamais un nom,
 * un email ni un numéro.
 */
import { createHmac } from 'node:crypto';

import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette lot 8 : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}

const jeton = exiger('AIRTABLE_TOKEN');
const secret = exiger('PHONE_HASH_SECRET');
exiger('FLUNTER_API_KEY');

const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;

const DEBUT_APPELS = '2026-10-25';
const PERIODES = [
  { nom: 'semaine du 07/12/2026', sql: ['semaine', '2026-12-07'], debut: '2026-12-07', fin: '2026-12-13' },
  { nom: 'mois de novembre 2026', sql: ['mois', '2026-11-15'], debut: '2026-11-01', fin: '2026-11-30' },
] as const;
const VENTES_DEBUT = '2026-11-01';
const VENTES_FIN = '2026-12-14'; // jour ouvré suivant du 13/12/2026 (vérifié plus bas)

// ---------- 1 : collectes réelles dans une base locale ----------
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
const { rows: parAnnee } = await base.query<{ annee: number | null; n: number }>(
  'select extract(year from date_inscription)::int as annee, count(*)::int as n from airtable_inscriptions group by 1 order by 1',
);
console.log(`inscriptions collectées par année : ${parAnnee.map((r) => `${r.annee ?? 'sans date'} → ${r.n}`).join(' ; ')}`);
const repriseJours = Math.ceil((Date.now() - Date.parse(`${DEBUT_APPELS}T00:00:00Z`)) / 86_400_000) + 1;
t0 = Date.now();
const flunter = await executerCollecteFlunter({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
console.log(`collecte flunter : ${flunter.statut === 'succes' ? `${flunter.lignes} appels en ${((Date.now() - t0) / 1000).toFixed(0)} s` : flunter.message}`);
t0 = Date.now();
const aircall = await executerCollecteAircall({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
console.log(`collecte aircall : ${aircall.statut === 'succes' ? `${aircall.lignes} appels en ${((Date.now() - t0) / 1000).toFixed(0)} s` : aircall.message}`);

const maintenant = new Date();
const FORMAT_JOUR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const FORMAT_MINUTE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const jourParis = (instant: Date) => FORMAT_JOUR.format(instant);
const minuteParis = (instant: Date) => FORMAT_MINUTE.format(instant);
const aujourdhui = jourParis(maintenant);
console.log(`instant de la recette : ${maintenant.toISOString()} (jour de Paris ${aujourdhui})`);

// ---------- lecture brute d'Airtable (chemin indépendant de la collecte) ----------
type Brut = { id: string; fields: Record<string, unknown> };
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

let ecarts = 0;
function ligne(cle: string, attendu: string, obtenu: string) {
  const ok = attendu === obtenu;
  if (!ok) ecarts++;
  console.log(`${cle} | ${attendu} | ${obtenu} | ${ok ? '0' : 'ÉCART'}`);
}
const centimes = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);
const euros = (c: number) => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2);
function divArrondie(a: bigint, b: bigint): bigint {
  const n = 2n * a + b;
  const d = 2n * b;
  return n / d;
}
const tauxPct = (num: number, den: number) => (den > 0 ? (Number(divArrondie(BigInt(num) * 1000n, BigInt(den))) / 10).toFixed(1) : 'null');

// Hachage réécrit ici (ADR-006) : E.164 (séparateurs retirés, 00 → +, + puis 8 à 15 chiffres
// sans 0 en tête), HMAC-SHA256 hexadécimal.
function hacher(brut: unknown): string | null {
  if (typeof brut !== 'string') return null;
  let n = brut.trim().replace(/[\s.\-()]/g, '');
  if (n.startsWith('00')) n = `+${n.slice(2)}`;
  return /^\+[1-9]\d{7,14}$/.test(n) ? createHmac('sha256', secret).update(n, 'utf8').digest('hex') : null;
}

// ---------- 2 et 3 : clients (rollup et numéros), lus bruts en une passe ----------
const ROLLUP = CL.champs.totalInscriptions2025;
const clientsBruts = await lireBrut(CL.id, [ROLLUP.id, CL.champs.numeroTelephone.id]);
console.log(`\nclients lus bruts : ${clientsBruts.length}`);

console.log('\n=== Partie A : clients de N-1 = 2025 (base) face au rollup Airtable ===');
const rollup = new Map<string, number>();
let rollupNonNumerique = 0;
for (const c of clientsBruts) {
  const v = c.fields[ROLLUP.id];
  if (v !== undefined && typeof v !== 'number') rollupNonNumerique++;
  if (typeof v === 'number' && centimes(v) > 0) rollup.set(c.id, centimes(v));
}
// La date du 11/12/2026 fixe N = 2026, donc N-1 = 2025, l'année du rollup ; c'est aussi l'année du jour de la recette.
const { rows: reference } = await base.query<{ client_record_id: string; montant: string }>(
  `select client_record_id, montant_reference::text as montant from clients_reference('2026-12-11')`,
);
const calcule = new Map(reference.map((r) => [r.client_record_id, Math.round(Number(r.montant) * 100)]));
const absents = [...rollup.keys()].filter((id) => !calcule.has(id));
const enTrop = [...calcule.keys()].filter((id) => !rollup.has(id));
const montantsDifferents = [...rollup.keys()].filter((id) => calcule.has(id) && calcule.get(id) !== rollup.get(id));
console.log(`rollup non numérique : ${rollupNonNumerique}`);
ligne('clients de 2025 (nombre)', String(rollup.size), String(calcule.size));
ligne('clients du rollup absents de la base', '0', String(absents.length));
ligne('clients de la base absents du rollup', '0', String(enTrop.length));
ligne('clients au montant différent', '0', String(montantsDifferents.length));
ligne('somme des montants de référence', euros([...rollup.values()].reduce((a, b) => a + b, 0)), euros([...calcule.values()].reduce((a, b) => a + b, 0)));
for (const id of [...absents, ...enTrop, ...montantsDifferents].slice(0, 20)) {
  console.log(`  écart : ${id} rollup ${euros(rollup.get(id) ?? 0)} base ${euros(calcule.get(id) ?? 0)}`);
}

console.log('\n=== Partie B : numéros de tous les clients ===');
const clientsParHache = new Map<string, string[]>();
let vides = 0;
let illisibles = 0;
for (const c of clientsBruts) {
  const brut = c.fields[CL.champs.numeroTelephone.id];
  if (typeof brut !== 'string' || brut.trim() === '') {
    vides++;
    continue;
  }
  const h = hacher(brut);
  if (h === null) {
    illisibles++;
    continue;
  }
  clientsParHache.set(h, [...(clientsParHache.get(h) ?? []), c.id]);
}
const haches = clientsBruts.length - vides - illisibles;
const partages = [...clientsParHache.values()].filter((l) => l.length > 1);
console.log(`clients ${clientsBruts.length} ; numéro vide ${vides} ; illisible (non E.164) ${illisibles} ; haché ${haches}`);
console.log(`numéros distincts ${clientsParHache.size} ; partagés par plusieurs clients ${partages.length} (clients concernés ${partages.reduce((a, l) => a + l.length, 0)}, au plus ${Math.max(0, ...partages.map((l) => l.length))} clients par numéro)`);
const { rows: compteBase } = await base.query<{ n: number; d: number; c: number }>(
  'select count(telephone_hache)::int as n, count(distinct telephone_hache)::int as d, count(*)::int as c from airtable_clients',
);
ligne('clients en base', String(clientsBruts.length), String(compteBase[0]!.c));
ligne('clients au numéro haché', String(haches), String(compteBase[0]!.n));
ligne('numéros hachés distincts', String(clientsParHache.size), String(compteBase[0]!.d));
let hachesDifferents = 0;
{
  const { rows } = await base.query<{ record_id: string; telephone_hache: string | null }>('select record_id, telephone_hache from airtable_clients');
  const parId = new Map(rows.map((r) => [r.record_id, r.telephone_hache]));
  for (const c of clientsBruts) if ((parId.get(c.id) ?? null) !== hacher(c.fields[CL.champs.numeroTelephone.id])) hachesDifferents++;
}
ligne('clients au haché différent (base / recette)', '0', String(hachesDifferents));

// ---------- 4 : C26 recalculé sans les fonctions SQL du dashboard ----------
console.log('\n=== Partie C : conversion appel décroché → vente (C26) ===');
const normaliserNom = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() || null : null);
const normaliserEmail = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() || null : null);
const P = C.champs.perimetre.options;
const commerciaux = (await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.email.id, C.champs.statut.id, C.champs.perimetre.id]))
  .filter((r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom)
  .map((r) => {
    const perimetre = r.fields[C.champs.perimetre.id];
    return {
      id: r.id,
      nom: normaliserNom(r.fields[C.champs.hubspotName.id]),
      email: normaliserEmail(r.fields[C.champs.email.id]),
      // C7 et C8 : activité de l'équipe (hors « CA seulement ») et des freelances.
      blocActivite: perimetre === P.equipe.nom ? 'equipe' : perimetre === P.freelance.nom ? 'freelances' : null,
      // C2 : un commercial rattachable par son nom doit avoir un périmètre affiché (CA).
      blocCa: perimetre === P.equipe.nom || perimetre === P.equipeCaSeulement.nom ? 'equipe' : perimetre === P.freelance.nom ? 'freelances' : null,
    };
  });
function uniques<K>(cle: (c: (typeof commerciaux)[number]) => K | null) {
  const m = new Map<K, (typeof commerciaux)[number][]>();
  for (const c of commerciaux) {
    const k = cle(c);
    if (k !== null) m.set(k, [...(m.get(k) ?? []), c]);
  }
  return new Map([...m].filter(([, l]) => l.length === 1).map(([k, l]) => [k, l[0]!]));
}
const parEmail = uniques((c) => c.email);
const parNom = uniques((c) => c.nom);
const blocActivite = new Map(commerciaux.map((c) => [c.id, c.blocActivite]));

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
  return new Set([
    ...['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((md) => `${annee}-${md}`),
    plusJours(p, 1), plusJours(p, 39), plusJours(p, 50),
  ]);
}
const estOuvre = (jour: string) => {
  const js = new Date(`${jour}T00:00:00Z`).getUTCDay();
  return js !== 0 && js !== 6 && !feries(Number(jour.slice(0, 4))).has(jour);
};
function ouvreSuivant(jour: string): string {
  let j = plusJours(jour, 1);
  while (!estOuvre(j)) j = plusJours(j, 1);
  return j;
}
ligne('jour ouvré suivant du 13/12/2026', VENTES_FIN, ouvreSuivant('2026-12-13'));
for (const p of PERIODES) ligne(`${p.nom} entièrement mûre au ${aujourdhui}`, 'true', String(ouvreSuivant(p.fin) < aujourdhui));

// Appels bruts (tables des collectes, sans appels_sortants) : sortants, rattachés par email (C25).
const { rows: seuilRows } = await base.query<{ valeur: string }>(`select valeur::text from reglages where cle = 'seuil_decroche_secondes'`);
const seuil = Number(seuilRows[0]!.valeur);
console.log(`seuil « appel décroché » (réglage) : ${seuil} s`);
type Appel = { source: string; id: string; commercial: string; hache: string | null; debut: Date; duree: number; priorite: number };
const appels: Appel[] = [];
{
  const { rows: ac } = await base.query<{ call_id: string; email: string | null; numero_hache: string | null; started_at: Date; answered_at: Date | null; ended_at: Date | null }>(
    `select a.call_id::text, u.email, a.numero_hache, a.started_at, a.answered_at, a.ended_at
       from aircall_calls a join aircall_utilisateurs u on u.aircall_user_id = a.aircall_user_id where a.direction = 'outbound'`,
  );
  for (const a of ac) {
    const c = parEmail.get(normaliserEmail(a.email) ?? '');
    if (!c) continue;
    const duree = a.answered_at && a.ended_at ? Math.max((a.ended_at.getTime() - a.answered_at.getTime()) / 1000, 0) : 0;
    appels.push({ source: 'aircall', id: a.call_id, commercial: c.id, hache: a.numero_hache, debut: a.started_at, duree, priorite: 1 });
  }
  const { rows: fl } = await base.query<{ uuid: string; email: string | null; numero_hache: string | null; debut: Date; duree_secondes: number }>(
    `select f.uuid, u.email, f.numero_hache, f.debut, f.duree_secondes from flunter_calls f join flunter_utilisateurs u on u.uuid = f.flunter_user_uuid where not f.est_entrant`,
  );
  for (const f of fl) {
    const c = parEmail.get(normaliserEmail(f.email) ?? '');
    if (!c) continue;
    appels.push({ source: 'flunter', id: f.uuid, commercial: c.id, hache: f.numero_hache, debut: f.debut, duree: Number(f.duree_secondes), priorite: 2 });
  }
  const { rows: b } = await base.query<{ m: Date | null }>('select min(started_at) as m from aircall_calls');
  console.log(`premier appel Aircall en base : ${b[0]?.m ? jourParis(b[0].m) : 'aucun'} (l'historique HubSpot ne compte qu'avant ; recette sans HubSpot)`);
  ligne('bascule Aircall avant le 01/11/2026', 'true', String(b[0]?.m != null && jourParis(b[0].m) < '2026-11-01'));
}
// C3 réécrit : par commercial, numéro et minute de Paris, on garde Aircall, puis le plus tôt, puis le plus petit identifiant.
const gardes = new Map<string, Appel>();
const avant = (x: Appel, y: Appel) =>
  x.priorite !== y.priorite ? x.priorite < y.priorite : x.debut.getTime() !== y.debut.getTime() ? x.debut < y.debut : x.id < y.id;
for (const a of appels) {
  if (a.hache === null) continue;
  const cle = `${a.commercial}|${a.hache}|${minuteParis(a.debut)}`;
  const g = gardes.get(cle);
  if (!g || avant(a, g)) gardes.set(cle, a);
}
type Contact = { commercial: string; jour: string; hache: string };
const contacts = new Map<string, Contact>();
for (const a of gardes.values()) {
  const jour = jourParis(a.debut);
  if (jour < VENTES_DEBUT || jour > '2026-12-13') continue;
  if (!(Math.round(a.duree * 1000) / 1000 > seuil)) continue; // C4 strict, durée au millième comme la base
  if (!blocActivite.get(a.commercial)) continue;
  contacts.set(`${a.commercial}|${jour}|${a.hache}`, { commercial: a.commercial, jour, hache: a.hache! });
}

// Ventes (C13) et leur client, relus bruts : transaction → inscription (une seule) → client (un seul).
const TY = T.champs.type.options;
const transactions = await lireBrut(
  T.id,
  [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.type.id, T.champs.dealCloser.id, T.champs.inscriptions.id],
  `AND(NOT(IS_BEFORE({${T.champs.dateCa.id}}, '${VENTES_DEBUT}')), NOT(IS_AFTER({${T.champs.dateCa.id}}, '${VENTES_FIN}')))`,
);
const inscriptionsLiees = await lireBrut(I.id, [I.champs.rpps.id], `LEN(ARRAYJOIN({${I.champs.transactions.id}})) > 0`);
const clientDInscription = new Map(
  inscriptionsLiees.flatMap((i) => {
    const l = i.fields[I.champs.rpps.id];
    return Array.isArray(l) && l.length === 1 ? [[i.id, l[0] as string] as const] : [];
  }),
);
type Vente = { tx: string; commercial: string; date: string; client: string | null };
const ventes: Vente[] = [];
for (const t of transactions) {
  const type = t.fields[T.champs.type.id];
  if (!(type === TY.inscription.nom || type === TY.devis.nom) || centimes(t.fields[T.champs.montantFinal.id]) <= 0) continue;
  const c = parNom.get(normaliserNom(t.fields[T.champs.dealCloser.id]) ?? '');
  if (!c || c.blocCa === null) continue;
  const liens = t.fields[T.champs.inscriptions.id];
  const ins = type === TY.inscription.nom && Array.isArray(liens) && liens.length === 1 ? (liens[0] as string) : null;
  ventes.push({ tx: t.id, commercial: c.id, date: t.fields[T.champs.dateCa.id] as string, client: ins ? (clientDInscription.get(ins) ?? null) : null });
}
console.log(`ventes relues (${VENTES_DEBUT} au ${VENTES_FIN}) : ${ventes.length}, dont ${ventes.filter((v) => v.client).length} rapprochées d’un client`);
const ventesParClient = new Map<string, Vente[]>();
for (const v of ventes) if (v.client) ventesParClient.set(v.client, [...(ventesParClient.get(v.client) ?? []), v]);

for (const p of PERIODES) {
  console.log(`\n--- ${p.nom} ---`);
  const agregat = new Map<string, [number, number, number, number]>();
  for (const c of contacts.values()) {
    if (c.jour < p.debut || c.jour > p.fin) continue;
    const clients = clientsParHache.get(c.hache) ?? [];
    const converti = clients.some((cl) =>
      (ventesParClient.get(cl) ?? []).some((v) => v.commercial === c.commercial && (v.date === c.jour || v.date === ouvreSuivant(c.jour))),
    );
    for (const cle of [`commercial:${c.commercial}`, blocActivite.get(c.commercial)!]) {
      const s = agregat.get(cle) ?? [0, 0, 0, 0];
      s[0]++;
      if (converti) s[1]++;
      if (clients.length === 0) s[2]++;
      if (clients.length > 1) s[3]++;
      agregat.set(cle, s);
    }
  }
  const { rows } = await base.query<{ disponible: boolean; motif: string | null; bloc: string; ligne: string; commercial_record_id: string | null; nb_contacts: number; nb_convertis: number; nb_sans_client: number; nb_numero_partage: number; taux_pct: string | null; jours_murs: number }>(
    `select disponible, motif, bloc, ligne, commercial_record_id, nb_contacts, nb_convertis, nb_sans_client, nb_numero_partage, taux_pct::text, jours_murs
       from conversion_appels($1, $2::date, $3::timestamptz)`,
    [p.sql[0], p.sql[1], maintenant.toISOString()],
  );
  if (rows[0]?.disponible !== true) {
    ligne(`${p.nom} disponible`, 'true', `${rows[0]?.disponible} (${rows[0]?.motif})`);
    continue;
  }
  console.log(`jours mûrs : ${rows[0].jours_murs}`);
  const vus = new Set<string>();
  for (const r of rows) {
    const cle = r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;
    vus.add(cle);
    const s = agregat.get(cle) ?? [0, 0, 0, 0];
    ligne(
      `${p.nom} | ${cle}`,
      `${s[0]} contacts ; ${s[1]} convertis ; ${s[2]} sans client ; ${s[3]} partagés ; ${tauxPct(s[1], s[0])} %`,
      `${r.nb_contacts} contacts ; ${r.nb_convertis} convertis ; ${r.nb_sans_client} sans client ; ${r.nb_numero_partage} partagés ; ${r.taux_pct ?? 'null'} %`,
    );
  }
  for (const cle of agregat.keys()) if (!vus.has(cle)) ligne(`${p.nom} | ${cle} absent du dashboard`, 'présent', 'absent');
}

// ---------- 10 conversions vérifiées une par une dans Airtable ----------
console.log('\n=== 10 conversions vérifiées dans Airtable (lecture par identifiant) ===');
const { rows: echantillon } = await base.query<{ jour: string; commercial_record_id: string; numero_hache: string; tx: string; date_ca: string; client: string }>(
  `with c as (select * from contacts_joints('2026-11-01', '2026-12-13')),
        v as (select va.record_id, va.commercial_record_id, va.date_ca, ct.client_record_id
                from ventes_attribuees($1::date, $2::date, $3::date) va
                join client_de_transaction($1::date, $2::date, $3::date) ct on ct.record_id = va.record_id
               where va.vente)
   select distinct on (md5(v.record_id || c.jour::text)) c.jour::text, c.commercial_record_id, c.numero_hache, v.record_id as tx, v.date_ca::text, v.client_record_id as client
     from c
     join airtable_clients cl on cl.telephone_hache = c.numero_hache
     join v on v.client_record_id = cl.record_id and v.commercial_record_id = c.commercial_record_id
    where v.date_ca in (c.jour, jour_ouvre_suivant(c.jour))
    order by md5(v.record_id || c.jour::text)
    limit 10`,
  [VENTES_DEBUT, VENTES_FIN, aujourdhui],
);
const nomDe = new Map(commerciaux.map((c) => [c.id, c.nom]));
let verifiees = 0;
for (const [n, e] of echantillon.entries()) {
  const [tx] = await lireBrut(T.id, [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.type.id, T.champs.dealCloser.id, T.champs.inscriptions.id], `RECORD_ID() = '${e.tx}'`);
  const liens = tx?.fields[T.champs.inscriptions.id];
  const ins = Array.isArray(liens) && liens.length === 1 ? (liens[0] as string) : null;
  const [inscription] = ins ? await lireBrut(I.id, [I.champs.rpps.id], `RECORD_ID() = '${ins}'`) : [];
  const lienClient = inscription?.fields[I.champs.rpps.id];
  const [client] = await lireBrut(CL.id, [CL.champs.numeroTelephone.id], `RECORD_ID() = '${e.client}'`);
  const appel = [...gardes.values()].find(
    (a) => a.commercial === e.commercial_record_id && a.hache === e.numero_hache && jourParis(a.debut) === e.jour && Math.round(a.duree * 1000) / 1000 > seuil,
  );
  const controles = {
    type: tx?.fields[T.champs.type.id] === TY.inscription.nom,
    montant: centimes(tx?.fields[T.champs.montantFinal.id]) > 0,
    date: tx?.fields[T.champs.dateCa.id] === e.jour || tx?.fields[T.champs.dateCa.id] === ouvreSuivant(e.jour),
    dealCloser: normaliserNom(tx?.fields[T.champs.dealCloser.id]) === nomDe.get(e.commercial_record_id),
    client: Array.isArray(lienClient) && lienClient.length === 1 && lienClient[0] === e.client,
    numero: hacher(client?.fields[CL.champs.numeroTelephone.id]) === e.numero_hache,
    appel: appel !== undefined,
  };
  const ok = Object.values(controles).every(Boolean);
  if (ok) verifiees++;
  else ecarts++;
  const ecart = Math.round((Date.parse(`${e.date_ca}T00:00:00Z`) - Date.parse(`${e.jour}T00:00:00Z`)) / 86_400_000);
  console.log(
    `${n + 1}. appel ${e.jour} (${appel?.source ?? '?'} ${appel?.id ?? '?'}) → vente ${e.tx} du ${e.date_ca} (J+${ecart}) ; ` +
      `${Object.entries(controles).map(([k, v]) => `${k} ${v ? 'ok' : 'KO'}`).join(', ')}`,
  );
}
ligne('conversions vérifiées dans Airtable', String(echantillon.length), String(verifiees));

console.log(`\nécarts : ${ecarts}`);
if (ecarts > 0) process.exitCode = 1;
await base.close();
