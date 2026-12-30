import 'next/dist/server/node-environment-baseline';

import { getRedirectUrl } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Lot 9.7b : plusieurs requêtes arrivées ensemble avec une session à renouveler (erreur 409 du 29/12/2026).
 * Vrai client @supabase/ssr et vrai proxy ; seul le réseau est remplacé, par un Supabase Auth factice qui,
 * comme le vrai, refuse par 409 une deuxième demande sur la même session pendant la première.
 */
const A = emailFactice('personne-a');
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
const utilisateur = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: A };
const jeton = (exp: number) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: utilisateur.id, email: A, exp, aud: 'authenticated', role: 'authenticated' })}.${Buffer.from('factice').toString('base64url')}`;
const session = (exp: number, renouvellement: string) => ({ access_token: jeton(exp), refresh_token: renouvellement, expires_at: exp, expires_in: 3600, token_type: 'bearer', user: utilisateur });
const secondes = () => Math.floor(Date.now() / 1000);

let magasin: NextRequest['cookies'];
vi.mock('next/headers', () => ({ cookies: async () => magasin }));

let demandes = 0;
let ensemble = 0;
let maxEnsemble = 0;
let refusAVenir = 0;
let refusDefinitif = false;
const json = (statut: number, corps: unknown) => new Response(JSON.stringify(corps), { status: statut, headers: { 'content-type': 'application/json' } });

async function reseau(entree: RequestInfo | URL): Promise<Response> {
  const url = String(entree instanceof Request ? entree.url : entree);
  if (url.includes('grant_type=refresh_token')) {
    demandes++;
    ensemble++;
    maxEnsemble = Math.max(maxEnsemble, ensemble);
    const refusee = ensemble > 1 || refusAVenir-- > 0;
    await new Promise((ok) => setTimeout(ok, 30));
    ensemble--;
    if (refusDefinitif) return json(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
    if (refusee) return json(409, { code: 409, error_code: 'conflict', msg: 'Too many concurrent token refresh requests on the same session' });
    return json(200, session(secondes() + 3600, `renouvele-${demandes}`));
  }
  if (url.includes('/auth/v1/user')) return json(200, utilisateur);
  return json(404, {});
}

let numero = 0;
/** Requête d'une page, avec une session expirée depuis une minute. */
function requete(page: string, renouvellement: string, exp = secondes() - 60): NextRequest {
  const nom = `sb-${new URL(URL_SUPABASE_FACTICE).hostname.split('.')[0]}-auth-token`;
  return new NextRequest(`https://exemple.test${page}`, { headers: { cookie: `${nom}=base64-${b64(session(exp, renouvellement))}` } });
}

beforeEach(() => {
  demandes = ensemble = maxEnsemble = refusAVenir = 0;
  refusDefinitif = false;
  numero++;
  vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
  vi.stubEnv('DASHBOARD_EMAILS', A);
  vi.stubGlobal('fetch', reseau);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PAGES = ['/', '/semaine', '/mois', '/historique', '/kpi', '/commerciaux', '/devis-clients', '/alertes', '/reglages', '/plus'];

describe('renouvellement de la session', () => {
  it('le Supabase factice refuse bien deux demandes à la fois (sans protection, erreur 409)', async () => {
    const seul = () => createServerClient(URL_SUPABASE_FACTICE, CLE_PUBLIABLE_SUPABASE_FACTICE, { cookies: { getAll: () => requete('/', 'sans-protection').cookies.getAll(), setAll: () => undefined } }).auth.getSession();
    const resultats = await Promise.all([seul(), seul(), seul()]);
    expect(maxEnsemble).toBe(3);
    expect(resultats.filter((r) => r.error !== null)).toHaveLength(2);
  });

  it('dix pages demandées ensemble avec la même session expirée : une seule demande, tout le monde reste connecté', async () => {
    const { proxy } = await import('@/proxy');
    const reponses = await Promise.all(PAGES.map((p) => proxy(requete(p, `partage-${numero}`))));
    expect(demandes).toBe(1);
    expect(reponses.map((r) => getRedirectUrl(r))).toEqual(PAGES.map(() => null));
    // Chaque réponse porte la même nouvelle session.
    const ecrites = reponses.map((r) => r.cookies.getAll().filter((c) => c.value !== '').map((c) => c.value).join());
    expect(ecrites[0]).not.toBe('');
    expect(new Set(ecrites).size).toBe(1);
  });

  it('une requête partie avec l’ancien cookie juste après n’en refait pas', async () => {
    const { proxy } = await import('@/proxy');
    await proxy(requete('/', `tardive-${numero}`));
    expect(getRedirectUrl(await proxy(requete('/mois', `tardive-${numero}`)))).toBeNull();
    expect(demandes).toBe(1);
  });

  it('refus 409 venu d’un autre serveur : redemandé un peu plus tard, jamais deux à la fois, sans déconnecter', async () => {
    refusAVenir = 2;
    const { proxy } = await import('@/proxy');
    const reponses = await Promise.all([proxy(requete('/', `conflit-${numero}`)), proxy(requete('/mois', `conflit-${numero}`))]);
    expect(reponses.map((r) => getRedirectUrl(r))).toEqual([null, null]);
    expect(demandes).toBe(3);
    expect(maxEnsemble).toBe(1);
  });

  it('session vraiment terminée : connexion demandée, et l’échec n’est pas retenu', async () => {
    refusDefinitif = true;
    const { proxy } = await import('@/proxy');
    expect(getRedirectUrl(await proxy(requete('/', `finie-${numero}`)))).toBe('https://exemple.test/connexion');
    refusDefinitif = false;
    expect(getRedirectUrl(await proxy(requete('/', `finie-${numero}`)))).toBeNull();
  });

  it('deux sessions différentes ne partagent rien', async () => {
    const { proxy } = await import('@/proxy');
    await proxy(requete('/', `une-${numero}`));
    await proxy(requete('/', `autre-${numero}`));
    expect(demandes).toBe(2);
  });

  it('une page ne renouvelle jamais elle-même : seul le proxy le fait', async () => {
    magasin = requete('/', `page-${numero}`).cookies;
    const { creerClientAuthLecture } = await import('@/lib/acces/client-auth');
    const { emailDeSession } = await import('@/lib/acces/session');
    const client = await creerClientAuthLecture({ supabaseUrl: URL_SUPABASE_FACTICE, supabasePublishableKey: CLE_PUBLIABLE_SUPABASE_FACTICE });
    expect(await emailDeSession(client)).toBeNull();
    expect(demandes).toBe(0);
  });

  it('la réponse qui porte une nouvelle session, comme une redirection, n’est jamais gardée par un cache partagé', async () => {
    const { proxy } = await import('@/proxy');
    expect((await proxy(requete('/', `entete-${numero}`))).headers.get('cache-control')).toMatch(/private.*no-store/);
    expect((await proxy(new NextRequest('https://exemple.test/'))).headers.get('cache-control')).toMatch(/private.*no-store/);
  });
});
