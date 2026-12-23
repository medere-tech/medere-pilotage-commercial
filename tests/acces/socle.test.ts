import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';

import { NextRequest } from 'next/server';
import { getRedirectUrl, unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import nextConfig from '../../next.config';
import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/* Lot 9.1b : icônes servies sans session ; la page Plus et la pastille d'alertes restent derrière exigerAcces(). */
const A = emailFactice('personne-a');
let claims: Record<string, unknown> | null = null;
vi.mock('@/lib/acces/client-auth', () => {
  const auth = { getClaims: async () => ({ data: claims ? { claims } : null, error: null }), signOut: async () => ({ error: null }) };
  return { creerClientAuth: () => ({ auth }), creerClientAuthLecture: async () => ({ auth }) };
});
class Redirection extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (chemin: string) => {
    throw new Redirection(chemin);
  },
}));
const lectures = vi.fn();
vi.mock('@/lib/aujourdhui/lecteur-supabase', () => ({
  creerLecteurAujourdhuiSupabase: () => {
    lectures();
    return { nbAlertes: async () => 3, fraicheur: async () => [] };
  },
}));

const { config, proxy } = await import('@/proxy');
const correspond = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig, url });

beforeEach(() => {
  claims = null;
  lectures.mockClear();
  vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
  vi.stubEnv('DASHBOARD_EMAILS', A);
});

describe('icônes : jamais redirigées vers la connexion', () => {
  it.each(['/icon.png', '/apple-icon.png', '/favicon.ico', '/_next/static/media/logo-medere.png', '/_next/static/media/aileron-400.woff2'])('%s', (url) => {
    expect(correspond(url)).toBe(false);
  });

  it.each(['/icon.png/semaine', '/icon.pngx', '/mon-icon.png', '/iconXpng', '/apple-icon.png/x', '/apple-iconXpng', '/plus', '/plus?x=1'])('%s passe par le proxy (exclusion exacte)', (url) => {
    expect(correspond(url)).toBe(true);
  });

  it('les fichiers existent et sont légers', () => {
    for (const f of ['src/app/icon.png', 'src/app/apple-icon.png', 'src/app/_marque/logo-medere.png']) expect(statSync(f).size, f).toBeLessThan(20_000);
  });
});

describe('page Plus', () => {
  const rendre = async () => (await import('@/app/plus/page')).default();
  it('sans session : le proxy et la page redirigent, rien n’est lu', async () => {
    expect(getRedirectUrl(await proxy(new NextRequest('https://exemple.test/plus')))).toBe('https://exemple.test/connexion');
    await expect(rendre()).rejects.toThrow('/connexion');
    expect(lectures).not.toHaveBeenCalled();
  });
  it('email hors liste : refusé, rien n’est lu', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    await expect(rendre()).rejects.toThrow('/connexion?motif=refuse');
    expect(lectures).not.toHaveBeenCalled();
  });
  it('personne autorisée : la page lit ses données', async () => {
    claims = { email: A };
    await rendre();
    expect(lectures).toHaveBeenCalled();
  });
});

describe('pastille du menu', () => {
  it('sans session autorisée, elle ne lit rien', async () => {
    const { nbAlertesDuJour } = await import('@/app/_composants/alertes-du-jour');
    await expect(nbAlertesDuJour()).rejects.toThrow('/connexion');
    expect(lectures).not.toHaveBeenCalled();
    claims = { email: A };
    expect(await nbAlertesDuJour()).toBe(3);
  });
});

describe('aucun appel à un tiers', () => {
  const sources = (dossier: string): string[] =>
    readdirSync(dossier, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dossier}/${e.name}`) : /\.(tsx?|css)$/.test(e.name) ? [`${dossier}/${e.name}`] : []));
  it('polices locales, avec leurs licences ; aucune adresse externe chargée par les pages', () => {
    for (const f of ['LICENCE-Aileron-CC0.txt', 'LICENCE-DM-Serif-Text-OFL.txt']) expect(existsSync(`src/app/_polices/${f}`)).toBe(true);
    const tiers = sources('src/app').filter((f) => /next\/font\/google|fonts\.g|@import|url\(['"]?https?:|<(?:script|img|link)[^>]+https?:/.test(readFileSync(f, 'utf8')));
    expect(tiers).toEqual([]);
  });
});
