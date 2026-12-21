/*
 * Recette du lot 5 (devis en attente, taux et délai de signature C16, clients 2025 pas
 * encore réinscrits C17), sans rien écrire ailleurs que dans une base locale jetable.
 *
 *   npm run recette:devis-clients
 *
 * 1. Crée une base PGlite migrée comme la production (tests/aide/base-test.ts).
 * 2. Y lance la VRAIE collecte Airtable (reprise complète, clients et inscriptions
 *    compris), en lecture seule sur Airtable (jeton AIRTABLE_TOKEN de .env.local).
 * 3. Relit Airtable par un chemin indépendant (requêtes brutes, règles réécrites ici,
 *    centimes entiers, arrondis en entiers exacts) et compare, au centime :
 *      - les devis en attente à l'instant de la recette (nombre, montant, ancienneté) ;
 *      - le taux et le délai de signature de la cohorte de novembre 2026 ;
 *      - les clients 2025 pas encore réinscrits en 2026, par commercial.
 *    Le chemin indépendant n'applique PAS la règle « une inscription liée à plusieurs
 *    clients n'est rattachée à aucun » : il compte une telle inscription pour chacun de
 *    ses clients ; un écart éventuel est donc expliqué, compte à l'appui.
 * N'affiche que des identifiants techniques, des comptes et des montants, jamais un nom.
 */
import { AIRTABLE } from '../src/lib/airtable/ids.ts';
import { executerCollecteAirtable } from '../src/lib/collecte/airtable/collecte-airtable.ts';
import { creerBaseMigree } from '../tests/aide/base-test.ts';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../tests/aide/depots-pglite.ts';

const jeton = process.env.AIRTABLE_TOKEN?.trim();
if (!jeton) throw new Error('recette : variable d’environnement AIRTABLE_TOKEN absente (lancer avec --env-file=.env.local)');

const C = AIRTABLE.tables.commerciaux;
const D = AIRTABLE.tables.devis;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const NOVEMBRE = ['2026-11-01', '2026-11-30'] as const;

// ---------- 1 et 2 : collecte réelle dans une base locale ----------
const base = await creerBaseMigree();
const horloge = () => new Date();
const debut = Date.now();
const collecte = await executerCollecteAirtable({
  depotCollectes: creerDepotCollectesPglite(base, horloge),
  creerDepot: () => creerDepotAirtablePglite(base, horloge),
  lireJeton: () => jeton,
});
console.log(`collecte ${collecte.mode} : ${collecte.lignes} lignes en ${((Date.now() - debut) / 1000).toFixed(1)} s ; avertissement : ${collecte.avertissement ?? 'aucun'}`);
// Lot 8 : la règle ne porte plus d'année (N vient de la date du jour à Paris, en SQL).
const { rows: regle } = await base.query<{ etat: string; motif: string | null }>('select etat, motif from regle_reinscription');
console.log(`règle C17 lue dans le schéma : ${JSON.stringify(regle[0] ?? null)}`);
// Un seul instant pour la collecte comparée et le calcul indépendant de l'ancienneté.
const maintenant = new Date();
console.log(`instant de la recette : ${maintenant.toISOString()}`);

// ---------- 3 : lecture indépendante d'Airtable ----------
type Cellules = Record<string, unknown>;
type Brut = { id: string; createdTime: string; fields: Cellules };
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
const affiches = new Map(commerciaux.filter((c) => c.bloc !== null).map((c) => [c.id, c.bloc!]));
const parNom = new Map<string, typeof commerciaux>();
for (const c of commerciaux) if (c.nom) parNom.set(c.nom, [...(parNom.get(c.nom) ?? []), c]);

// Jour de Paris d'un instant, par Intl directement (chemin indépendant de src/lib/temps).
const FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const jourParisIndependant = (iso: string) => FORMAT.format(new Date(iso));
const joursEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// Arrondi demi vers le haut en entiers exacts : floor((2a + b) / 2b), b > 0.
function divArrondie(a: bigint, b: bigint): bigint {
  const n = 2n * a + b;
  const d = 2n * b;
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
}
const euros = (c: number) => (c / 100).toFixed(2);
const uneDec = (dixiemes: bigint | null) => (dixiemes === null ? 'null' : (Number(dixiemes) / 10).toFixed(1));

let ecarts = 0;
function ligne(cle: string, attendu: string, obtenu: string) {
  const ok = attendu === obtenu;
  if (!ok) ecarts++;
  console.log(`${cle} | ${attendu} | ${obtenu} | ${ok ? '0' : 'ÉCART'}`);
}

// ---------- Devis ----------
const devisBruts = await lireBrut(D.id, [D.champs.statut.id, D.champs.dateSignature.id, D.champs.montantFinal.id, D.champs.commercial.id]);
const devis = devisBruts.map((r) => {
  const liens = r.fields[D.champs.commercial.id];
  const commercial = Array.isArray(liens) && typeof liens[0] === 'string' ? (liens[0] as string) : null;
  const statutNom = r.fields[D.champs.statut.id];
  return {
    id: r.id,
    statut: statutNom === D.champs.statut.options.envoye.nom ? 'envoye' : statutNom === D.champs.statut.options.signe.nom ? 'signe' : statutNom === undefined ? null : 'autre',
    creeLe: r.createdTime,
    dateSignature: typeof r.fields[D.champs.dateSignature.id] === 'string' ? (r.fields[D.champs.dateSignature.id] as string) : null,
    centimes: typeof r.fields[D.champs.montantFinal.id] === 'number' ? Math.round((r.fields[D.champs.montantFinal.id] as number) * 100) : 0,
    commercial: commercial !== null && affiches.has(commercial) ? commercial : null,
    bloc: commercial !== null && affiches.has(commercial) ? affiches.get(commercial)! : 'non_attribue',
    nbLiens: Array.isArray(liens) ? liens.length : 0,
  };
});
console.log(
  `\nlecture indépendante : ${commerciaux.length} actifs, ${devis.length} devis (sans statut : ${devis.filter((d) => d.statut === null).length}, ` +
    `statut inconnu : ${devis.filter((d) => d.statut === 'autre').length}, liés à plusieurs commerciaux : ${devis.filter((d) => d.nbLiens > 1).length})`,
);

function cleDe(bloc: string, commercial: string | null): string[] {
  return commercial ? [`commercial:${commercial}`, bloc, 'total'] : [bloc, 'total'];
}

{
  console.log(`\nDEVIS EN ATTENTE à ${maintenant.toISOString()} (clé | Airtable | dashboard | écart)`);
  const attendu = new Map<string, { n: number; c: number; jours: number; max: number | null }>();
  for (const id of affiches.keys()) attendu.set(`commercial:${id}`, { n: 0, c: 0, jours: 0, max: null });
  for (const b of ['equipe', 'freelances', 'non_attribue', 'total']) attendu.set(b, { n: 0, c: 0, jours: 0, max: null });
  for (const d of devis.filter((x) => x.statut === 'envoye')) {
    const anciennete = Math.floor((maintenant.getTime() - Date.parse(d.creeLe)) / 86_400_000);
    for (const cle of cleDe(d.bloc, d.commercial)) {
      const s = attendu.get(cle)!;
      attendu.set(cle, { n: s.n + 1, c: s.c + d.centimes, jours: s.jours + anciennete, max: s.max === null ? anciennete : Math.max(s.max, anciennete) });
    }
  }
  const { rows } = await base.query<{ bloc: string; ligne: string; commercial_record_id: string | null; nb_devis: number; montant: string; anciennete_moyenne_jours: string | null; anciennete_max_jours: number | null }>(
    'select bloc, ligne, commercial_record_id, nb_devis, montant::text, anciennete_moyenne_jours::text, anciennete_max_jours from devis_en_attente($1::timestamptz)',
    [maintenant.toISOString()],
  );
  for (const r of rows) {
    const cle = r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;
    const a = attendu.get(cle) ?? { n: 0, c: 0, jours: 0, max: null };
    const moy = a.n > 0 ? uneDec(divArrondie(BigInt(a.jours) * 10n, BigInt(a.n))) : 'null';
    ligne(cle, `${a.n} ; ${euros(a.c)} ; moy ${moy} j ; max ${a.max ?? 'null'} j`, `${r.nb_devis} ; ${r.montant} ; moy ${r.anciennete_moyenne_jours ?? 'null'} j ; max ${r.anciennete_max_jours ?? 'null'} j`);
  }
  const { rows: anomalies } = await base.query<{ motif: string; nb: number }>('select motif, nb from anomalies_devis()');
  ligne('anomalie sans_statut', String(devis.filter((d) => d.statut === null).length), String(anomalies.find((a) => a.motif === 'sans_statut')?.nb));
}

{
  console.log(`\nSIGNATURE, cohorte créée du ${NOVEMBRE[0]} au ${NOVEMBRE[1]} (clé | Airtable | dashboard | écart)`);
  const attendu = new Map<string, { crees: number; signes: number; delais: number; avecDate: number }>();
  for (const id of affiches.keys()) attendu.set(`commercial:${id}`, { crees: 0, signes: 0, delais: 0, avecDate: 0 });
  for (const b of ['equipe', 'freelances', 'non_attribue', 'total']) attendu.set(b, { crees: 0, signes: 0, delais: 0, avecDate: 0 });
  for (const d of devis) {
    if (d.statut === null) continue;
    const jour = jourParisIndependant(d.creeLe);
    if (jour < NOVEMBRE[0] || jour > NOVEMBRE[1]) continue;
    for (const cle of cleDe(d.bloc, d.commercial)) {
      const s = attendu.get(cle)!;
      const signe = d.statut === 'signe';
      const avecDate = signe && d.dateSignature !== null;
      attendu.set(cle, {
        crees: s.crees + 1,
        signes: s.signes + (signe ? 1 : 0),
        delais: s.delais + (avecDate ? joursEntre(jour, d.dateSignature!) : 0),
        avecDate: s.avecDate + (avecDate ? 1 : 0),
      });
    }
  }
  const { rows } = await base.query<{ bloc: string; ligne: string; commercial_record_id: string | null; nb_crees: number; nb_signes: number; taux_pct: string | null; delai_moyen_jours: string | null }>(
    `select bloc, ligne, commercial_record_id, nb_crees, nb_signes, taux_pct::text, delai_moyen_jours::text from signature_devis('mois', '2026-11-15'::date, '2026-12-11'::date)`,
  );
  for (const r of rows) {
    const cle = r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;
    const a = attendu.get(cle) ?? { crees: 0, signes: 0, delais: 0, avecDate: 0 };
    const taux = a.crees > 0 ? uneDec(divArrondie(BigInt(a.signes) * 1000n, BigInt(a.crees))) : 'null';
    const delai = a.avecDate > 0 ? uneDec(divArrondie(BigInt(a.delais) * 10n, BigInt(a.avecDate))) : 'null';
    ligne(cle, `${a.crees} créés ; ${a.signes} signés ; ${taux} % ; ${delai} j`, `${r.nb_crees} créés ; ${r.nb_signes} signés ; ${r.taux_pct ?? 'null'} % ; ${r.delai_moyen_jours ?? 'null'} j`);
  }
}

{
  console.log('\nCLIENTS 2025 PAS ENCORE RÉINSCRITS EN 2026 (clé | Airtable | dashboard | écart)');
  // Chemin indépendant : champ « Date de l'email » du module d'IDs (et non le filtre lu
  // dans le schéma) ; une inscription compte pour CHACUN de ses clients liés.
  const clients = await lireBrut(CL.id, [CL.champs.totalInscriptions2025.id, CL.champs.proprietaireContact.id], `{${CL.champs.totalInscriptions2025.id}} > 0`);
  const inscriptions = await lireBrut(I.id, [I.champs.dateEmail.id, I.champs.rpps.id, I.champs.desinscriptions.id], `YEAR({${I.champs.dateEmail.id}}) = 2026`);
  const reinscrits = new Set<string>();
  let multi = 0;
  const multiClients = new Set<string>();
  for (const i of inscriptions) {
    const liens = Array.isArray(i.fields[I.champs.rpps.id]) ? (i.fields[I.champs.rpps.id] as string[]) : [];
    const desinscrite = Array.isArray(i.fields[I.champs.desinscriptions.id]) && (i.fields[I.champs.desinscriptions.id] as unknown[]).length > 0;
    if (liens.length > 1) {
      multi++;
      if (!desinscrite) for (const l of liens) multiClients.add(l);
    }
    if (!desinscrite) for (const l of liens) reinscrits.add(l);
  }
  console.log(`lecture indépendante : ${clients.length} clients 2025, ${inscriptions.length} inscriptions 2026, dont ${multi} liées à plusieurs clients`);
  const attendu = new Map<string, { n: number; re: number; c: number }>();
  for (const id of affiches.keys()) attendu.set(`commercial:${id}`, { n: 0, re: 0, c: 0 });
  for (const b of ['equipe', 'freelances', 'non_rattache', 'total']) attendu.set(b, { n: 0, re: 0, c: 0 });
  let seulementParMulti = 0;
  for (const c of clients) {
    const nom = normaliser(c.fields[CL.champs.proprietaireContact.id]);
    const candidats = nom ? (parNom.get(nom) ?? []) : [];
    const rattache = candidats.length === 1 && candidats[0]!.bloc !== null ? candidats[0]! : null;
    const bloc = rattache ? rattache.bloc! : 'non_rattache';
    const re = reinscrits.has(c.id);
    if (re && multiClients.has(c.id)) seulementParMulti++;
    const centimes = Math.round((c.fields[CL.champs.totalInscriptions2025.id] as number) * 100);
    for (const cle of cleDe(bloc, rattache?.id ?? null)) {
      const s = attendu.get(cle)!;
      attendu.set(cle, { n: s.n + 1, re: s.re + (re ? 1 : 0), c: s.c + (re ? 0 : centimes) });
    }
  }
  console.log(`clients réinscrits par une inscription liée à plusieurs clients (au moins) : ${seulementParMulti}`);
  const { rows } = await base.query<{ disponible: boolean; bloc: string; ligne: string; commercial_record_id: string | null; nb_clients: number; nb_reinscrits: number; nb_a_reinscrire: number; montant_reference: string }>(
    'select disponible, bloc, ligne, commercial_record_id, nb_clients, nb_reinscrits, nb_a_reinscrire, montant_reference::text from clients_a_reinscrire()',
  );
  if (rows[0]?.disponible !== true) {
    ligne('clients_a_reinscrire disponible', 'true', String(rows[0]?.disponible));
  } else {
    for (const r of rows) {
      const cle = r.ligne === 'commercial' ? `commercial:${r.commercial_record_id}` : r.bloc;
      const a = attendu.get(cle) ?? { n: 0, re: 0, c: 0 };
      ligne(cle, `${a.n} ; ${a.re} réinscrits ; ${a.n - a.re} à réinscrire ; ${euros(a.c)}`, `${r.nb_clients} ; ${r.nb_reinscrits} réinscrits ; ${r.nb_a_reinscrire} à réinscrire ; ${r.montant_reference}`);
    }
  }
}

console.log(`\nécarts : ${ecarts}`);
if (ecarts > 0) process.exitCode = 1;
await base.close();
