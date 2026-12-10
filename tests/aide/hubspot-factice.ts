/**
 * Simulateur de la recherche d'appels HubSpot (POST /crm/v3/objects/calls/search,
 * endpoint de LECTURE), fidèle à ce qui a été relevé (lots 0 et 3) : `hs_timestamp`
 * RENDU en ISO 8601 UTC (« 2026-11-03T08:00:00Z », 1 282 appels sur 1 282) mais
 * FILTRÉ en millisecondes UNIX ; durée en millisecondes (texte) ; filtres EQ / GTE /
 * LT, groupes de filtres en OU, tri, pagination par `paging.next.after`, 200 au
 * plus par page, 10 000 résultats au plus par recherche. Tout autre chemin ou
 * méthode rend 404 et reste visible dans `requetes`.
 * Appels INVENTÉS : numéros fictifs, aucun nom.
 */
export const JETON_HUBSPOT_FACTICE = 'k'.repeat(40);

type Filtre = { propertyName: string; operator: string; value?: string };
type Corps = { filterGroups: { filters: Filtre[] }[]; properties: string[]; limit: number; after?: string; sorts?: unknown[] };

export class HubspotFactice {
  readonly requetes: { url: URL; methode: string; corps: Corps | null }[] = [];
  appels: { id: string; properties: Record<string, string | null> }[] = [];
  readonly pannes: number[] = [];

  readonly fetch = async (entree: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof entree === 'string' ? entree : entree instanceof URL ? entree.href : entree.url);
    const methode = init?.method ?? 'GET';
    const corps = typeof init?.body === 'string' ? (JSON.parse(init.body) as Corps) : null;
    this.requetes.push({ url, methode, corps });
    const panne = this.pannes.shift();
    if (panne) return Response.json({ status: 'error' }, { status: panne });
    if (url.href !== 'https://api.hubapi.com/crm/v3/objects/calls/search' || methode !== 'POST' || !corps) {
      return Response.json({ status: 'error', message: 'not found' }, { status: 404 });
    }
    if (new Headers(init?.headers).get('authorization') !== `Bearer ${JETON_HUBSPOT_FACTICE}`) return Response.json({}, { status: 401 });

    const vrai = (f: Filtre, p: Record<string, string | null>) => {
      const v = p[f.propertyName] ?? null;
      if (f.operator === 'EQ') return v === f.value;
      const instant = (x: string) => (f.propertyName === 'hs_timestamp' ? Date.parse(x) : Number(x));
      if (f.operator === 'GTE') return v !== null && instant(v) >= Number(f.value);
      if (f.operator === 'LT') return v !== null && instant(v) < Number(f.value);
      throw new Error(`opérateur ${f.operator} non simulé`);
    };
    const retenus = this.appels
      .filter((a) => corps.filterGroups.some((g) => g.filters.every((f) => vrai(f, a.properties))))
      .sort((a, b) => Date.parse(a.properties.hs_timestamp!) - Date.parse(b.properties.hs_timestamp!));
    const debut = Number(corps.after ?? '0');
    const limite = Math.min(corps.limit, 200);
    const page = retenus.slice(debut, Math.min(debut + limite, 10_000));
    const suite = debut + limite < Math.min(retenus.length, 10_000) ? { paging: { next: { after: String(debut + limite) } } } : {};
    return Response.json({
      total: retenus.length,
      results: page.map((a) => ({ id: a.id, properties: Object.fromEntries(corps.properties.map((p) => [p, a.properties[p] ?? null])) })),
      ...suite,
    });
  };
}

export function appelHubspotFactice(p: {
  id: string;
  debut: string;
  libelle?: string;
  sens?: 'OUTBOUND' | 'INBOUND';
  proprietaire?: string | null;
  dureeMs?: number | null;
  numero?: string | null;
}): { id: string; properties: Record<string, string | null> } {
  return {
    id: p.id,
    properties: {
      hs_timestamp: new Date(p.debut).toISOString().replace('.000Z', 'Z'),
      hs_object_source_detail_1: p.libelle ?? 'Aircall for Calling & SMS',
      hs_call_direction: p.sens ?? 'OUTBOUND',
      hubspot_owner_id: p.proprietaire === undefined ? '9000001' : p.proprietaire,
      hs_call_duration: p.dureeMs === undefined ? '45000' : p.dureeMs === null ? null : String(p.dureeMs),
      hs_call_to_number: p.numero === undefined ? '+33 6 00 00 00 01' : p.numero,
      hs_call_body: 'NOTE-FACTICE',
    },
  };
}
