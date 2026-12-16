import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { executerRepriseHubspotAircall, LIBELLES_SOURCE_AIRCALL } from '@/lib/collecte/appels/hubspot-aircall';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, insererCommerciauxAppels, viderAppels } from '../aide/donnees-appels';
import { creerDepotAppelsPglite, creerDepotCollectesPglite } from '../aide/depots-pglite';
import { appelHubspotFactice, HubspotFactice, JETON_HUBSPOT_FACTICE } from '../aide/hubspot-factice';

/*
 * Reprise UNIQUE de l'historique Aircall depuis HubSpot (D2), lancée à la main :
 * idempotente, appels sortants seulement, et seulement AVANT le premier appel
 * collecté par l'API Aircall (« bascule »), pour ne jamais lire deux fois un appel.
 */
const SECRET = 's'.repeat(48);
const MAINTENANT = '2026-12-10T10:00:00Z';

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderAppels(base);
  await base.exec('delete from collect_runs');
  await insererCommerciauxAppels(base);
});

function reprendre(api: HubspotFactice, depuis = '2026-06-01') {
  const horloge = () => new Date(MAINTENANT);
  return executerRepriseHubspotAircall({
    depotCollectes: creerDepotCollectesPglite(base, horloge),
    depot: creerDepotAppelsPglite(base, horloge),
    jeton: JETON_HUBSPOT_FACTICE,
    secretHachage: SECRET,
    depuis: new Date(`${depuis}T00:00:00Z`),
    fetch: api.fetch,
    attendre: async () => {},
  });
}

async function compte(): Promise<number> {
  const { rows } = await base.query<{ n: number }>('select count(*)::int as n from hubspot_aircall_calls');
  return rows[0]!.n;
}

describe('reprise de l’historique Aircall depuis HubSpot (D2)', () => {
  it('les trois libellés de source Aircall relevés au lot 0 (docs/donnees.md), et eux seuls', () => {
    expect(LIBELLES_SOURCE_AIRCALL).toEqual([
      'Aircall for Calling & SMS',
      'Aircall : AI-powered calling and SMS, built for HubSpot.',
      'Aircall : AI-powered calling and SMS',
    ]);
  });

  it('refuse de tourner tant que l’API Aircall n’a rien collecté : la bascule serait inconnue (fail-closed)', async () => {
    const api = new HubspotFactice();
    await expect(reprendre(api)).rejects.toThrow(
      'reprise hubspot (aircall) : aucun appel collecté par l’API Aircall, date de bascule inconnue : reprise refusée (lancer d’abord la collecte Aircall)',
    );
    expect(api.requetes).toEqual([]);
  });

  it('reprend les sortants Aircall de HubSpot avant la bascule seulement, numéros hachés, et journalise une exécution « hubspot »', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-10T08:00:00Z', conversation: 30 });
    const api = new HubspotFactice();
    api.appels = [
      appelHubspotFactice({ id: 'hs-1', debut: '2026-06-03T08:00:00Z', numero: '+33 6 12 34 56 78' }),
      appelHubspotFactice({ id: 'hs-2', debut: '2026-06-04T08:00:00Z', libelle: 'Aircall : AI-powered calling and SMS' }),
      appelHubspotFactice({ id: 'hs-entrant', debut: '2026-06-04T09:00:00Z', sens: 'INBOUND' }),
      appelHubspotFactice({ id: 'hs-flunter', debut: '2026-06-04T09:30:00Z', libelle: 'Flunter' }),
      appelHubspotFactice({ id: 'hs-apres-bascule', debut: '2026-06-10T09:00:00Z' }),
    ];
    const resultat = await reprendre(api);
    expect(resultat).toMatchObject({ statut: 'succes', lignes: 2 });
    const { rows } = await base.query<{ id: string; numero_hache: string }>('select hubspot_call_id as id, numero_hache from hubspot_aircall_calls order by 1');
    expect(rows.map((r) => r.id)).toEqual(['hs-1', 'hs-2']);
    expect(rows[0]!.numero_hache).toMatch(/^[0-9a-f]{64}$/);
    const { rows: runs } = await base.query<{ source: string; status: string; mode: string; row_count: number }>('select source, status, mode, row_count from collect_runs');
    expect(runs).toEqual([{ source: 'hubspot', status: 'succes', mode: 'complete', row_count: 2 }]);
    // Lecture seule : uniquement la recherche d'appels, en POST (endpoint de lecture HubSpot).
    for (const r of api.requetes) expect(`${r.methode} ${r.url.href}`).toBe('POST https://api.hubapi.com/crm/v3/objects/calls/search');
    for (const r of api.requetes) expect(r.corps!.properties).not.toContain('hs_call_body');
  });

  it('découpe par jour (10 000 résultats au plus par recherche) et s’arrête à la bascule', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-03T12:00:00Z', conversation: 30 });
    const api = new HubspotFactice();
    await reprendre(api);
    const tranches = api.requetes.map((r) => r.corps!.filterGroups[0]!.filters.filter((f) => f.propertyName === 'hs_timestamp').map((f) => Number(f.value)));
    expect(tranches).toHaveLength(3); // 01/06, 02/06, puis le 03/06 jusqu'à la bascule
    expect(tranches.at(-1)![1]).toBe(Date.parse('2026-06-03T12:00:00Z'));
    for (const [de, a] of tranches) expect(a! - de!).toBeLessThanOrEqual(86_400_000);
  });

  it('C25 : appels d’un propriétaire sans commercial actif (ancien, inconnu, absent) ni stockés ni comptés', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-10T08:00:00Z', conversation: 30 });
    const api = new HubspotFactice();
    api.appels = [
      appelHubspotFactice({ id: 'hs-a', debut: '2026-06-03T08:00:00Z' }),
      appelHubspotFactice({ id: 'hs-ancien', debut: '2026-06-03T09:00:00Z', proprietaire: '9000009' }),
      appelHubspotFactice({ id: 'hs-inconnu', debut: '2026-06-03T10:00:00Z', proprietaire: '8888888' }),
      appelHubspotFactice({ id: 'hs-sans', debut: '2026-06-03T11:00:00Z', proprietaire: null }),
    ];
    expect(await reprendre(api)).toMatchObject({ statut: 'succes', lignes: 1 });
    const { rows } = await base.query<{ id: string }>('select hubspot_call_id as id from hubspot_aircall_calls');
    expect(rows).toEqual([{ id: 'hs-a' }]);
  });

  it('est idempotente : relancée, elle ne crée aucun doublon', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-10T08:00:00Z', conversation: 30 });
    const api = new HubspotFactice();
    api.appels = [appelHubspotFactice({ id: 'hs-1', debut: '2026-06-03T08:00:00Z' }), appelHubspotFactice({ id: 'hs-2', debut: '2026-06-04T08:00:00Z' })];
    await reprendre(api);
    await reprendre(api);
    expect(await compte()).toBe(2);
  });

  it.each([
    ['millisecondes', '1780473600000'],
    ['jour/mois', '03/06/2026 08:00:00'],
    ['sans fuseau', '2026-06-03T08:00:00'],
  ])('refuse un horodatage HubSpot hors ISO 8601 UTC (%s)', async (_cas, horodatage) => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-10T08:00:00Z', conversation: 30 });
    const api = new HubspotFactice();
    const appel = appelHubspotFactice({ id: 'hs-date', debut: '2026-06-03T08:00:00Z' });
    api.appels = [appel];
    // Le simulateur filtre sur la vraie date ; on remplace la valeur rendue après coup.
    const rendu = api.fetch;
    api.appels = [appel];
    const fetchAltere = async (u: string | URL | Request, init?: RequestInit) => {
      const r = await rendu(u, init);
      const j = (await r.json()) as { results?: { properties: Record<string, string> }[] };
      for (const x of j.results ?? []) x.properties.hs_timestamp = horodatage;
      return Response.json(j);
    };
    const horloge = () => new Date(MAINTENANT);
    await expect(
      executerRepriseHubspotAircall({
        depotCollectes: creerDepotCollectesPglite(base, horloge),
        depot: creerDepotAppelsPglite(base, horloge),
        jeton: JETON_HUBSPOT_FACTICE,
        secretHachage: SECRET,
        depuis: new Date('2026-06-01T00:00:00Z'),
        fetch: fetchAltere,
        attendre: async () => {},
      }),
    ).rejects.toThrow(/HubSpot, appel hs-date : hs_timestamp invalide$/);
  });

  it('un appel HubSpot invalide arrête tout, avec son identifiant, sans numéro, et l’exécution finit en échec', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-06-10T08:00:00Z', conversation: 30 });
    const api = new HubspotFactice();
    api.appels = [{ ...appelHubspotFactice({ id: 'hs-mauvais', debut: '2026-06-03T08:00:00Z', numero: '+33 6 12 34 56 78' }), properties: { ...appelHubspotFactice({ id: 'x', debut: '2026-06-03T08:00:00Z' }).properties, hs_call_duration: 'longue' } }];
    const erreur = (await reprendre(api).catch((e: Error) => e)) as Error;
    expect(erreur.message).toMatch(/^reprise hubspot \(aircall\), exécution \d+, lecture des appels : HubSpot, appel hs-mauvais : hs_call_duration invalide$/);
    expect(erreur.message).not.toContain('612');
    expect(await compte()).toBe(0);
  });
});
