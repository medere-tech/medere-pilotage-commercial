import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

import { DepotMemoire } from '../aide/depot-memoire';

/*
 * La route est un fil entre la requête HTTP, l'environnement et les dépôts
 * Supabase. On remplace les seuls dépôts et la collecte Airtable (aucune base ni
 * source réelle), et on garde la vraie validation d'environnement, alimentée par
 * des valeurs factices.
 */
const depot = new DepotMemoire();
vi.mock('@/lib/collecte/depot-supabase', () => ({ creerDepotSupabase: () => depot }));
const depotAirtable = { factice: 'depot-airtable' };
vi.mock('@/lib/collecte/airtable/depot-airtable-supabase', () => ({ creerDepotAirtableSupabase: () => depotAirtable }));
const collecteAirtable = vi.fn();
vi.mock('@/lib/collecte/airtable/collecte-airtable', () => ({ executerCollecteAirtable: collecteAirtable }));

const SECRET = CRON_SECRET_FACTICE;

function requete(entetes: Record<string, string> = {}) {
  return new Request('http://localhost/api/collecte/airtable', { method: 'POST', headers: entetes });
}

function contexte(source: string) {
  return { params: Promise.resolve({ source }) };
}

describe('POST /api/collecte/[source]', () => {
  beforeEach(() => {
    depot.ouvertures.length = 0;
    depot.terminaisons.length = 0;
    collecteAirtable.mockReset();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('AIRTABLE_TOKEN', 'jeton-airtable-factice');
  });

  it('refuse un appel sans CRON_SECRET (401) et ne lance aucune collecte', async () => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete(), contexte('airtable'));
    expect(reponse.status).toBe(401);
    expect(depot.ouvertures).toEqual([]);
    expect(collecteAirtable).not.toHaveBeenCalled();
  });

  it('écrit une seule exécution pour une source encore vide (aircall, 200)', async () => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('aircall'));
    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({ source: 'aircall', executionId: 1, statut: 'succes', lignes: 0 });
    expect(depot.ouvertures).toEqual(['aircall']);
    expect(depot.terminaisons).toHaveLength(1);
  });

  it('lance la collecte Airtable avec le journal, le dépôt Airtable et le jeton lu à la demande', async () => {
    collecteAirtable.mockResolvedValue({ executionId: 5, mode: 'complete', lignes: 8400, avertissement: null });
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('airtable'));
    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({ source: 'airtable', executionId: 5, statut: 'succes', mode: 'complete', lignes: 8400, avertissement: null });
    const arguments_ = collecteAirtable.mock.calls[0]![0] as { depotCollectes: unknown; creerDepot: () => unknown; lireJeton: () => string };
    expect(arguments_.depotCollectes).toBe(depot);
    expect(arguments_.creerDepot()).toBe(depotAirtable);
    expect(arguments_.lireJeton()).toBe('jeton-airtable-factice');
  });

  it('déclare une durée maximale de 300 s, plafond de Vercel Hobby', async () => {
    const route = await import('@/app/api/collecte/[source]/route');
    expect(route.maxDuration).toBe(300);
  });

  it('refuse (500, sans détail de valeur) si l’environnement serveur est invalide, sans rien écrire', async () => {
    vi.stubEnv('CRON_SECRET', 'trop-court');
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: 'Bearer trop-court' }), contexte('airtable'));
    expect(reponse.status).toBe(500);
    expect(JSON.stringify(await reponse.json())).not.toContain('trop-court');
    expect(depot.ouvertures).toEqual([]);
  });
});
