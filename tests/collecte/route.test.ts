import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

import { DepotMemoire } from '../aide/depot-memoire';

/*
 * La route est un fil entre la requête HTTP, l'environnement et le dépôt
 * Supabase. On remplace le seul dépôt (aucune base réelle) et on garde la vraie
 * validation d'environnement, alimentée par des valeurs factices.
 */
const depot = new DepotMemoire();
vi.mock('@/lib/collecte/depot-supabase', () => ({ creerDepotSupabase: () => depot }));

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
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', SECRET);
  });

  it('refuse un appel sans CRON_SECRET (401)', async () => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete(), contexte('airtable'));
    expect(reponse.status).toBe(401);
    expect(depot.ouvertures).toEqual([]);
  });

  it('écrit une seule exécution pour un appel autorisé (200)', async () => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const reponse = await POST(requete({ authorization: `Bearer ${SECRET}` }), contexte('airtable'));
    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toEqual({ source: 'airtable', executionId: 1, statut: 'succes', lignes: 0 });
    expect(depot.ouvertures).toEqual(['airtable']);
    expect(depot.terminaisons).toHaveLength(1);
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
