import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Lot 7 : les routes appelées par pg_cron restent protégées par CRON_SECRET seul, sans
 * session ni liste DASHBOARD_EMAILS ni clé publiable (ADR-003, ADR-004 amendée).
 */
vi.mock('@/lib/collecte/depot-supabase', () => ({ creerDepotSupabase: () => ({ factice: 'depot' }) }));
vi.mock('@/lib/collecte/airtable/collecte-airtable', () => ({
  executerCollecteAirtable: async () => ({ statut: 'succes', executionId: 1, mode: 'horaire', lignes: 0, avertissement: null }),
  hacheurClientsDepuisEnv: () => () => 'hachage',
}));
vi.mock('@/lib/alertes/depot-alertes-supabase', () => ({ creerDepotAlertesSupabase: () => ({ factice: 'depot-alertes' }) }));
vi.mock('@/lib/alertes/executer-alertes', () => ({ executerAlertes: async () => ({ statut: 'succes', executionId: 2 }) }));
const lectureSession = vi.fn();
vi.mock('@/lib/acces/client-auth', () => ({ creerClientAuth: lectureSession, creerClientAuthLecture: lectureSession, creerClientAuthEcriture: lectureSession }));

function requete(url: string, entetes: Record<string, string> = {}) {
  return new Request(url, { method: 'POST', headers: entetes });
}

describe('routes de pg_cron, sans session', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', CRON_SECRET_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', '');
    vi.stubEnv('DASHBOARD_EMAILS', '');
  });

  it('POST /api/collecte/[source] marche avec le secret et refuse sans', async () => {
    const { POST } = await import('@/app/api/collecte/[source]/route');
    const contexte = { params: Promise.resolve({ source: 'airtable' }) };
    expect((await POST(requete('http://localhost/api/collecte/airtable', { authorization: `Bearer ${CRON_SECRET_FACTICE}` }), contexte)).status).toBe(200);
    expect((await POST(requete('http://localhost/api/collecte/airtable'), { params: Promise.resolve({ source: 'airtable' }) })).status).toBe(401);
  });

  it('POST /api/alertes marche avec le secret et refuse sans', async () => {
    const { POST } = await import('@/app/api/alertes/route');
    expect((await POST(requete('http://localhost/api/alertes', { authorization: `Bearer ${CRON_SECRET_FACTICE}` }))).status).toBe(200);
    expect((await POST(requete('http://localhost/api/alertes'))).status).toBe(401);
  });

  it('aucune des deux routes ne lit de session', () => {
    expect(lectureSession).not.toHaveBeenCalled();
  });
});
