/**
 * Simulateur de l'API publique Aircall (GET /v1/calls), écrit d'après la
 * documentation officielle (developers.aircall.io, « List all Calls », relue le
 * 10/12/2026) — la clé n'est pas encore fournie (Q12), rien n'a pu être relevé
 * sur la vraie API :
 *  - authentification Basic (API ID : API token) ;
 *  - `from` / `to` : date de création minimale / maximale (UNIX, secondes) ;
 *    `order=asc|desc` ; `per_page` de 1 à 50 ; `page` ;
 *  - réponse `{ meta: { count, total, current_page, per_page, next_page_link,
 *    previous_page_link }, calls: [...] }` ;
 *  - 10 000 appels au plus par pagination ; au-delà, la page rendue est vide ;
 *  - 120 requêtes par minute ; en-têtes X-AircallApi-Limit / -Remaining / -Reset.
 * Tout autre chemin rend 404 et reste visible dans `requetes`.
 * Fixtures INVENTÉES : numéros fictifs, aucun nom de PS.
 */
export const ID_AIRCALL_FACTICE = 'i'.repeat(20);
export const JETON_AIRCALL_FACTICE = 'j'.repeat(40);
const PLAFOND_PAGINATION = 10_000;

export class AircallFactice {
  readonly requetes: { url: URL; methode: string; autorisation: string | null }[] = [];
  appels: Record<string, unknown>[] = [];
  readonly pannes: { statut: number; reset?: number }[] = [];

  definir(appels: Record<string, unknown>[]): void {
    this.appels = appels;
  }

  readonly fetch = async (entree: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof entree === 'string' ? entree : entree instanceof URL ? entree.href : entree.url);
    const entetes = new Headers(init?.headers);
    const methode = init?.method ?? 'GET';
    this.requetes.push({ url, methode, autorisation: entetes.get('authorization') });

    const panne = this.pannes.shift();
    if (panne) {
      const h = new Headers();
      if (panne.reset !== undefined) h.set('X-AircallApi-Reset', String(panne.reset));
      return Response.json({ error: 'panne factice' }, { status: panne.statut, headers: h });
    }
    if (url.origin !== 'https://api.aircall.io' || url.pathname !== '/v1/calls' || methode !== 'GET') {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }
    const attendu = `Basic ${Buffer.from(`${ID_AIRCALL_FACTICE}:${JETON_AIRCALL_FACTICE}`).toString('base64')}`;
    if (entetes.get('authorization') !== attendu) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const de = Number(url.searchParams.get('from') ?? '0');
    const a = Number(url.searchParams.get('to') ?? '8640000000000');
    const parPage = Math.min(Math.max(Number(url.searchParams.get('per_page') ?? '20'), 1), 50);
    const page = Number(url.searchParams.get('page') ?? '1');
    const retenus = this.appels
      .filter((c) => typeof c.started_at !== 'number' || (c.started_at >= de && c.started_at <= a))
      .sort((x, y) => Number(x.started_at) - Number(y.started_at) || Number(x.id) - Number(y.id));
    if (url.searchParams.get('order') === 'desc') retenus.reverse();
    const debut = (page - 1) * parPage;
    const calls = debut >= PLAFOND_PAGINATION ? [] : retenus.slice(debut, debut + parPage);
    const suivante = debut + parPage < Math.min(retenus.length, PLAFOND_PAGINATION);
    const lien = new URL(url);
    lien.searchParams.set('page', String(page + 1));
    return Response.json(
      {
        meta: {
          count: calls.length,
          total: retenus.length,
          current_page: page,
          per_page: parPage,
          next_page_link: suivante ? lien.href : null,
          previous_page_link: null,
        },
        calls,
      },
      { headers: { 'X-AircallApi-Limit': '120', 'X-AircallApi-Remaining': '119' } },
    );
  };
}

/** Un appel Aircall factice à la forme de la documentation, avec les champs jamais stockés. */
export function appelAircallFactice(p: {
  id: number;
  debut: number;
  decroche?: number | null;
  fin?: number | null;
  sens?: 'inbound' | 'outbound';
  statut?: 'initial' | 'answered' | 'done';
  utilisateur?: number | null;
  /** Email rendu dans `user` (défaut : celui du commercial A du jeu de tests). */
  email?: string | null;
  numero?: string | null;
}): Record<string, unknown> {
  return {
    id: p.id,
    sid: `CAfactice${p.id}`,
    direct_link: `https://api.aircall.io/v1/calls/${p.id}`,
    direction: p.sens ?? 'outbound',
    status: p.statut ?? 'done',
    missed_call_reason: null,
    started_at: p.debut,
    answered_at: p.decroche === undefined ? p.debut + 10 : p.decroche,
    ended_at: p.fin === undefined ? p.debut + 70 : p.fin,
    duration: 70,
    voicemail: 'https://messagerie.example.test/factice',
    recording: 'https://enregistrement.example.test/factice',
    asset: null,
    raw_digits: p.numero === undefined ? '+33 6 00 00 00 01' : p.numero,
    user: p.utilisateur === null ? null : { id: p.utilisateur ?? 501, name: 'Nom Factice', email: p.email === undefined ? 'commercial.a.adresse-factice' : p.email },
    contact: { id: 1, first_name: 'PRENOM-FACTICE', last_name: 'NOM-FACTICE' },
    number: { id: 1, digits: '+33 1 00 00 00 00', name: 'Ligne factice' },
    comments: [{ content: 'COMMENTAIRE-FACTICE' }],
    tags: [],
  };
}
