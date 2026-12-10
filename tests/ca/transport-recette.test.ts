import { describe, expect, it, vi } from 'vitest';

import { transportRecette } from '@/lib/ca/transport-recette';

describe('transportRecette : base de recette locale (jamais en production)', () => {
  it('est absent sans RECETTE_RPC_URL', () => {
    expect(transportRecette({ NODE_ENV: 'development' })).toBeNull();
  });

  it('est refusé en production, même si la variable est posée', () => {
    expect(() => transportRecette({ NODE_ENV: 'production', RECETTE_RPC_URL: 'http://127.0.0.1:54400' })).toThrow(
      /RECETTE_RPC_URL interdite en production/,
    );
  });

  it('n’accepte qu’une adresse locale', () => {
    expect(() => transportRecette({ NODE_ENV: 'development', RECETTE_RPC_URL: 'https://exemple.invalid' })).toThrow(
      /RECETTE_RPC_URL : adresse locale attendue/,
    );
  });

  it('appelle POST <url>/rpc/<fonction> avec les arguments nommés, comme PostgREST', async () => {
    const fetch = vi.fn(async () => Response.json([{ jour: '2026-11-23' }]));
    const rpc = transportRecette({ NODE_ENV: 'development', RECETTE_RPC_URL: 'http://127.0.0.1:54400' }, fetch)!;
    expect(await rpc('ca_jour', { p_jour: '2026-11-23' })).toEqual([{ jour: '2026-11-23' }]);
    expect(fetch).toHaveBeenCalledWith(new URL('http://127.0.0.1:54400/rpc/ca_jour'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"p_jour":"2026-11-23"}',
      cache: 'no-store',
    });
  });

  it('remonte une réponse en erreur avec son statut', async () => {
    const fetch = vi.fn(async () => new Response('fonction inconnue', { status: 400 }));
    const rpc = transportRecette({ NODE_ENV: 'development', RECETTE_RPC_URL: 'http://127.0.0.1:54400' }, fetch)!;
    await expect(rpc('ca_jour', {})).rejects.toThrow('base de recette : réponse 400');
  });
});
