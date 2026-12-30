/*
 * Renouvellement de la session (lot 9.7b). Supabase Auth refuse (409, « Too many concurrent token refresh
 * requests on the same session ») plusieurs demandes à la fois, et @supabase/auth-js déconnecte alors la
 * personne si son jeton a expiré. Ici, les requêtes arrivées ensemble partagent une seule demande.
 */
type Recu = { statut: number; type: string; corps: string };

/** Une requête partie avec l'ancien cookie juste après reçoit la même session (Supabase tolère 10 s lui aussi). */
const PARTAGE_MS = 10_000;
/** Une autre instance du serveur renouvelle peut-être la même session : attentes avant de redemander. */
const ATTENTES_409_MS = [250, 500, 1000, 2000];

const demandes = new Map<string, Promise<Recu>>();

const estRenouvellement = (url: string) => url.includes('/token?grant_type=refresh_token');
const adresse = (entree: RequestInfo | URL) => (entree instanceof Request ? entree.url : String(entree));

async function demander(entree: RequestInfo | URL, options?: RequestInit): Promise<Recu> {
  for (let essai = 0; ; essai++) {
    const r = await fetch(entree, options);
    const recu = { statut: r.status, type: r.headers.get('content-type') ?? 'application/json', corps: await r.text() };
    const attente = ATTENTES_409_MS[essai];
    if (recu.statut !== 409 || attente === undefined) return recu;
    await new Promise((passer) => setTimeout(passer, attente));
  }
}

/** Réseau du proxy et des actions : une seule demande de renouvellement à la fois par session. */
export const fetchRenouvellementUnique: typeof fetch = async (entree, options) => {
  // La clé est le jeton lui-même : seule une requête qui le détient déjà reçoit la session renouvelée.
  const cle = typeof options?.body === 'string' ? options.body : null;
  if (cle === null || !estRenouvellement(adresse(entree))) return fetch(entree, options);
  let demande = demandes.get(cle);
  if (demande === undefined) {
    demande = demander(entree, options);
    demandes.set(cle, demande);
    const oublier = () => void demandes.delete(cle);
    demande.then((r) => (r.statut === 200 ? setTimeout(oublier, PARTAGE_MS).unref() : oublier()), oublier);
  }
  const { statut, type, corps } = await demande;
  return new Response(corps, { status: statut, headers: { 'content-type': type } });
};

/** Réseau des pages : elles ne peuvent pas écrire de cookie, donc elles ne renouvellent jamais. Le proxy l'a fait avant elles. */
export const fetchSansRenouvellement: typeof fetch = async (entree, options) =>
  estRenouvellement(adresse(entree))
    ? Response.json({ code: 400, error_code: 'renouvellement_reserve_au_proxy', msg: 'renouvellement réservé au proxy' }, { status: 400 })
    : fetch(entree, options);
