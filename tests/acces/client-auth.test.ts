import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, CLE_SECRETE_SUPABASE_FACTICE, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Client d'authentification (Supabase Auth, @supabase/ssr) : clé publiable, côté serveur
 * seulement ; cookies de session httpOnly, secure, sameSite lax (lot 7). Par défaut,
 * @supabase/ssr 0.12.7 pose httpOnly: false et maxAge de 400 jours
 * (node_modules/@supabase/ssr/dist/main/utils/constants.js:6-10) : on les remplace.
 */
const createServerClient = vi.fn<(...args: unknown[]) => unknown>(() => ({ factice: 'client' }));
vi.mock('@supabase/ssr', () => ({ createServerClient }));

describe('environnement de l’authentification', () => {
  it('exige SUPABASE_URL et la clé publiable au format sb_publishable_, sans jamais citer la valeur', async () => {
    const { lireEnvironnementAuth } = await import('@/lib/env/serveur');
    expect(lireEnvironnementAuth({ SUPABASE_URL: URL_SUPABASE_FACTICE, SUPABASE_PUBLISHABLE_KEY: CLE_PUBLIABLE_SUPABASE_FACTICE })).toEqual({
      supabaseUrl: URL_SUPABASE_FACTICE,
      supabasePublishableKey: CLE_PUBLIABLE_SUPABASE_FACTICE,
    });
    expect(() => lireEnvironnementAuth({ SUPABASE_URL: URL_SUPABASE_FACTICE })).toThrow('SUPABASE_PUBLISHABLE_KEY absente ou vide');
    // La clé secrète ne sert jamais à l'authentification des personnes.
    let message = '';
    try {
      lireEnvironnementAuth({ SUPABASE_URL: URL_SUPABASE_FACTICE, SUPABASE_PUBLISHABLE_KEY: CLE_SECRETE_SUPABASE_FACTICE });
    } catch (erreur) {
      message = (erreur as Error).message;
    }
    expect(message).toContain('sb_publishable_');
    expect(message).not.toContain(CLE_SECRETE_SUPABASE_FACTICE);
    expect(() => lireEnvironnementAuth({ SUPABASE_URL: 'http://projet-factice.supabase.co', SUPABASE_PUBLISHABLE_KEY: CLE_PUBLIABLE_SUPABASE_FACTICE })).toThrow('https exigé');
  });
});

describe('client d’authentification', () => {
  beforeEach(() => createServerClient.mockClear());

  it('pose des cookies de session httpOnly, secure, sameSite lax, sur tout le site, 7 jours', async () => {
    const { OPTIONS_COOKIES_SESSION } = await import('@/lib/acces/client-auth');
    expect(OPTIONS_COOKIES_SESSION).toEqual({ path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 });
  });

  it('crée le client @supabase/ssr avec la clé publiable et ces options de cookies', async () => {
    const { creerClientAuth, OPTIONS_COOKIES_SESSION } = await import('@/lib/acces/client-auth');
    const cookies = { getAll: () => [], setAll: () => undefined };
    creerClientAuth({ supabaseUrl: URL_SUPABASE_FACTICE, supabasePublishableKey: CLE_PUBLIABLE_SUPABASE_FACTICE }, cookies);
    expect(createServerClient).toHaveBeenCalledTimes(1);
    const [url, cle, options] = createServerClient.mock.calls[0] as [string, string, { cookieOptions: unknown; cookies: unknown }];
    expect(url).toBe(URL_SUPABASE_FACTICE);
    expect(cle).toBe(CLE_PUBLIABLE_SUPABASE_FACTICE);
    expect(options.cookieOptions).toEqual(OPTIONS_COOKIES_SESSION);
    expect(options.cookies).toBe(cookies);
  });
});
