/*
 * Recette du lot 9.3.1a (Vue détaillée, côté base), sans rien écrire ailleurs que dans une base
 * locale jetable.
 *
 *   npm run recette:lot9-3-1a
 *   npm run recette:lot9-3-1a -- --jour 2026-12-22 --mois 2026-11-01
 *   npm run recette:lot9-3-1a -- --fiches --mois 2026-12-01 --appels-depuis 2026-10-28
 *     (fiches seulement, sur moins d'appels : plus léger en mémoire)
 *
 * 1. Base PGlite migrée comme la production, VRAIES collectes en lecture seule : Airtable,
 *    Flunter et Aircall (GET /v1/calls seulement), appels depuis --appels-depuis.
 * 2. Les mêmes sources relues BRUTES ; règles du cadrage (C16, C22, C23, C26, C43 à C55) réécrites ici.
 * 3. Un mois réel et les 90 jours finissant --jour : chaque chiffre et chaque repère, par personne ;
 *    devis par ancienneté, parts, liste des clients à réinscrire, constat face aux 90 jours d'avant.
 * 4. Fiches des commerciaux (C52, C55), équipe et freelances : les cinq étapes et leur période
 *    précédente, puis les devis à relancer et les clients à réinscrire, page par page, comme à l'écran.
 * L'historique Aircall repris de HubSpot n'est pas dans la base locale : « jamais appelés » y est
 * donc plus élevé qu'en production, des deux côtés de la comparaison.
 * N'affiche que des comptes, des montants et « commercial n°1 » : jamais un nom, un email ni un numéro.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { normaliserE164 } from '../src/lib/appels/hachage.ts';
import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { lireAppelsAircall } from '../src/lib/collecte/appels/aircall.ts';
import { executerCollecteAircall, executerCollecteFlunter } from '../src/lib/collecte/appels/collecte-appels.ts';
import { lireAppelsFlunter } from '../src/lib/collecte/appels/flunter.ts';
import { phraseVueDetaillee } from '../src/lib/constats/phrases-vue-detaillee.ts';
import { TAILLE_PAGE } from '../src/lib/kpi/pagination.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotAppelsPglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette lot 9.3.1a : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}
const option = (nom: string, defaut: string) => {
  const i = process.argv.indexOf(nom);
  return i > 0 ? process.argv[i + 1]! : defaut;
};
const JOUR = option('--jour', '2026-12-22');
const APPELS_DEPUIS = option('--appels-depuis', '2026-06-20');
const MOIS = option('--mois', '2026-11-01');
const FICHES = process.argv.includes('--fiches');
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

// ---------- 1 : collectes ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const depotCollectes = creerDepotCollectesPglite(base, horloge);
const depotAppels = creerDepotAppelsPglite(base, horloge);
// L’annuaire d’abord : un appel sans commercial connu est ignoré (C25).
const finCollecteAirtable = Date.now();
const collecte = await executerCollecteAirtable({ depotCollectes, creerDepot: () => creerDepotAirtablePglite(base, horloge), lireJeton: () => jeton, hacherNumero: hacheurClientsDepuisEnv(process.env) });
console.log(`collecte airtable : ${collecte.lignes} lignes`);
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
    let reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    // 429 : Airtable demande 30 secondes d'attente (5 requêtes par seconde et par base).
    for (let essai = 1; reponse.status === 429 && essai <= 5; essai++) {
      await new Promise((r) => setTimeout(r, 31_000));
      reponse = await fetch(url, { headers: { authorization: `Bearer ${jeton}` } });
    }
    if (!reponse.ok) throw new Error(`recette lot 9.3.1a, lecture brute : réponse ${reponse.status}`);
    const page = (await reponse.json()) as { records: Brut[]; offset?: string };
    tout.push(...page.records);
    offset = page.offset;
    await new Promise((r) => setTimeout(r, 220));
  } while (offset);
  return tout;
}
const { commerciaux: C, transactions: T, devis: D, clients: CL, inscriptions: I } = AIRTABLE.tables;
const nomPropre = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '');
const P = C.champs.perimetre.options;
const actifs = (await lireBrut(C.id, [C.champs.hubspotName.id, C.champs.email.id, C.champs.statut.id, C.champs.perimetre.id]))
  .filter((r) => r.fields[C.champs.statut.id] === C.champs.statut.options.actif.nom)
  .map((r) => ({ id: r.id, nom: nomPropre(r.fields[C.champs.hubspotName.id]), email: nomPropre(r.fields[C.champs.email.id]), perimetre: r.fields[C.champs.perimetre.id] }));
const equipe = actifs.filter((p) => p.perimetre === P.equipe.nom || p.perimetre === P.equipeCaSeulement.nom);
const freelances = actifs.filter((p) => p.perimetre === P.freelance.nom);
const caSeulement = new Set(equipe.filter((p) => p.perimetre === P.equipeCaSeulement.nom).map((p) => p.id));
const parNom = new Map([...equipe, ...freelances].map((p) => [p.nom, p.id]));
const parEmail = new Map(actifs.map((p) => [p.email, p.id]));
const numero = new Map([...equipe].sort((a, b) => (a.id < b.id ? -1 : 1)).map((p, i) => [p.id, `commercial n°${i + 1}`]));
const lien = (v: unknown): string | null => (Array.isArray(v) && v.length === 1 && typeof v[0] === 'string' ? v[0] : null);
const cents = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : 0);

const inscriptions = new Map(
  (await lireBrut(I.id, [I.champs.dateEmail.id, I.champs.frais.id, I.champs.rpps.id, I.champs.desinscriptions.id])).map((r) => {
    const annulees = r.fields[I.champs.desinscriptions.id];
    return [r.id, { jour: r.fields[I.champs.dateEmail.id] as string | undefined, frais: cents(r.fields[I.champs.frais.id]), client: lien(r.fields[I.champs.rpps.id]), annulee: Array.isArray(annulees) && annulees.length > 0 }];
  }),
);
const types = T.champs.type.options;
const transactions = (await lireBrut(T.id, [T.champs.dateCa.id, T.champs.montantFinal.id, T.champs.type.id, T.champs.dealCloser.id, T.champs.format.id, T.champs.specialite.id, T.champs.inscriptions.id]))
  .filter((r) => typeof r.fields[T.champs.dateCa.id] === 'string')
  .map((r) => {
    const centimes = cents(r.fields[T.champs.montantFinal.id]);
    const type = r.fields[T.champs.type.id];
    const specialite = r.fields[T.champs.specialite.id];
    const inscription = lien(r.fields[T.champs.inscriptions.id]);
    return {
      jour: r.fields[T.champs.dateCa.id] as string, centimes, type, qui: parNom.get(nomPropre(r.fields[T.champs.dealCloser.id])), creeLe: Date.parse(r.createdTime),
      format: (r.fields[T.champs.format.id] as string | undefined) ?? null, specialite: typeof specialite === 'string' && specialite.trim() !== '' ? specialite.trim() : null,
      client: inscription ? (inscriptions.get(inscription)?.client ?? null) : null,
      vente: centimes > 0 && (type === types.inscription.nom || type === types.devis.nom),
    };
  });
const devis = (await lireBrut(D.id, [D.champs.statut.id, D.champs.createdAt.id, D.champs.dateSignature.id, D.champs.montantFinal.id, D.champs.commercial.id])).map((r) => {
  const qui = r.fields[D.champs.commercial.id];
  const cree = Date.parse(r.fields[D.champs.createdAt.id] as string);
  return { id: r.id, statut: r.fields[D.champs.statut.id], cree, jour: paris(new Date(cree)).jour, signe: (r.fields[D.champs.dateSignature.id] as string | undefined) ?? null, centimes: cents(r.fields[D.champs.montantFinal.id]), qui: Array.isArray(qui) ? (qui[0] as string) : null };
});
const clients = (await lireBrut(CL.id, [CL.champs.proprietaireContact.id, CL.champs.dernierAppelAircall.id, CL.champs.specialite.id, CL.champs.numeroTelephone.id])).map((r) => {
  const s = r.fields[CL.champs.specialite.id];
  const valeurs = new Set((Array.isArray(s) ? s : []).map((v) => (typeof v === 'string' ? v.trim() : '')).filter((v) => v !== ''));
  const appel = r.fields[CL.champs.dernierAppelAircall.id];
  return { id: r.id, qui: parNom.get(nomPropre(r.fields[CL.champs.proprietaireContact.id])) ?? null, numero: normaliserE164(r.fields[CL.champs.numeroTelephone.id]), appel: typeof appel === 'string' ? Date.parse(appel) : null, specialite: valeurs.size === 1 ? [...valeurs][0]! : null, plusieurs: valeurs.size > 1 };
});
const creesDepuis = [...transactions.filter((t) => t.creeLe > finCollecteAirtable), ...devis.filter((d) => d.cree > finCollecteAirtable)].length;
if (creesDepuis > 0) console.log(`ventes ou devis créés après la collecte (absents de la base locale) : ${creesDepuis}`);

// Les appels ensuite : leur lecture est longue, et Airtable vient d'être relu juste après sa collecte.
const repriseJours = Math.ceil((Date.now() - Date.parse(`${APPELS_DEPUIS}T00:00:00Z`)) / 86_400_000) + 1;
// Début lu par chaque collecte : la relecture brute part du même instant, sinon un appel du premier jour n'est que d'un côté.
const debutLu = {} as Record<'flunter' | 'aircall', Date>;
for (const [nom, executer] of [['flunter', executerCollecteFlunter], ['aircall', executerCollecteAircall]] as const) {
  debutLu[nom] = new Date(Date.now() - repriseJours * 86_400_000);
  const r = await executer({ depotCollectes, creerDepot: () => depotAppels, env: process.env, repriseJours });
  if (r.statut !== 'succes') throw new Error(`collecte ${nom} : ${r.message}`);
  console.log(`collecte ${nom} : ${r.lignes} appels`);
}
const maintenant = new Date();
const AUJ = paris(maintenant).jour;

type Appel = { qui: string; numero: string | null; debut: number; jour: string; parle: number };
const appels: Appel[] = [];
for (const a of await lireAppelsAircall({ id: aircallId, jeton: aircallJeton, de: debutLu.aircall, a: maintenant })) {
  const qui = parEmail.get(nomPropre(a.user?.email));
  if (qui) appels.push({ qui, numero: normaliserE164(a.raw_digits), debut: a.started_at * 1000, jour: paris(new Date(a.started_at * 1000)).jour, parle: a.answered_at !== null && a.ended_at !== null ? a.ended_at - a.answered_at : 0 });
}
const nbAircall = appels.length;
for (const f of await lireAppelsFlunter({ cle: cleFlunter, du: plusJours(paris(debutLu.flunter).jour, -1), au: AUJ })) {
  const qui = parEmail.get(nomPropre(f.user.email));
  if (qui) appels.push({ qui, numero: normaliserE164(f.to), debut: Date.parse(f.createdAt), jour: paris(new Date(f.createdAt)).jour, parle: f.callDuration });
}
console.log(`relus bruts : ${transactions.length} transactions, ${devis.length} devis, ${clients.length} clients, ${inscriptions.size} inscriptions, ${nbAircall} appels Aircall, ${appels.length - nbAircall} appels Flunter`);

// ---------- outils ----------
const euros = (c: number) => (c / 100).toFixed(2);
const un = async <L extends Record<string, unknown>>(sql: string, args: unknown[] = []) => (await base.query<L>(sql, args)).rows;
const R = Object.fromEntries((await un<{ cle: string; valeur: string }>('select cle, valeur::text from reglages')).map((r) => [r.cle, Number(r.valeur)]));
const pct = (n: number, d: number) => (d > 0 ? Math.floor((n * 1000) / d + 0.5) / 10 : null);
const un1 = (x: number | null) => (x === null ? null : x.toFixed(1));
const JOUR_MS = 86_400_000;
const ouvreSuivant = (jour: string) => { let j = plusJours(jour, 1); while (!ouvre(j)) j = plusJours(j, 1); return j; };
const finDeMois = (debut: string) => new Date(Date.UTC(Number(debut.slice(0, 4)), Number(debut.slice(5, 7)), 0)).toISOString().slice(0, 10);
const cibles = [...equipe.map((p) => ({ nom: numero.get(p.id)!, id: p.id as string | null, ids: new Set([p.id]) })).sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true })), { nom: 'équipe', id: null as string | null, ids: new Set(equipe.map((p) => p.id)) }];

// ---------- règles réécrites ----------
// C3 : même personne, même numéro, même minute de Paris : Aircall (lu en premier) gardé, puis le plus tôt.
const vus = new Set<string>();
const uniques = appels.map((a, i) => ({ ...a, i })).sort((a, b) => Number(a.i >= nbAircall) - Number(b.i >= nbAircall) || a.debut - b.debut).filter((a) => {
  if (a.numero === null) return true;
  const cle = `${a.qui}|${a.numero}|${a.jour} ${paris(new Date(a.debut)).heure}`;
  if (vus.has(cle)) return false;
  vus.add(cle);
  return true;
});
const clientsParNumero = new Map<string, string[]>();
for (const c of clients) if (c.numero) clientsParNumero.set(c.numero, [...(clientsParNumero.get(c.numero) ?? []), c.id]);
const ventesClient = new Set(transactions.filter((t) => t.vente && t.client && t.qui).map((t) => `${t.client}|${t.qui}|${t.jour}`));
const dernierVers = new Map<string, number>();
for (const a of appels) if (a.numero && a.debut <= maintenant.getTime()) dernierVers.set(a.numero, Math.max(dernierVers.get(a.numero) ?? 0, a.debut));
type Mesure = { valeur: number | null; base: number; nb: number | null; montant: string | null; detail: number | null };

function conversion(ids: Set<string>, du: string, au: string): Mesure {
  const contacts = new Set(uniques.filter((a) => a.numero && ids.has(a.qui) && !caSeulement.has(a.qui) && a.parle > R.seuil_decroche_secondes! && a.jour >= du && a.jour <= au && ouvreSuivant(a.jour) < AUJ).map((a) => `${a.qui}|${a.jour}|${a.numero}`));
  let n = 0;
  for (const c of contacts) {
    const [qui, jour, num] = c.split('|') as [string, string, string];
    if ((clientsParNumero.get(num) ?? []).some((cl) => ventesClient.has(`${cl}|${qui}|${jour}`) || ventesClient.has(`${cl}|${qui}|${ouvreSuivant(jour)}`))) n++;
  }
  return { valeur: pct(n, contacts.size), base: contacts.size, nb: n, montant: null, detail: null };
}
function signature(ids: Set<string>, du: string, au: string): [Mesure, Mesure] {
  const crees = devis.filter((d) => d.statut !== undefined && d.qui && ids.has(d.qui) && d.jour >= du && d.jour <= au);
  const signes = crees.filter((d) => d.statut === D.champs.statut.options.signe.nom);
  const delais = signes.filter((d) => d.signe).map((d) => (Date.parse(d.signe!) - Date.parse(d.jour)) / JOUR_MS);
  const moyenne = delais.length ? Math.floor((delais.reduce((s, x) => s + x, 0) * 10) / delais.length + 0.5) / 10 : null;
  return [{ valeur: pct(signes.length, crees.length), base: crees.length, nb: signes.length, montant: null, detail: null }, { valeur: moyenne, base: delais.length, nb: delais.length, montant: null, detail: null }];
}
const AGE = (d: { cree: number }) => maintenant.getTime() - d.cree;
const enAttente = devis.filter((d) => d.statut === D.champs.statut.options.envoye.nom && d.cree <= finCollecteAirtable + 60_000);
function attente(ids: Set<string>): Mesure {
  const l = enAttente.filter((d) => d.qui && ids.has(d.qui) && AGE(d) <= R.seuil_devis_archive_jours! * JOUR_MS);
  const r = l.filter((d) => AGE(d) > R.seuil_devis_jours! * JOUR_MS).length;
  return { valeur: pct(r, l.length), base: l.length, nb: l.length, montant: euros(l.reduce((s, d) => s + d.centimes, 0)), detail: r };
}
const N = Number(AUJ.slice(0, 4));
const totalN1 = new Map<string, number>();
const reinscrits = new Set<string>();
for (const i of inscriptions.values()) {
  if (!i.client || !i.jour) continue;
  if (i.jour.startsWith(`${N - 1}-`)) totalN1.set(i.client, (totalN1.get(i.client) ?? 0) + i.frais);
  if (i.jour.startsWith(`${N}-`) && !i.annulee) reinscrits.add(i.client);
}
const reference = clients.filter((c) => (totalN1.get(c.id) ?? 0) > 0).map((c) => {
  const dernier = Math.max(c.appel ?? 0, (c.numero ? dernierVers.get(c.numero) : 0) ?? 0) || null;
  return { ...c, montant: totalN1.get(c.id)!, reinscrit: reinscrits.has(c.id), dernier, age: dernier === null ? null : (Date.parse(AUJ) - Date.parse(paris(new Date(dernier)).jour)) / JOUR_MS };
});
function reinscrire(ids: Set<string>): Mesure {
  const l = reference.filter((c) => c.qui && ids.has(c.qui));
  const a = l.filter((c) => !c.reinscrit);
  return { valeur: pct(a.length, l.length), base: l.length, nb: a.length, montant: euros(a.reduce((s, c) => s + c.montant, 0)), detail: null };
}
function nonAppeles(ids: Set<string>): Mesure {
  const l = reference.filter((c) => c.qui && ids.has(c.qui) && (c.dernier !== null || c.numero));
  const jamais = l.filter((c) => c.dernier === null).length;
  const non = l.filter((c) => c.age !== null && c.age > R.seuil_clients_non_appeles_jours!).length;
  return { valeur: pct(non + jamais, l.length), base: l.length, nb: non + jamais, montant: null, detail: jamais };
}
function desinscriptions(ids: Set<string>, du: string, au: string): [Mesure, Mesure] {
  const l = transactions.filter((t) => t.qui && ids.has(t.qui) && t.jour >= du && t.jour <= au);
  const ins = l.filter((t) => t.type === types.inscription.nom);
  const des = l.filter((t) => t.type === types.desinscription.nom);
  const m = -des.reduce((s, t) => s + t.centimes, 0);
  return [{ valeur: pct(m, ins.reduce((s, t) => s + t.centimes, 0)), base: ins.length, nb: null, montant: euros(m), detail: des.length }, { valeur: pct(des.length, ins.length), base: ins.length, nb: des.length, montant: null, detail: des.length }];
}
function joursSansVente(id: string): number {
  const avec = new Set(transactions.filter((t) => t.vente && t.qui === id).map((t) => t.jour));
  let n = 0;
  for (let j = plusJours(AUJ, -1); j >= plusJours(AUJ, -400); j = plusJours(j, -1)) if (ouvre(j)) { if (avec.has(j)) break; n++; }
  return n;
}
const variable = (id: string, jour: string) => Math.floor((transactions.filter((t) => t.qui === id && t.jour.startsWith(jour.slice(0, 7)) && t.jour <= AUJ).reduce((s, t) => s + t.centimes, 0) * R.taux_variable_pct!) / 100 + 0.5 + 1e-9);

const SENS: Record<string, 'haut' | 'bas'> = { conversion: 'haut', signature: 'haut', delai_signature: 'bas', devis_en_attente: 'bas', clients_a_reinscrire: 'bas', clients_non_appeles: 'bas', desinscriptions_montant: 'bas', desinscriptions_nombre: 'bas' };
const DEVIS = new Set(['signature', 'delai_signature', 'devis_en_attente']);
function repere(indicateur: string, m: Mesure, e: Mesure, provisoire: boolean): string | null {
  if (m.valeur === null || !e.valeur || m.base < (DEVIS.has(indicateur) ? R.min_devis_ecart_net! : R.min_contacts_ecart_net!) || (provisoire && indicateur.startsWith('desinscriptions'))) return null;
  const ecart = ((m.valeur - e.valeur) / e.valeur) * 100;
  if (Math.abs(ecart) < R.seuil_ecart_net_pct! - 1e-9) return null;
  return ecart > 0 === (SENS[indicateur] === 'haut') ? 'meilleur' : 'moins_bon';
}

// ---------- 3 : où ça décroche, sur un mois et sur 90 jours ----------
type L = { commercial_record_id: string | null; bloc: string; indicateur: string; valeur: string | null; base: number | null; nb: number | null; montant: string | null; nb_detail: number | null; repere: string | null; motif: string | null };
for (const [periode, jour, du, au] of FICHES ? [] : ([['mois', finDeMois(MOIS), MOIS, finDeMois(MOIS)], ['90_jours', JOUR, plusJours(JOUR, -89), JOUR]] as const)) {
  console.log(`\n=== où ça décroche, ${periode} du ${du} au ${au} (source brute | base | écart) ===`);
  const t0 = Date.now();
  const lignes = await un<L>(`select commercial_record_id, bloc, indicateur, valeur::text, base, nb, montant::text, nb_detail, repere, motif from ou_ca_decroche($1, $2::date, $3::timestamptz)`, [periode, jour, maintenant.toISOString()]);
  console.log(`(calcul local : ${Date.now() - t0} ms)`);
  const provisoire = (Date.parse(AUJ) - Date.parse(au)) / JOUR_MS < R.delai_maturite_desinscriptions_jours!;
  const mesurer = (ids: Set<string>): Record<string, Mesure> => {
    const [s, d] = signature(ids, du, au);
    const [m, n] = desinscriptions(ids, du, au);
    return { conversion: conversion(ids, du, au), signature: s, delai_signature: d, devis_en_attente: attente(ids), clients_a_reinscrire: reinscrire(ids), clients_non_appeles: nonAppeles(ids), desinscriptions_montant: m, desinscriptions_nombre: n };
  };
  const deLEquipe = mesurer(cibles.at(-1)!.ids);
  for (const c of cibles) {
    const m = mesurer(c.ids);
    for (const i of Object.keys(SENS)) {
      const l = lignes.find((x) => x.commercial_record_id === c.id && x.bloc === 'equipe' && x.indicateur === i)!;
      if (i === 'conversion' && c.id && caSeulement.has(c.id)) { ligne(`${c.nom} : ${i}`, 'sans_objet', l.motif); continue; }
      const x = m[i]!;
      const dire = (v: string | null, b: number | null, nb: number | null, mt: string | null, dt: number | null, r: string | null) => `${v ?? '-'} sur ${b ?? 0} ; ${nb ?? '-'} ; ${mt ?? '-'} ; ${dt ?? '-'} ; ${r ?? 'sans repère'}`;
      ligne(`${c.nom} : ${i}`, dire(un1(x.valeur), x.base, x.nb, x.montant, x.detail, c.id ? repere(i, x, deLEquipe[i]!, provisoire) : null), dire(l.valeur, l.base, l.nb, l.montant, l.nb_detail, l.repere));
    }
    if (c.id) {
      ligne(`${c.nom} : jours sans vente`, joursSansVente(c.id), lignes.find((x) => x.commercial_record_id === c.id && x.indicateur === 'jours_sans_vente')!.nb);
      ligne(`${c.nom} : variable estimé`, euros(variable(c.id, jour)), lignes.find((x) => x.commercial_record_id === c.id && x.indicateur === 'variable_estime')!.montant);
    }
  }
  const compte = (r: string) => lignes.filter((x) => x.repere === r).length;
  console.log(`repères : ${compte('moins_bon')} « moins bon », ${compte('meilleur')} « meilleur » ; ${lignes.filter((x) => x.motif === 'trop_peu').length} cas trop peu nombreux pour comparer`);

  for (const dimension of ['specialite', 'format'] as const) {
    const parts = await un<{ type: string; valeur: string | null; ca: string; n: number; part: string | null }>(`select type, valeur, ca::text, nb_transactions as n, part_pct::text as part from parts_par_dimension($1, $2, $3::date, $4::date) where bloc = 'equipe' and ligne = 'total' order by rang`, [dimension, periode, jour, AUJ]);
    const groupes = new Map<string | null, { c: number; n: number }>();
    for (const t of transactions) if (t.qui && cibles.at(-1)!.ids.has(t.qui) && t.jour >= du && t.jour <= au) {
      const g = groupes.get(t[dimension]) ?? { c: 0, n: 0 };
      groupes.set(t[dimension], { c: g.c + t.centimes, n: g.n + 1 });
    }
    const total = [...groupes.values()].reduce((s, g) => s + g.c, 0);
    const tri = [...groupes].filter(([v]) => v !== null).sort((a, b) => b[1].c - a[1].c);
    const attendues = [...tri.slice(0, 5).map(([, g]) => g), ...(tri.length > 5 ? [tri.slice(5).reduce((s, [, g]) => ({ c: s.c + g.c, n: s.n + g.n }), { c: 0, n: 0 })] : []), ...(groupes.has(null) ? [groupes.get(null)!] : [])];
    ligne(`parts par ${dimension} : ${tri.length} valeurs, ${attendues.length} lignes`, attendues.map((g) => `${euros(g.c)} (${g.n}) ${un1(pct(g.c, total))}`).join(' / '), parts.map((p) => `${p.ca} (${p.n}) ${p.part}`).join(' / '));
    ligne(`parts par ${dimension} : somme face au CA de l’équipe`, euros(total), euros(parts.reduce((s, p) => s + Math.round(Number(p.ca) * 100), 0)));
  }
}

console.log('\n=== devis en attente par ancienneté, équipe ===');
const bornes = [['jusqu_a_7', -1, 7], ['de_8_a_30', 7, 30], ['de_31_a_90', 30, 90], ['archives', 90, 1e6]] as const;
const tranches = await un<{ tranche: string; n: number; m: string }>(`select tranche, nb_devis as n, montant::text as m from devis_par_anciennete($1::timestamptz) where bloc = 'equipe' and ligne = 'total'`, [maintenant.toISOString()]);
for (const [nom, de2, a] of bornes) {
  const l = enAttente.filter((d) => d.qui && cibles.at(-1)!.ids.has(d.qui) && AGE(d) > de2 * JOUR_MS && AGE(d) <= a * JOUR_MS);
  const t = tranches.find((x) => x.tranche === nom)!;
  ligne(nom, `${l.length} ; ${euros(l.reduce((s, d) => s + d.centimes, 0))}`, `${t.n} ; ${t.m}`);
}

console.log('\n=== clients à réinscrire : liste entière, page par page ===');
type Page = { rang: number; nb_total: number; id: string; specialite: string | null; montant: string; age: number | null; etat: string };
const liste: Page[] = [];
const t1 = Date.now();
do liste.push(...(await un<Page>(`select rang, nb_total, client_record_id as id, specialite, montant_reference::text as montant, jours_depuis_appel as age, etat_appel as etat from clients_a_reinscrire_page($1::timestamptz, null, 200, $2)`, [maintenant.toISOString(), liste.length])));
while (liste.length < liste[0]!.nb_total);
console.log(`(${Math.ceil(liste.length / 200)} pages de 200, ${Date.now() - t1} ms)`);
const attendus = reference.filter((c) => !c.reinscrit).sort((a, b) => b.montant - a.montant || (a.id < b.id ? -1 : 1));
ligne('clients dans la liste', attendus.length, liste.length);
ligne('lignes en écart (ordre, montant, spécialité, dernier appel)', 0, attendus.filter((c, i) => {
  const l = liste[i];
  return !l || l.id !== c.id || l.montant !== euros(c.montant) || l.specialite !== c.specialite || l.age !== c.age || l.etat !== (c.dernier !== null ? 'appele' : c.numero ? 'jamais' : 'sans_numero');
}).length);
console.log(`spécialité connue : ${attendus.filter((c) => c.specialite).length} sur ${attendus.length} ; plusieurs spécialités (non devinée) : ${attendus.filter((c) => c.plusieurs).length}`);

// ---------- 4 : fiches des commerciaux ----------
const personnes = [...cibles.filter((c) => c.id !== null).map((c) => ({ nom: c.nom, id: c.id! })), ...[...freelances].sort((a, b) => (a.id < b.id ? -1 : 1)).map((p, i) => ({ nom: `freelance n°${i + 1}`, id: p.id }))];
const suivis = new Set(freelances.map((p) => p.id));
// Une période qui commence avant le premier jour complet des appels n'a pas de chiffre d'appels.
const premierJour = (l: Appel[]) => paris(new Date(l.reduce((m, a) => Math.min(m, a.debut), Infinity))).jour;
const COUVERTURE = plusJours([premierJour(appels.slice(0, nbAircall)), premierJour(appels.slice(nbAircall))].sort()[1]!, 1);
console.log(`\nappels complets depuis le ${COUVERTURE} (base : ${(await un<{ j: string }>('select debut_appels_complets()::text as j'))[0]!.j})`);
const joursOuvres = (du: string, au: string) => { const l: string[] = []; for (let j = du; j <= au && j < AUJ; j = plusJours(j, 1)) if (ouvre(j)) l.push(j); return l; };
const arrondi1 = (x: number) => (Math.floor(x * 10 + 0.5 + 1e-9) / 10).toFixed(1);
// Une mesure : valeur, dénominateur. Absences et journées spéciales : aucune dans la base locale.
function etapesBrutes(id: string, du: string, au: string): Record<string, string | null> {
  const ids = new Set([id]);
  const jours = new Set(joursOuvres(du, au));
  const siens = uniques.filter((a) => a.qui === id && a.jour >= du && a.jour <= au);
  // C13 : CA net (désinscriptions déduites) ÷ nombre de ventes.
  const siennes = transactions.filter((t) => t.qui === id && t.jour >= du && t.jour <= au);
  const nbVentes = siennes.filter((t) => t.vente).length;
  const suivi = !caSeulement.has(id) && du >= COUVERTURE;
  return {
    appels_par_jour: suivi && jours.size ? arrondi1(siens.filter((a) => jours.has(a.jour)).length / jours.size) : null,
    taux_decroche: suivi ? un1(pct(siens.filter((a) => a.parle > R.seuil_decroche_secondes!).length, siens.length)) : null,
    conversion: suivi ? un1(conversion(ids, du, au).valeur) : null,
    signature: un1(signature(ids, du, au)[0].valeur),
    panier_moyen: nbVentes ? euros(Math.floor(siennes.reduce((s, t) => s + t.centimes, 0) / nbVentes + 0.5)) : null,
  };
}
const DECIMALES: Record<string, number> = { panier_moyen: 2 };
for (const [periode, jour, du, au, duAvant, auAvant] of [['mois', finDeMois(MOIS), MOIS, finDeMois(MOIS), `${plusJours(MOIS, -1).slice(0, 7)}-01`, plusJours(MOIS, -1)], ['90_jours', JOUR, plusJours(JOUR, -89), JOUR, plusJours(JOUR, -179), plusJours(JOUR, -90)]] as const) {
  console.log(`\n=== fiches, ${periode} du ${du} au ${au}, face à la période du ${duAvant} au ${auAvant} (maintenant / avant / équipe) ===`);
  const appelsEquipe = equipe.filter((p) => !caSeulement.has(p.id)).map((p) => p.id);
  const jours = new Set(joursOuvres(du, au));
  const moyenne = jours.size && du >= COUVERTURE ? arrondi1(appelsEquipe.reduce((s, id) => s + uniques.filter((a) => a.qui === id && jours.has(a.jour)).length / jours.size, 0) / appelsEquipe.length) : null;
  for (const p of personnes) {
    const t2 = Date.now();
    const lignes = await un<{ etape: string; valeur: string | null; avant: string | null; equipe: string | null }>('select etape, valeur::text, avant::text, equipe::text from fiche_etapes($1, $2, $3::date, $4::timestamptz) where ordre <= 5 order by ordre', [p.id, periode, jour, maintenant.toISOString()]);
    const [ici, avant] = [etapesBrutes(p.id, du, au), etapesBrutes(p.id, duAvant, auAvant)];
    const dire = (e: string, v: string | null | undefined) => (v === null || v === undefined ? '-' : Number(v).toFixed(DECIMALES[e] ?? 1));
    const etapes = ['appels_par_jour', 'taux_decroche', 'conversion', 'signature', 'panier_moyen'];
    ligne(`${p.nom} : cinq étapes (${Date.now() - t2} ms)`, etapes.map((e) => `${dire(e, ici[e])} / ${dire(e, avant[e])}`).join(' ; '), lignes.map((l) => `${dire(l.etape, l.valeur)} / ${dire(l.etape, l.avant)}`).join(' ; '));
    if (p === personnes.find((x) => !caSeulement.has(x.id))) ligne('équipe : appels par jour', moyenne ?? '-', dire('appels_par_jour', lignes[0]!.equipe));
    if (suivis.has(p.id)) ligne(`${p.nom} : aucun repère d’équipe`, 0, lignes.filter((l) => l.equipe !== null).length);
    // Lot 9.7a : le détail, le suivi et les contacts, tels que la page les lit.
    const args = [p.id, periode, jour, maintenant.toISOString()];
    const [d] = await un<Record<string, string | number | boolean | null>>('select clients_non_appeles, devis_en_attente, devis_montant::text, delai_signature_jours::text, desinscriptions_montant_pct::text, desinscriptions_nombre_pct::text, ventes, ca_sans_client::text, part_sans_client_pct::text from fiche_detail($1, $2, $3::date, $4::timestamptz)', args);
    const [f] = await un<{ sans_vente: number; base: number; nb: number | null; motif: string | null }>(`select (suivi->>'jours_sans_vente')::int as sans_vente, (e->>'base')::int as base, (e->>'nb')::int as nb, e->>'motif' as motif from fiche_commercial($1, $2, $3::date, $4::timestamptz), jsonb_array_elements(etapes) e where e->>'etape' = 'conversion'`, args);
    const ids = new Set([p.id]);
    const [att, sig, [dm, dn]] = [attente(ids), signature(ids, du, au)[1], desinscriptions(ids, du, au)];
    // « trait » : même absence des deux côtés, jamais un zéro.
    const mots = (...v: (string | number | null | undefined)[]) => v.map((x) => x ?? '-').join(' ; ');
    ligne(`${p.nom} : détail (non appelés ; devis ; délai ; désinscriptions)`, mots(nonAppeles(ids).nb ?? 0, att.nb, att.montant, un1(sig.valeur), un1(dm.valeur), un1(dn.valeur)), mots(...(['clients_non_appeles', 'devis_en_attente', 'devis_montant', 'delai_signature_jours', 'desinscriptions_montant_pct', 'desinscriptions_nombre_pct'] as const).map((c) => d![c] as string | number | null)));
    if (!caSeulement.has(p.id)) {
      const c = conversion(ids, du, au);
      ligne(`${p.nom} : contacts joints et convertis`, du >= COUVERTURE ? mots(c.base ?? 0, c.nb ?? 0) : 'indisponible', f!.motif === 'indisponible' ? 'indisponible' : mots(f!.base, f!.nb ?? 0));
    }
    ligne(`${p.nom} : jours sans vente`, joursSansVente(p.id), f!.sans_vente);
    ligne(`${p.nom} : ventes de la période`, transactions.filter((t) => t.qui === p.id && t.jour >= du && t.jour <= au).length, d!.ventes as number);
    const [t] = await un<{ ca: string | null; part: string | null }>(`select max(ca)::text as ca, max(part_pct)::text as part from parts_type_client($2, $3::date, $4::date, null) where commercial_record_id = $1 and not client_rattache`, [p.id, periode, jour, AUJ]);
    ligne(`${p.nom} : ventes sans client connu (ancien calcul)`, mots(t!.ca, t!.part), mots(d!.ca_sans_client as string | null, d!.part_sans_client_pct as string | null));
  }
}

console.log('\n=== fiches : CA par semaine sur 12 mois ===');
for (const p of personnes) {
  const semaines = await un<{ lundi: string; ca: string | null }>('select lundi::text, ca::text from historique_hebdo($1::date, $2) order by lundi', [AUJ, p.id]);
  const lues = semaines.filter((s) => s.ca !== null);
  const fautes = lues.filter((s) => euros(transactions.filter((t) => t.qui === p.id && t.jour >= s.lundi && t.jour <= plusJours(s.lundi, 6)).reduce((x, t) => x + t.centimes, 0)) !== s.ca).length;
  ligne(`${p.nom} : ${lues.length} semaines connues sur ${semaines.length}, en écart`, 0, lues.length === 0 ? 'aucune semaine' : fautes);
}

const TAILLE = TAILLE_PAGE;
console.log(`\n=== fiches : devis à relancer et clients à réinscrire, page par page (${TAILLE} lignes) ===`);
async function toutesLesPages<L extends { rang: number; nb_total: number }>(sql: string, id: string): Promise<{ lignes: L[]; pages: number; fautes: number }> {
  const lignes: L[] = [];
  let [pages, fautes] = [0, 0];
  for (;;) {
    const page = await un<L>(sql, [maintenant.toISOString(), id, TAILLE, pages * TAILLE]);
    if (page.length === 0) break;
    // Page pleine sauf la dernière, rangs qui se suivent, même total partout.
    const attendu = Math.min(TAILLE, page[0]!.nb_total - pages * TAILLE);
    if (page.length !== attendu || page.some((l, i) => l.rang !== pages * TAILLE + i + 1 || l.nb_total !== page[0]!.nb_total)) fautes++;
    lignes.push(...page);
    pages++;
  }
  return { lignes, pages, fautes };
}
const relances = enAttente.filter((d) => AGE(d) > R.seuil_devis_jours! * JOUR_MS && AGE(d) <= R.seuil_devis_archive_jours! * JOUR_MS);
let [vusClients, vusDevis] = [0, 0];
for (const p of personnes) {
  const d = await toutesLesPages<{ rang: number; nb_total: number; id: string; montant: string; total: string }>('select rang, nb_total, devis_record_id as id, montant::text, montant_total::text as total from devis_a_relancer_page($2, $1::timestamptz, $3, $4)', p.id);
  const siens = relances.filter((x) => x.qui === p.id).sort((a, b) => a.cree - b.cree || (a.id < b.id ? -1 : 1));
  ligne(`${p.nom} : devis à relancer, ${d.pages} page(s)`, `${siens.length} ; ${euros(siens.reduce((s, x) => s + x.centimes, 0))} ; 0 en écart`, `${d.lignes.length} ; ${d.lignes[0]?.total ?? '0.00'} ; ${d.fautes + siens.filter((x, i) => d.lignes[i]?.id !== x.id || d.lignes[i]?.montant !== euros(x.centimes)).length} en écart`);
  const c = await toutesLesPages<Page>('select rang, nb_total, client_record_id as id, specialite, montant_reference::text as montant, jours_depuis_appel as age, etat_appel as etat from clients_a_reinscrire_page($1::timestamptz, $2, $3, $4)', p.id);
  const sesClients = attendus.filter((x) => x.qui === p.id);
  ligne(`${p.nom} : clients à réinscrire, ${c.pages} page(s)`, `${sesClients.length} ; ${euros(sesClients.reduce((s, x) => s + x.montant, 0))} ; 0 en écart`, `${c.lignes.length} ; ${euros(c.lignes.reduce((s, l) => s + Math.round(Number(l.montant) * 100), 0))} ; ${c.fautes + sesClients.filter((x, i) => { const l = c.lignes[i]; return !l || l.id !== x.id || l.montant !== euros(x.montant) || l.specialite !== x.specialite || l.age !== x.age; }).length} en écart`);
  vusDevis += d.lignes.length;
  vusClients += c.lignes.length;
}
console.log(`dans aucune fiche (sans commercial du dashboard) : ${attendus.length - vusClients} clients sur ${attendus.length}, ${relances.length - vusDevis} devis sur ${relances.length}`);

if (!FICHES) {
  console.log('\n=== constat, 90 jours face aux 90 jours d’avant ===');
  // Horloge du constat : la veille au soir est couverte par la collecte de ce passage.
  const [constat] = await un<{ code: string; valeurs: { etape: { nom: string; maintenant: number; avant: number } | null; debut_avant: string; fin_avant: string } }>(`select * from constat_vue_detaillee('90_jours', $1::date, $2::timestamptz)`, [JOUR, maintenant.toISOString()]);
  const ids = cibles.at(-1)!.ids;
  const [du, avantDu, avantAu] = [plusJours(JOUR, -89), plusJours(JOUR, -179), plusJours(JOUR, -90)];
  const etapes = ([['conversion', conversion(ids, du, JOUR), conversion(ids, avantDu, avantAu), 'haut', R.min_contacts_ecart_net!], ['signature', signature(ids, du, JOUR)[0], signature(ids, avantDu, avantAu)[0], 'haut', R.min_devis_ecart_net!], ['delai_signature', signature(ids, du, JOUR)[1], signature(ids, avantDu, avantAu)[1], 'bas', R.min_devis_ecart_net!]] as const)
    .filter(([, m, a, , min]) => m.base >= min && a.base >= min && m.valeur !== null && a.valeur)
    .map(([nom, m, a, sens]) => ({ nom, maintenant: m.valeur!, avant: a.valeur!, pire: ((sens === 'haut' ? a.valeur! - m.valeur! : m.valeur! - a.valeur!) * 100) / a.valeur! }));
  for (const e of etapes) console.log(`${e.nom} : ${e.maintenant}, contre ${e.avant} (${e.pire > 0 ? 'moins bien' : 'mieux'} de ${Math.abs(e.pire).toFixed(1)} %)`);
  const max = [...etapes].sort((a, b) => Math.abs(b.pire) - Math.abs(a.pire))[0];
  ligne('étape et chiffres', max ? `${max.nom} ${max.maintenant} ${max.avant}` : null, constat!.valeurs.etape ? `${constat!.valeurs.etape.nom} ${constat!.valeurs.etape.maintenant} ${constat!.valeurs.etape.avant}` : null);
  ligne('constat', !max ? 'sans_comparaison' : Math.abs(max.pire) < R.seuil_ecart_net_pct! ? 'stable' : max.pire > 0 ? 'etape_moins_bonne' : 'etape_meilleure', constat!.code);
  console.log(phraseVueDetaillee(constat!));
}

console.log(`\nécarts au total : ${ecarts}`);
await base.close();
process.exit(ecarts === 0 ? 0 : 1);
