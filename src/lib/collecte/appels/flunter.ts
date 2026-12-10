/*
 * Lecture des appels Flunter par son API publique (ADR-001 amendée le 10/12/2026 :
 * Flunter n'est plus lu par HubSpot). UN SEUL endpoint : GET /v1/calls. La clé a
 * probablement tous les pouvoirs (SMS, suppressions) : aucun autre chemin, aucune
 * autre méthode n'est appelé, et la clé ne quitte jamais le serveur.
 *
 * Faits vérifiés (spécification doc.json et lecture réelle du 10/12/2026) :
 *  - en-tête `x-api-key` ;
 *  - `limit` « maximum 1000 » selon la spec, mais le serveur plafonne la page à 500
 *    (`limitPerPage` = 500) : la pagination suit `totalPages`, jamais une taille supposée ;
 *  - `search[dateRange][from|to]` : jours AAAA-MM-JJ inclus, fuseau NON documenté.
 *    L'appelant demande un jour de marge de chaque côté et filtre lui-même sur
 *    `createdAt` (UTC) ;
 *  - limites : 10 requêtes/s en rafale, 2 500/h par utilisateur.
 * Champs gardés (et seulement eux) : uuid, to (haché aussitôt), isIncoming,
 * callStatus, callOutcome, callDuration, createdAt, user.uuid, user.email. Jamais :
 * transcript, transcriptResume, recordingUrl, voiceMailMessageUrl, contact, campaign,
 * user.name.
 */

const URL_APPELS = 'https://api.flunter.com/v1/calls';
const TAILLE_PAGE = 500;
const PAUSE_ENTRE_PAGES_MS = 150; // < 10 requêtes/s
const ATTENTE_APRES_429_MS = 10_000;
const ESSAIS_APRES_429 = 3;
/** Énumération « Call Status » de la spec : 0 Created … 7 Completed, 8 Failed. */
const STATUT_MAX = 8;
/** ISO 8601 avec fuseau explicite (Z ou ±hh:mm), comme rendu par l'API ; rien d'autre. */
const ISO_AVEC_FUSEAU = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

export type AppelFlunter = {
  uuid: string;
  to: string | null;
  isIncoming: boolean;
  callStatus: number;
  callOutcome: number | null;
  callDuration: number;
  createdAt: string;
  user: { uuid: string; email: string | null };
};

export type LigneFlunter = {
  uuid: string;
  flunter_user_uuid: string;
  numero_hache: string | null;
  est_entrant: boolean;
  statut_appel: number;
  issue_appel: number | null;
  duree_secondes: number;
  debut: string;
};

export type UtilisateurFlunter = { uuid: string; email: string | null };

const attendreVraiment = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const entier = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Valide un appel et n'en garde que les champs autorisés ; toute anomalie arrête la lecture (fail-closed). */
function valider(brut: unknown, rang: string): AppelFlunter {
  const a = (brut ?? {}) as Record<string, unknown>;
  if (typeof a.uuid !== 'string' || a.uuid.trim() === '') throw new Error(`Flunter, appel ${rang} : uuid absent`);
  const id = a.uuid;
  const refuser = (champ: string): never => {
    throw new Error(`Flunter, appel ${id} : ${champ} invalide`);
  };
  if (typeof a.isIncoming !== 'boolean') refuser('isIncoming');
  if (!entier(a.callStatus) || a.callStatus < 0 || a.callStatus > STATUT_MAX) refuser('callStatus');
  if (a.callOutcome !== null && a.callOutcome !== undefined && !entier(a.callOutcome)) refuser('callOutcome');
  if (!entier(a.callDuration) || a.callDuration < 0) refuser('callDuration');
  if (typeof a.createdAt !== 'string' || !ISO_AVEC_FUSEAU.test(a.createdAt) || Number.isNaN(Date.parse(a.createdAt))) refuser('createdAt');
  if (a.to !== null && a.to !== undefined && typeof a.to !== 'string') refuser('to');
  const user = (a.user ?? null) as Record<string, unknown> | null;
  if (!user || typeof user.uuid !== 'string' || user.uuid.trim() === '') refuser('user.uuid');
  if (user!.email !== null && user!.email !== undefined && typeof user!.email !== 'string') refuser('user.email');
  return {
    uuid: id,
    to: (a.to as string | null | undefined) ?? null,
    isIncoming: a.isIncoming as boolean,
    callStatus: a.callStatus as number,
    callOutcome: (a.callOutcome as number | null | undefined) ?? null,
    callDuration: a.callDuration as number,
    createdAt: a.createdAt as string,
    user: { uuid: user!.uuid as string, email: (user!.email as string | null | undefined) ?? null },
  };
}

/**
 * Lit les appels SORTANTS (`search[isIncoming]=false`) des jours `du` à `au`
 * inclus, toutes pages, triés par date de création croissante. Une page en
 * erreur, un appel invalide ou une pagination incomplète arrêtent tout : rien
 * n'est rendu à moitié.
 */
export async function lireAppelsFlunter(entree: {
  cle: string;
  du: string;
  au: string;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
}): Promise<AppelFlunter[]> {
  const attendre = entree.attendre ?? attendreVraiment;
  const contexte = `Flunter, lecture des appels du ${entree.du} au ${entree.au}`;
  const parUuid = new Map<string, AppelFlunter>();
  let totalAnnonce = 0;
  let totalPages = 1;

  for (let page = 1; page <= totalPages; page++) {
    const url = new URL(URL_APPELS);
    url.searchParams.set('search[dateRange][from]', entree.du);
    url.searchParams.set('search[dateRange][to]', entree.au);
    url.searchParams.set('search[isIncoming]', 'false');
    url.searchParams.set('sort[createdAt]', 'ASC');
    url.searchParams.set('limit', String(TAILLE_PAGE));
    url.searchParams.set('page', String(page));
    if (page > 1) await attendre(PAUSE_ENTRE_PAGES_MS);

    const requete = () =>
      (entree.fetch ?? fetch)(url, { method: 'GET', headers: { 'x-api-key': entree.cle, accept: 'application/json' } });
    let reponse = await requete();
    for (let essai = 0; reponse.status === 429 && essai < ESSAIS_APRES_429; essai++) {
      const delai = Number(reponse.headers.get('retry-after'));
      await attendre(Number.isFinite(delai) && delai > 0 ? Math.max(delai * 1000, ATTENTE_APRES_429_MS) : ATTENTE_APRES_429_MS);
      reponse = await requete();
    }
    if (!reponse.ok) throw new Error(`${contexte}, page ${page} : réponse ${reponse.status}`);

    const corps = (await reponse.json()) as { data?: { results?: unknown; totalItems?: unknown; totalPages?: unknown } | null };
    const donnees = corps.data;
    if (!donnees || !Array.isArray(donnees.results) || !entier(donnees.totalItems) || !entier(donnees.totalPages)) {
      throw new Error(`${contexte}, page ${page} : réponse sans data.results, totalItems ni totalPages`);
    }
    if (page === 1) {
      totalAnnonce = donnees.totalItems;
      totalPages = donnees.totalPages;
    }
    donnees.results.forEach((brut, i) => {
      const appel = valider(brut, `n°${i + 1} de la page ${page}`);
      parUuid.set(appel.uuid, appel);
    });
  }

  if (parUuid.size < totalAnnonce) {
    throw new Error(`${contexte} : ${parUuid.size} appels lus pour ${totalAnnonce} annoncés (pagination incomplète, rien n'est enregistré)`);
  }
  return [...parUuid.values()];
}

/** Lignes de `flunter_calls` et utilisateurs vus ; le numéro appelé n'existe plus qu'haché. */
export function convertirAppelsFlunter(
  appels: readonly AppelFlunter[],
  hacher: (numero: unknown) => string | null,
): { appels: LigneFlunter[]; utilisateurs: UtilisateurFlunter[] } {
  const utilisateurs = new Map<string, UtilisateurFlunter>();
  const lignes = appels.map((a) => {
    utilisateurs.set(a.user.uuid, { uuid: a.user.uuid, email: a.user.email });
    return {
      uuid: a.uuid,
      flunter_user_uuid: a.user.uuid,
      numero_hache: hacher(a.to),
      est_entrant: a.isIncoming,
      statut_appel: a.callStatus,
      issue_appel: a.callOutcome,
      duree_secondes: a.callDuration,
      debut: new Date(a.createdAt).toISOString(),
    };
  });
  return { appels: lignes, utilisateurs: [...utilisateurs.values()] };
}
