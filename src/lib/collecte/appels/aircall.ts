/*
 * Lecture des appels Aircall par son API publique (ADR-001). UN SEUL endpoint :
 * GET /v1/calls. Écrit et testé sur la documentation officielle
 * (developers.aircall.io, « List all Calls », relue le 10/12/2026), la clé
 * n'étant pas encore fournie (Q12) :
 *  - « Only six months of history is available » : l'historique plus ancien vient
 *    de HubSpot (reprise unique D2, scripts/reprise-hubspot-aircall.ts) ;
 *  - `from` / `to` : date de création minimale / maximale, UNIX en secondes ;
 *  - `per_page` 50 au plus ; « you can retrieve up to 10,000 Calls » par
 *    pagination : la fenêtre est découpée en tranches d'un jour, et une tranche
 *    qui en annonce davantage est refusée (fail-closed) ;
 *  - 120 requêtes par minute ; après un 429, attendre `X-AircallApi-Reset` ;
 *  - aucun filtre de sens : seuls les appels `outbound` sont gardés ici ;
 *  - temps de conversation = ended_at − answered_at (la durée `duration` inclut
 *    la sonnerie) : calculé en base (appels_sortants), pas ici.
 * Champs gardés : id, sid (= call_uuid de la table Airtable « Appels
 * commerciaux »), direction, status, started_at, answered_at, ended_at,
 * raw_digits (haché aussitôt), user.id ; l'email de l'utilisateur (`user` : « Full
 * User object who took or made the Call », exemple de « List all Calls » avec
 * `email`) va à part, dans aircall_utilisateurs, pour le rattachement au commercial
 * (ADR-005, Q16 close) ; `user` peut être null (appel entrant manqué). Jamais :
 * enregistrement, messagerie, contact, commentaires, étiquettes, nom de l'utilisateur.
 */

const URL_APPELS = 'https://api.aircall.io/v1/calls';
const PAR_PAGE = 50;
const PLAFOND_PAGINATION = 10_000;
const TRANCHE_SECONDES = 86_400;
const PAUSE_ENTRE_REQUETES_MS = 500; // 120 requêtes par minute
const ATTENTE_429_PAR_DEFAUT_MS = 60_000;
const ESSAIS_APRES_429 = 3;
const SENS = new Set(['inbound', 'outbound']);
const STATUTS = new Set(['initial', 'answered', 'done']);

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

export type AppelAircall = {
  id: number;
  sid: string | null;
  direction: 'inbound' | 'outbound';
  status: 'initial' | 'answered' | 'done';
  started_at: number;
  answered_at: number | null;
  ended_at: number | null;
  raw_digits: string | null;
  user: { id: number; email: string | null } | null;
};

/** Utilisateur Aircall vu dans un appel : identifiant technique et email (aucun nom). */
export type UtilisateurAircall = { aircall_user_id: string; email: string | null };

export type LigneAircall = {
  call_id: string;
  call_uuid: string | null;
  aircall_user_id: string | null;
  direction: 'inbound' | 'outbound';
  statut: 'initial' | 'answered' | 'done';
  started_at: string;
  answered_at: string | null;
  ended_at: string | null;
  numero_hache: string | null;
};

const attendreVraiment = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const entier = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const jourIso = (s: number) => new Date(s * 1000).toISOString();

function valider(brut: unknown, rang: string): AppelAircall {
  const c = (brut ?? {}) as Record<string, unknown>;
  if (!entier(c.id) || c.id <= 0) throw new Error(`Aircall, appel ${rang} : id absent`);
  const id = c.id;
  const refuser = (champ: string): never => {
    throw new Error(`Aircall, appel ${id} : ${champ} invalide`);
  };
  if (typeof c.direction !== 'string' || !SENS.has(c.direction)) refuser('direction');
  if (typeof c.status !== 'string' || !STATUTS.has(c.status)) refuser('status');
  if (!entier(c.started_at)) refuser('started_at');
  const debut = c.started_at as number;
  const fin = c.ended_at ?? null;
  if (fin !== null && (!entier(fin) || fin < debut)) refuser('ended_at');
  const decroche = c.answered_at ?? null;
  if (decroche !== null && (!entier(decroche) || decroche < debut || (fin !== null && decroche > (fin as number)))) refuser('answered_at');
  if (c.sid !== null && c.sid !== undefined && typeof c.sid !== 'string') refuser('sid');
  if (c.raw_digits !== null && c.raw_digits !== undefined && typeof c.raw_digits !== 'string') refuser('raw_digits');
  const user = (c.user ?? null) as Record<string, unknown> | null;
  if (user !== null && !entier(user.id)) refuser('user.id');
  if (user !== null && user.email !== null && user.email !== undefined && typeof user.email !== 'string') refuser('user.email');
  return {
    id,
    sid: (c.sid as string | null | undefined) ?? null,
    direction: c.direction as AppelAircall['direction'],
    status: c.status as AppelAircall['status'],
    started_at: debut,
    answered_at: decroche as number | null,
    ended_at: fin as number | null,
    raw_digits: (c.raw_digits as string | null | undefined) ?? null,
    user: user === null ? null : { id: user.id as number, email: (user.email as string | null | undefined) ?? null },
  };
}

/**
 * Lit les appels SORTANTS créés dans [de, a), par tranches d'un jour, toutes
 * pages. Une page en erreur, un appel invalide ou une tranche trop grosse
 * arrêtent tout : rien n'est rendu à moitié.
 */
export async function lireAppelsAircall(entree: {
  id: string;
  jeton: string;
  de: Date;
  a: Date;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
  maintenant?: () => Date;
}): Promise<AppelAircall[]> {
  const attendre = entree.attendre ?? attendreVraiment;
  const maintenant = entree.maintenant ?? (() => new Date());
  const autorisation = `Basic ${Buffer.from(`${entree.id}:${entree.jeton}`).toString('base64')}`;
  const debut = Math.floor(entree.de.getTime() / 1000);
  const fin = Math.ceil(entree.a.getTime() / 1000); // exclu
  const parId = new Map<number, AppelAircall>();
  let premiere = true;

  for (let de = debut; de < fin; de += TRANCHE_SECONDES) {
    const a = Math.min(de + TRANCHE_SECONDES, fin) - 1; // `to` est inclus
    const contexte = `Aircall, appels du ${jourIso(de)} au ${jourIso(a)}`;
    let total = 0;
    let lus = 0;
    for (let page = 1; ; page++) {
      const url = new URL(URL_APPELS);
      url.searchParams.set('from', String(de));
      url.searchParams.set('to', String(a));
      url.searchParams.set('order', 'asc');
      url.searchParams.set('per_page', String(PAR_PAGE));
      url.searchParams.set('page', String(page));
      if (!premiere) await attendre(PAUSE_ENTRE_REQUETES_MS);
      premiere = false;

      const requete = () =>
        (entree.fetch ?? fetch)(url, { method: 'GET', headers: { authorization: autorisation, accept: 'application/json' } });
      let reponse = await requete();
      for (let essai = 0; reponse.status === 429 && essai < ESSAIS_APRES_429; essai++) {
        const reset = Number(reponse.headers.get('x-aircallapi-reset'));
        const delai = Number.isFinite(reset) && reset > 0 ? (reset - Math.floor(maintenant().getTime() / 1000) + 1) * 1000 : NaN;
        await attendre(delai > 0 ? delai : ATTENTE_429_PAR_DEFAUT_MS);
        reponse = await requete();
      }
      if (!reponse.ok) throw new Error(`${contexte}, page ${page} : réponse ${reponse.status}`);

      const corps = (await reponse.json()) as { meta?: { total?: unknown; next_page_link?: unknown }; calls?: unknown };
      if (!corps.meta || !entier(corps.meta.total) || !Array.isArray(corps.calls)) {
        throw new Error(`${contexte}, page ${page} : réponse sans meta.total ni calls`);
      }
      if (page === 1) {
        total = corps.meta.total;
        if (total > PLAFOND_PAGINATION) {
          throw new Error(`${contexte} : ${total} appels annoncés, au-delà des 10 000 lisibles par pagination (tranche à réduire)`);
        }
      }
      corps.calls.forEach((brut, i) => {
        const appel = valider(brut, `n°${i + 1} de la page ${page}`);
        lus++;
        if (appel.direction === 'outbound') parId.set(appel.id, appel);
      });
      if (!corps.meta.next_page_link) break;
    }
    if (lus < total) throw new Error(`${contexte} : ${lus} appels lus pour ${total} annoncés (pagination incomplète, rien n'est enregistré)`);
  }
  return [...parId.values()];
}

/** Lignes de `aircall_calls` ; le numéro n'existe plus qu'haché (« anonymous » → null). */
export function convertirAppelsAircall(
  appels: readonly AppelAircall[],
  hacher: (numero: unknown) => string | null,
): { appels: LigneAircall[]; utilisateurs: UtilisateurAircall[] } {
  const iso = (s: number | null) => (s === null ? null : new Date(s * 1000).toISOString());
  const utilisateurs = new Map<string, UtilisateurAircall>();
  for (const a of appels) {
    if (a.user !== null) utilisateurs.set(String(a.user.id), { aircall_user_id: String(a.user.id), email: a.user.email });
  }
  const lignes = appels.map((a) => ({
    call_id: String(a.id),
    call_uuid: a.sid,
    aircall_user_id: a.user === null ? null : String(a.user.id),
    direction: a.direction,
    statut: a.status,
    started_at: new Date(a.started_at * 1000).toISOString(),
    answered_at: iso(a.answered_at),
    ended_at: iso(a.ended_at),
    numero_hache: hacher(a.raw_digits),
  }));
  return { appels: lignes, utilisateurs: [...utilisateurs.values()] };
}
