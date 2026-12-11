import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Route POST /api/alertes (appelée chaque heure à la minute 10 par pg_cron, ADR-003).
 * Le dépôt Supabase et le moteur sont remplacés ; la vraie validation de
 * l'environnement et du secret est gardée, avec des valeurs factices.
 */
const depotAlertes = { factice: 'depot-alertes' };
vi.mock('@/lib/alertes/depot-alertes-supabase', () => ({ creerDepotAlertesSupabase: () => depotAlertes }));
const executer = vi.fn();
vi.mock('@/lib/alertes/executer-alertes', () => ({ executerAlertes: executer }));

function requete(entetes: Record<string, string> = {}) {
  return new Request('http://localhost/api/alertes', { method: 'POST', headers: entetes });
}

describe('POST /api/alertes', () => {
  beforeEach(() => {
    executer.mockReset();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', CRON_SECRET_FACTICE);
    vi.stubEnv('SLACK_BOT_TOKEN', '');
    vi.stubEnv('SLACK_DESTINATAIRE_ID', '');
  });

  it('refuse un appel sans le secret (401) et n’évalue rien', async () => {
    const { POST } = await import('@/app/api/alertes/route');
    expect((await POST(requete())).status).toBe(401);
    expect((await POST(requete({ authorization: 'Bearer mauvais-secret' }))).status).toBe(401);
    expect(executer).not.toHaveBeenCalled();
  });

  it('variables Slack absentes : le moteur tourne avec Slack « non configuré » (noms des variables, jamais de valeur)', async () => {
    executer.mockResolvedValue({ statut: 'succes', executionId: 1 });
    const { POST } = await import('@/app/api/alertes/route');
    const reponse = await POST(requete({ authorization: `Bearer ${CRON_SECRET_FACTICE}` }));
    expect(reponse.status).toBe(200);
    // L'adresse du dashboard est l'origine de l'appel de pg_cron (secret Vault collecte_url_base) : lien du brief (C19).
    expect(executer).toHaveBeenCalledWith({ depot: depotAlertes, slack: { absentes: ['SLACK_BOT_TOKEN', 'SLACK_DESTINATAIRE_ID'] }, adresseDashboard: 'http://localhost' });
  });

  it('variables Slack présentes : une fonction d’envoi est passée au moteur', async () => {
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-jeton-factice');
    vi.stubEnv('SLACK_DESTINATAIRE_ID', 'UFACTICE01');
    executer.mockResolvedValue({ statut: 'succes', executionId: 2 });
    const { POST } = await import('@/app/api/alertes/route');
    await POST(requete({ authorization: `Bearer ${CRON_SECRET_FACTICE}` }));
    expect(typeof executer.mock.calls[0]![0].slack).toBe('function');
  });

  it('une erreur du moteur rend 500 avec son contexte, sans secret', async () => {
    executer.mockRejectedValue(new Error('alertes, exécution 3, évaluation des règles : panne factice'));
    const { POST } = await import('@/app/api/alertes/route');
    const reponse = await POST(requete({ authorization: `Bearer ${CRON_SECRET_FACTICE}` }));
    expect(reponse.status).toBe(500);
    const corps = JSON.stringify(await reponse.json());
    expect(corps).toContain('panne factice');
    expect(corps).not.toContain(CRON_SECRET_FACTICE);
  });
});
