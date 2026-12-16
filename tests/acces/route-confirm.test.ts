import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLE_PUBLIABLE_SUPABASE_FACTICE, emailFactice, URL_SUPABASE_FACTICE } from '../aide/factices';

/*
 * GET /auth/confirm : lien du courriel de connexion (token_hash, doc Supabase
 * « Passwordless email logins »). Une personne autorisée arrive sur le tableau de bord ;
 * sinon, retour à la connexion avec un motif, sans session.
 */
const A = emailFactice('personne-a');
let emailDuLien: string | null = A;
const verifyOtp = vi.fn<(p: unknown) => Promise<{ data: unknown; error: unknown }>>(async () => ({ data: { user: emailDuLien ? { email: emailDuLien } : null }, error: emailDuLien ? null : { code: 'otp_expired' } }));
const signOut = vi.fn<(p: unknown) => Promise<{ error: unknown }>>(async () => ({ error: null }));
vi.mock('@/lib/acces/client-auth', () => ({ creerClientAuthEcriture: async () => ({ auth: { verifyOtp, signOut } }) }));
class Redirection extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (chemin: string) => {
    throw new Redirection(chemin);
  },
}));

async function suivre(url: string): Promise<string> {
  const { GET } = await import('@/app/auth/confirm/route');
  try {
    await GET(new Request(url));
  } catch (erreur) {
    if (erreur instanceof Redirection) return erreur.message;
    throw erreur;
  }
  throw new Error('aucune redirection');
}

describe('GET /auth/confirm', () => {
  beforeEach(() => {
    emailDuLien = A;
    verifyOtp.mockClear();
    signOut.mockClear();
    vi.stubEnv('SUPABASE_URL', URL_SUPABASE_FACTICE);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', CLE_PUBLIABLE_SUPABASE_FACTICE);
    vi.stubEnv('DASHBOARD_EMAILS', A);
  });

  it('lien valide d’une personne autorisée : tableau de bord', async () => {
    expect(await suivre('https://exemple.test/auth/confirm?token_hash=hachage-factice&type=email')).toBe('/');
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'hachage-factice', type: 'email' });
  });

  it('lien d’une personne hors liste : session fermée, refus', async () => {
    emailDuLien = emailFactice('personne-hors-liste');
    expect(await suivre('https://exemple.test/auth/confirm?token_hash=hachage-factice&type=email')).toBe('/connexion?motif=refuse');
    expect(signOut).toHaveBeenCalled();
  });

  it('lien expiré ou incomplet : retour à la connexion', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    emailDuLien = null;
    expect(await suivre('https://exemple.test/auth/confirm?token_hash=hachage-factice&type=email')).toBe('/connexion?motif=lien');
    expect(await suivre('https://exemple.test/auth/confirm?type=email')).toBe('/connexion?motif=lien');
  });

  it('configuration absente : refus', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', '');
    expect(await suivre('https://exemple.test/auth/confirm?token_hash=hachage-factice&type=email')).toBe('/connexion?motif=indisponible');
    expect(verifyOtp).not.toHaveBeenCalled();
  });
});
