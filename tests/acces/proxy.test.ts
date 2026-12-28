import { NextRequest } from 'next/server';
import { getRedirectUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import nextConfig from '../../next.config';
import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Proxy (Next.js 16 : `proxy.ts`, ex-`middleware`, docs node_modules/next/dist/docs/app/
 * api-reference/file-conventions/proxy.md:11). Redirection rapide vers la connexion et
 * rafraîchissement du jeton ; le contrôle qui fait foi reste exigerAcces() dans chaque
 * page et action. Les routes de pg_cron n'y passent jamais : CRON_SECRET seul.
 */
const A = emailFactice('personne-a');
let claims: Record<string, unknown> | null = null;
const signOut = vi.fn(async () => ({ error: null }));
vi.mock('@/lib/acces/client-auth', () => ({
  creerClientAuth: () => ({ auth: { getClaims: async () => ({ data: claims ? { claims } : null, error: null }), signOut } }),
}));

const { config, proxy } = await import('@/proxy');

function correspond(url: string): boolean {
  return unstable_doesMiddlewareMatch({ config, nextConfig, url });
}

describe('chemins pris par le proxy', () => {
  it.each(['/', '/semaine', '/mois', '/historique', '/devis-clients', '/kpi', '/commerciaux', '/alertes', '/reglages', '/connexion', '/auth/confirm'])('%s', (url) => {
    expect(correspond(url)).toBe(true);
  });

  it.each(['/api/collecte/airtable', '/api/collecte/flunter', '/api/collecte/aircall', '/api/alertes', '/api/controle-brief', '/_next/static/chunks/app.js', '/favicon.ico'])(
    '%s n’y passe pas (pg_cron : CRON_SECRET seul, sans session ; fichiers statiques)',
    (url) => {
      expect(correspond(url)).toBe(false);
    },
  );

  it('une route voisine d’une route pg_cron y passe (exclusion exacte, pas par préfixe)', () => {
    expect(correspond('/api/alertes-test')).toBe(true);
    expect(correspond('/api/controle-brief-test')).toBe(true);
    expect(correspond('/api/collecteur')).toBe(true);
  });
});

describe('proxy', () => {
  beforeEach(() => {
    claims = null;
    signOut.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it('sans session : chaque page redirige vers la connexion', async () => {
    for (const page of ['/', '/semaine', '/mois', '/historique', '/devis-clients', '/kpi', '/commerciaux', '/alertes', '/reglages']) {
      const reponse = await proxy(new NextRequest(`https://exemple.test${page}?jour=2026-12-16`));
      expect(getRedirectUrl(reponse), page).toBe('https://exemple.test/connexion');
    }
  });

  it('sans session : la page de connexion et la confirmation du lien restent accessibles', async () => {
    for (const page of ['/connexion', '/auth/confirm']) {
      expect(getRedirectUrl(await proxy(new NextRequest(`https://exemple.test${page}`)))).toBeNull();
    }
  });

  it('session autorisée : la page est servie', async () => {
    claims = { email: A };
    expect(getRedirectUrl(await proxy(new NextRequest('https://exemple.test/semaine')))).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('session valide d’un email hors liste : session fermée et redirection', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    const reponse = await proxy(new NextRequest('https://exemple.test/semaine'));
    expect(getRedirectUrl(reponse)).toBe('https://exemple.test/connexion?motif=refuse');
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('configuration absente : redirection (fail-closed)', async () => {
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    claims = { email: A };
    expect(getRedirectUrl(await proxy(new NextRequest('https://exemple.test/semaine')))).toBe('https://exemple.test/connexion?motif=indisponible');
  });
});
