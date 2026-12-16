import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * Contrôle d'accès côté serveur, appelé en tête de chaque page et de chaque action
 * (lot 7). La session est lue par getClaims() (doc Supabase « Setting up Server-Side
 * Auth for Next.js » : « Always use supabase.auth.getClaims() to protect pages »). La
 * liste DASHBOARD_EMAILS est relue à chaque appel.
 */
const A = emailFactice('personne-a');
const B = emailFactice('personne-b');

let claims: Record<string, unknown> | null = null;
const signOut = vi.fn(async () => ({ error: null }));
vi.mock('@/lib/acces/client-auth', () => ({
  creerClientAuthLecture: async () => ({ auth: { getClaims: async () => ({ data: claims ? { claims } : null, error: null }), signOut } }),
}));
class Redirection extends Error {}
const redirect = vi.fn((chemin: string) => {
  throw new Redirection(chemin);
});
vi.mock('next/navigation', () => ({ redirect }));

async function cheminDeRedirection(): Promise<string | null> {
  const { exigerAcces } = await import('@/lib/acces/garde');
  try {
    await exigerAcces();
    return null;
  } catch (erreur) {
    if (erreur instanceof Redirection) return erreur.message;
    throw erreur;
  }
}

describe('exigerAcces', () => {
  beforeEach(() => {
    claims = null;
    redirect.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', `${A},${B}`);
  });

  it('sans session : redirige vers la page de connexion', async () => {
    expect(await cheminDeRedirection()).toBe('/connexion');
  });

  it('session d’une personne autorisée : rend son email, sans redirection', async () => {
    claims = { email: A };
    const { exigerAcces } = await import('@/lib/acces/garde');
    expect(await exigerAcces()).toBe(A);
    expect(redirect).not.toHaveBeenCalled();
  });

  it('session valide d’un email du domaine hors liste : refusée', async () => {
    claims = { email: emailFactice('personne-hors-liste') };
    expect(await cheminDeRedirection()).toBe('/connexion?motif=refuse');
  });

  it('session valide d’un email de la liste mais d’un autre domaine : refusée', async () => {
    const autre = emailFactice('personne-a', 'autre-domaine.example');
    vi.stubEnv('DASHBOARD_EMAILS', `${A},${autre}`);
    claims = { email: autre };
    expect(await cheminDeRedirection()).toBe('/connexion?motif=refuse');
  });

  it('email retiré de la liste, session encore valide : refusé dès la requête suivante', async () => {
    claims = { email: B };
    expect(await cheminDeRedirection()).toBeNull();
    vi.stubEnv('DASHBOARD_EMAILS', A);
    expect(await cheminDeRedirection()).toBe('/connexion?motif=refuse');
  });

  it('jeton sans email : traité comme sans session', async () => {
    claims = { sub: 'utilisateur-factice' };
    expect(await cheminDeRedirection()).toBe('/connexion');
  });

  it('configuration de l’authentification absente : refus (fail-closed), jamais d’accès', async () => {
    claims = { email: A };
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', '');
    expect(await cheminDeRedirection()).toBe('/connexion?motif=indisponible');
  });
});
