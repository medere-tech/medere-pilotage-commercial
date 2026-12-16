import { creerHacheurNumeros } from '../../appels/hachage.ts';
import { PROPRIETES_APPEL } from '../../hubspot/proprietes.ts';
import type { DepotCollectes } from '../depot.ts';
import type { DepotAppels } from './depot-appels.ts';

/*
 * Reprise UNIQUE de l'historique Aircall depuis HubSpot (décision D2), lancée à
 * la main par Déthié (scripts/reprise-hubspot-aircall.ts), jamais chaque heure.
 *  - Lecture seule : POST /crm/v3/objects/calls/search est l'endpoint de
 *    RECHERCHE (lecture) de HubSpot ; rien n'est jamais écrit dans HubSpot.
 *  - Appels Aircall seulement : les trois libellés de `hs_object_source_detail_1`
 *    relevés au lot 0 (docs/donnees.md), sortants seulement.
 *  - Seulement AVANT la bascule (premier appel collecté par l'API Aircall) : un
 *    appel couvert par l'API n'est jamais repris de HubSpot. Sans appel Aircall en
 *    base, la bascule est inconnue : la reprise refuse de tourner (fail-closed).
 *  - Idempotente : upsert par identifiant d'appel HubSpot.
 *  - Recherche limitée à 10 000 résultats : découpe par jour.
 * Propriétés lues : horodatage, durée (hs_call_duration = temps de conversation
 * pour Aircall, vérifié au lot 0), sens, propriétaire, libellé de source, numéro
 * appelé (haché aussitôt). Jamais la note de l'appel (hs_call_body).
 */

export const LIBELLES_SOURCE_AIRCALL = [
  'Aircall for Calling & SMS',
  'Aircall : AI-powered calling and SMS, built for HubSpot.',
  'Aircall : AI-powered calling and SMS',
] as const;

const URL_RECHERCHE = 'https://api.hubapi.com/crm/v3/objects/calls/search';
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const PAR_PAGE = 200;
const JOUR_MS = 86_400_000;
const PAUSE_MS = 250; // recherche : 5 requêtes par seconde
const ATTENTE_429_MS = 2_000;
const ESSAIS_APRES_429 = 5;
const PROPRIETES = [
  PROPRIETES_APPEL.horodatage,
  PROPRIETES_APPEL.duree,
  PROPRIETES_APPEL.direction,
  PROPRIETES_APPEL.proprietaire,
  PROPRIETES_APPEL.sourceDetail,
  PROPRIETES_APPEL.numeroAppele,
];

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

export type LigneHubspotAircall = {
  hubspot_call_id: string;
  hubspot_owner_id: string | null;
  source_detail: string;
  direction: 'OUTBOUND';
  started_at: string;
  duree_ms: number;
  numero_hache: string | null;
};

const attendreVraiment = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function convertir(brut: unknown, hacher: (n: unknown) => string | null): LigneHubspotAircall {
  const r = (brut ?? {}) as { id?: unknown; properties?: Record<string, unknown> };
  if (typeof r.id !== 'string' || r.id === '') throw new Error('HubSpot, appel sans identifiant');
  const id = r.id;
  const p = r.properties ?? {};
  const refuser = (champ: string): never => {
    throw new Error(`HubSpot, appel ${id} : ${champ} invalide`);
  };
  // Rendu en ISO 8601 UTC (« 2026-11-03T08:00:00Z », relevé sur 1 282 appels), filtré en millisecondes.
  const brutHorodatage = p[PROPRIETES_APPEL.horodatage];
  const horodatage = typeof brutHorodatage === 'string' && ISO_UTC.test(brutHorodatage) ? Date.parse(brutHorodatage) : NaN;
  if (Number.isNaN(horodatage)) refuser(PROPRIETES_APPEL.horodatage);
  const brutDuree = p[PROPRIETES_APPEL.duree];
  const duree = brutDuree === null || brutDuree === undefined ? 0 : Number(brutDuree);
  if (!Number.isInteger(duree) || duree < 0) refuser(PROPRIETES_APPEL.duree);
  if (p[PROPRIETES_APPEL.direction] !== 'OUTBOUND') refuser(PROPRIETES_APPEL.direction);
  const source = p[PROPRIETES_APPEL.sourceDetail];
  if (typeof source !== 'string' || !(LIBELLES_SOURCE_AIRCALL as readonly string[]).includes(source)) refuser(PROPRIETES_APPEL.sourceDetail);
  const proprietaire = p[PROPRIETES_APPEL.proprietaire];
  if (proprietaire !== null && proprietaire !== undefined && typeof proprietaire !== 'string') refuser(PROPRIETES_APPEL.proprietaire);
  return {
    hubspot_call_id: id,
    hubspot_owner_id: (proprietaire as string | null | undefined) || null,
    source_detail: source as string,
    direction: 'OUTBOUND',
    started_at: new Date(horodatage).toISOString(),
    duree_ms: duree,
    numero_hache: hacher(p[PROPRIETES_APPEL.numeroAppele]),
  };
}

/** Appels Aircall sortants de HubSpot dans [depuis, avant), par tranches d'un jour. */
export async function lireAppelsHubspotAircall(entree: {
  jeton: string;
  depuis: Date;
  avant: Date;
  hacher: (n: unknown) => string | null;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
}): Promise<LigneHubspotAircall[]> {
  const attendre = entree.attendre ?? attendreVraiment;
  const parId = new Map<string, LigneHubspotAircall>();
  for (let de = entree.depuis.getTime(); de < entree.avant.getTime(); de += JOUR_MS) {
    const a = Math.min(de + JOUR_MS, entree.avant.getTime());
    const contexte = `HubSpot, appels Aircall du ${new Date(de).toISOString()} au ${new Date(a).toISOString()}`;
    let after: string | undefined;
    let page = 0;
    do {
      page++;
      const filterGroups = LIBELLES_SOURCE_AIRCALL.map((libelle) => ({
        filters: [
          { propertyName: PROPRIETES_APPEL.horodatage, operator: 'GTE', value: String(de) },
          { propertyName: PROPRIETES_APPEL.horodatage, operator: 'LT', value: String(a) },
          { propertyName: PROPRIETES_APPEL.sourceDetail, operator: 'EQ', value: libelle },
          { propertyName: PROPRIETES_APPEL.direction, operator: 'EQ', value: 'OUTBOUND' },
        ],
      }));
      const corps = JSON.stringify({
        filterGroups,
        properties: PROPRIETES,
        sorts: [{ propertyName: PROPRIETES_APPEL.horodatage, direction: 'ASCENDING' }],
        limit: PAR_PAGE,
        ...(after ? { after } : {}),
      });
      await attendre(PAUSE_MS);
      const requete = () =>
        (entree.fetch ?? fetch)(new URL(URL_RECHERCHE), {
          method: 'POST',
          headers: { authorization: `Bearer ${entree.jeton}`, 'content-type': 'application/json' },
          body: corps,
        });
      let reponse = await requete();
      for (let essai = 0; reponse.status === 429 && essai < ESSAIS_APRES_429; essai++) {
        await attendre(ATTENTE_429_MS * (essai + 1));
        reponse = await requete();
      }
      if (!reponse.ok) throw new Error(`${contexte}, page ${page} : réponse ${reponse.status}`);
      const donnees = (await reponse.json()) as { total?: unknown; results?: unknown; paging?: { next?: { after?: unknown } } };
      if (!Array.isArray(donnees.results) || typeof donnees.total !== 'number') throw new Error(`${contexte}, page ${page} : réponse sans results ni total`);
      if (page === 1 && donnees.total > 10_000) throw new Error(`${contexte} : ${donnees.total} appels, au-delà des 10 000 lisibles par recherche`);
      for (const brut of donnees.results) {
        const ligne = convertir(brut, entree.hacher);
        parId.set(ligne.hubspot_call_id, ligne);
      }
      const suivant = donnees.paging?.next?.after;
      after = typeof suivant === 'string' ? suivant : undefined;
    } while (after);
  }
  return [...parId.values()];
}

function message(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

/** La reprise, journalisée dans `collect_runs` sous la source « hubspot », mode « complete ». */
export async function executerRepriseHubspotAircall(entree: {
  depotCollectes: DepotCollectes;
  depot: Pick<DepotAppels, 'basculeAircall' | 'enregistrerHubspotAircall' | 'proprietairesRattachables'>;
  jeton: string;
  secretHachage: string;
  depuis: Date;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
}): Promise<{ statut: 'succes'; executionId: number; lignes: number; bascule: Date }> {
  const bascule = await entree.depot.basculeAircall();
  if (bascule === null) {
    throw new Error(
      'reprise hubspot (aircall) : aucun appel collecté par l’API Aircall, date de bascule inconnue : reprise refusée (lancer d’abord la collecte Aircall)',
    );
  }
  let executionId: number;
  try {
    executionId = await entree.depotCollectes.ouvrirExecution('hubspot', 'complete');
  } catch (erreur) {
    throw new Error(`reprise hubspot (aircall) : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }
  let etape = 'préparation du hachage';
  try {
    const hacher = creerHacheurNumeros(entree.secretHachage);
    etape = 'lecture des appels';
    const lues = await lireAppelsHubspotAircall({ jeton: entree.jeton, depuis: entree.depuis, avant: bascule, hacher, fetch: entree.fetch, attendre: entree.attendre });
    // C25 : seuls les appels d'un propriétaire rattaché à un commercial actif sont stockés.
    etape = 'tri des propriétaires rattachés (C25)';
    const proprietaires = [...new Set(lues.map((l) => l.hubspot_owner_id).filter((p): p is string => p !== null))];
    const rattaches = await entree.depot.proprietairesRattachables(proprietaires);
    const lignes = lues.filter((l) => l.hubspot_owner_id !== null && rattaches.has(l.hubspot_owner_id));
    etape = 'enregistrement des appels';
    await entree.depot.enregistrerHubspotAircall(lignes);
    etape = 'clôture';
    await entree.depotCollectes.terminerExecution(executionId, { statut: 'succes', lignes: lignes.length, avertissement: null });
    return { statut: 'succes', executionId, lignes: lignes.length, bascule };
  } catch (erreur) {
    const texte = `reprise hubspot (aircall), exécution ${executionId}, ${etape} : ${message(erreur)}`;
    if (etape !== 'clôture') {
      try {
        await entree.depotCollectes.terminerExecution(executionId, { statut: 'echec', message: texte });
      } catch (erreurCloture) {
        throw new Error(`${texte} ; clôture en échec impossible : ${message(erreurCloture)}`, { cause: erreur });
      }
    }
    throw new Error(texte, { cause: erreur });
  }
}
