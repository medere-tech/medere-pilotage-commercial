import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

/* Lot 9.5 : POST /api/controle-brief, appelée par pg_cron à 10 h 30. Dépôt et contrôle remplacés, secret réel vérifié. */
const depot = { factice: 'depot-controle' };
vi.mock('@/lib/alertes/depot-controle-brief-supabase', () => ({ creerDepotControleBriefSupabase: () => depot }));
const executer = vi.fn();
vi.mock('@/lib/alertes/controle-brief', () => ({ executerControleBrief: executer }));
const envoiSlack = vi.fn(() => async () => undefined);
vi.mock('@/lib/alertes/slack', () => ({ creerEnvoiSlack: envoiSlack }));

async function appeler(secret?: string): Promise<Response> {
  const { POST } = await import('@/app/api/controle-brief/route');
  return POST(new Request('http://localhost/api/controle-brief', { method: 'POST', headers: secret ? { authorization: `Bearer ${secret}` } : {} }));
}

describe('POST /api/controle-brief', () => {
  beforeEach(() => {
    executer.mockReset().mockResolvedValue({ resultat: 'parti' });
    envoiSlack.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', CRON_SECRET_FACTICE);
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-jeton-factice');
    vi.stubEnv('SLACK_DESTINATAIRE_ID', 'UFACTICE01');
    vi.stubEnv('SLACK_SUPERVISION_ID', '');
  });

  it('refuse un appel sans le secret (401) et ne contrôle rien', async () => {
    expect((await appeler()).status).toBe(401);
    expect((await appeler('mauvais-secret')).status).toBe(401);
    expect(executer).not.toHaveBeenCalled();
  });

  it('secret de supervision absent : contrôle lancé « non configuré », aucun envoi préparé vers une autre personne', async () => {
    expect((await appeler(CRON_SECRET_FACTICE)).status).toBe(200);
    expect(executer).toHaveBeenCalledWith({ depot, slack: { absentes: ['SLACK_SUPERVISION_ID'] } });
    expect(envoiSlack).not.toHaveBeenCalled();
  });

  it('secret présent : l’envoi vise le destinataire de supervision', async () => {
    vi.stubEnv('SLACK_SUPERVISION_ID', 'UFACTICE02');
    await appeler(CRON_SECRET_FACTICE);
    expect(envoiSlack).toHaveBeenCalledWith({ jeton: 'xoxb-jeton-factice', destinataire: 'UFACTICE02' });
  });

  it('une erreur rend 500 avec son contexte, sans secret', async () => {
    executer.mockRejectedValue(new Error('contrôle du brief : panne factice'));
    const reponse = await appeler(CRON_SECRET_FACTICE);
    expect(reponse.status).toBe(500);
    const corps = await reponse.text();
    expect(corps).toContain('panne factice');
    expect(corps).not.toContain(CRON_SECRET_FACTICE);
  });
});
