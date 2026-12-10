/**
 * Simulateur de l'API Flunter (GET /v1/calls), fidèle à la spécification
 * (doc.json) et à ce qui a été relevé sur la vraie API le 10/12/2026 :
 *  - authentification par l'en-tête `x-api-key` ; mauvaise clé → 401 ;
 *  - réponse `{ data: { results, totalItems, limitPerPage, totalPages, currentPage }, errors: [] }` ;
 *  - `limit` demandé jusqu'à 1000, mais le serveur plafonne la page à 500 ;
 *  - `search[dateRange][from|to]` : jours AAAA-MM-JJ inclus (fuseau non documenté :
 *    le simulateur les lit en UTC, le cas le plus défavorable pour Paris) ;
 *  - `search[isIncoming]` : `true` / `false` ; `sort[createdAt]` : ASC / DESC.
 * Tout autre chemin rend 404 et reste visible dans `requetes` : un test peut
 * prouver qu'aucun autre endpoint n'est appelé.
 * Les appels sont des fixtures INVENTÉES : numéros fictifs, aucun nom de PS.
 */
export type AppelFlunterFactice = {
  uuid: string;
  from?: string;
  to: string | null;
  isIncoming: boolean;
  callStatus: number;
  callOutcome: number | null;
  callDuration: number;
  createdAt: string;
  user: { uuid: string; email: string | null; name: string | null };
  transcript?: string | null;
  transcriptResume?: string | null;
  recordingUrl?: string | null;
  voiceMailMessageUrl?: string | null;
  contact?: { uuid: string; firstName: string; lastName: string; email: string } | null;
  campaign?: { uuid: string; name: string } | null;
};

export const CLE_FLUNTER_FACTICE = 'f'.repeat(40);
const PLAFOND_PAGE = 500;

export class FlunterFactice {
  readonly requetes: { url: URL; methode: string; cle: string | null }[] = [];
  appels: Record<string, unknown>[] = [];
  /** Statuts HTTP imposés aux prochaines requêtes, dans l'ordre (ex. [429]). */
  readonly pannes: number[] = [];
  /** Si défini, `totalItems` annoncé (pour simuler une pagination incomplète). */
  totalAnnonce: number | null = null;

  definir(appels: (AppelFlunterFactice | Record<string, unknown>)[]): void {
    this.appels = appels as Record<string, unknown>[];
  }

  readonly fetch = async (entree: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof entree === 'string' ? entree : entree instanceof URL ? entree.href : entree.url);
    const entetes = new Headers(init?.headers);
    const methode = init?.method ?? 'GET';
    this.requetes.push({ url, methode, cle: entetes.get('x-api-key') });

    const panne = this.pannes.shift();
    if (panne) return Response.json({ data: null, errors: [{ message: 'panne factice' }] }, { status: panne });
    if (url.origin !== 'https://api.flunter.com' || url.pathname !== '/v1/calls' || methode !== 'GET') {
      return Response.json({ data: null, errors: [{ message: 'not found' }] }, { status: 404 });
    }
    if (entetes.get('x-api-key') !== CLE_FLUNTER_FACTICE) {
      return Response.json({ data: null, errors: [{ message: 'Unauthorized' }] }, { status: 401 });
    }

    const du = url.searchParams.get('search[dateRange][from]');
    const au = url.searchParams.get('search[dateRange][to]');
    const entrant = url.searchParams.get('search[isIncoming]');
    // Une ligne mal formée (date non ISO, sens non booléen) est rendue telle quelle :
    // c'est au lecteur de la refuser, pas au simulateur de la masquer.
    let retenus = this.appels.filter((a) => {
      if (typeof a.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(a.createdAt)) {
        const jour = new Date(a.createdAt).toISOString().slice(0, 10);
        if (du && jour < du) return false;
        if (au && jour > au) return false;
      }
      if (entrant !== null && typeof a.isIncoming === 'boolean' && String(a.isIncoming) !== entrant) return false;
      return true;
    });
    const sens = url.searchParams.get('sort[createdAt]');
    if (sens) {
      retenus = [...retenus].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) * (sens === 'DESC' ? -1 : 1));
    }
    const limite = Math.min(Number(url.searchParams.get('limit') ?? '100'), PLAFOND_PAGE);
    const page = Number(url.searchParams.get('page') ?? '1');
    const totalItems = this.totalAnnonce ?? retenus.length;
    return Response.json({
      data: {
        results: retenus.slice((page - 1) * limite, page * limite),
        totalItems,
        limitPerPage: limite,
        totalPages: Math.max(1, Math.ceil(totalItems / limite)),
        currentPage: page,
      },
      errors: [],
    });
  };
}

/** Un appel Flunter factice complet (tous les champs de la spec, dont ceux jamais stockés). */
export function appelFlunterFactice(p: {
  uuid: string;
  debut: string;
  utilisateur?: { uuid: string; email: string | null };
  to?: string | null;
  entrant?: boolean;
  statut?: number;
  issue?: number | null;
  duree?: number;
}): AppelFlunterFactice {
  const utilisateur = p.utilisateur ?? { uuid: 'flu-user-a', email: 'commercial.a.adresse-factice' };
  return {
    uuid: p.uuid,
    from: '+33100000000',
    to: p.to === undefined ? '+33600000001' : p.to,
    isIncoming: p.entrant ?? false,
    callStatus: p.statut ?? 7,
    callOutcome: p.issue === undefined ? 1 : p.issue,
    callDuration: p.duree ?? 42,
    createdAt: p.debut,
    user: { ...utilisateur, name: 'Nom Factice' },
    transcript: 'TRANSCRIPTION-FACTICE',
    transcriptResume: 'RESUME-FACTICE',
    recordingUrl: 'https://enregistrement.example.test/factice',
    voiceMailMessageUrl: 'https://messagerie.example.test/factice',
    contact: { uuid: 'contact-factice', firstName: 'PRENOM-FACTICE', lastName: 'NOM-FACTICE', email: 'contact.adresse-factice' },
    campaign: { uuid: 'campagne-factice', name: 'CAMPAGNE-FACTICE' },
  };
}
