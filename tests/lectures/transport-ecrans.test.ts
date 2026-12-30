import { describe, expect, it, vi } from 'vitest';

import { CLE_SECRETE_SUPABASE_FACTICE, CRON_SECRET_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

/* Lot 9.7b : une réponse perdue ne garde pas sa place dans la file des lectures, commune à toutes les pages. */
describe('transport des écrans', () => {
  it('une lecture sans réponse est abandonnée après 15 secondes, avec une erreur', async () => {
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_SECRET_KEY', CLE_SECRETE_SUPABASE_FACTICE);
    vi.stubEnv('CRON_SECRET', CRON_SECRET_FACTICE);
    vi.stubEnv('RECETTE_RPC_URL', '');
    const limite = new AbortController();
    const delais: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (delais.push(ms), limite.signal));
    vi.stubGlobal('fetch', (_u: unknown, o: RequestInit) => new Promise((_ok, refuser) => o.signal!.addEventListener('abort', () => refuser(new Error('délai dépassé')))));
    const { creerTransportEcrans } = await import('@/lib/supabase/transport-ecrans');
    const lecture = Promise.resolve(creerTransportEcrans()('ordre_personnes', {}));
    const issue = expect(lecture).rejects.toThrow('délai dépassé');
    setTimeout(() => limite.abort(), 20);
    await issue;
    expect(delais).toEqual([15_000]);
  });
});
