import { beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmerLien, demanderConnexion, MESSAGE_CODE_INVALIDE, MESSAGE_ENVOI, verifierCode } from '@/lib/acces/connexion';

import { emailFactice } from '../aide/factices';

/*
 * Connexion par lien ou code envoyé par email (Supabase Auth, décision du 16/12/2026).
 * Aucun envoi pour une adresse non autorisée ; le message affiché est le même dans les
 * deux cas ; aucune création de compte (shouldCreateUser: false, doc Supabase
 * « Passwordless email logins »).
 */
const A = emailFactice('personne-a');
const HORS_LISTE = emailFactice('personne-hors-liste');
const AUTRE_DOMAINE = emailFactice('personne-a', 'autre-domaine.example');
const LISTE = [A, AUTRE_DOMAINE];

function authFactice(reponses: { otp?: { error: unknown }; verify?: { data: unknown; error: unknown } } = {}) {
  return {
    signInWithOtp: vi.fn<(p: unknown) => Promise<{ error: unknown }>>(async () => reponses.otp ?? { error: null }),
    verifyOtp: vi.fn<(p: unknown) => Promise<{ data: unknown; error: unknown }>>(async () => reponses.verify ?? { data: { user: { email: A } }, error: null }),
    signOut: vi.fn<(p?: unknown) => Promise<{ error: unknown }>>(async () => ({ error: null })),
  };
}

describe('demande de lien ou de code', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('adresse autorisée : envoi demandé à Supabase sans création de compte', async () => {
    const auth = authFactice();
    expect(await demanderConnexion({ saisie: ` ${A.toUpperCase()} `, liste: LISTE, auth })).toEqual({ message: MESSAGE_ENVOI });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: A, options: { shouldCreateUser: false } });
  });

  it('adresse du domaine hors liste : aucun envoi, même message', async () => {
    const auth = authFactice();
    expect(await demanderConnexion({ saisie: HORS_LISTE, liste: LISTE, auth })).toEqual({ message: MESSAGE_ENVOI });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('adresse de la liste d’un autre domaine : aucun envoi, même message', async () => {
    const auth = authFactice();
    expect(await demanderConnexion({ saisie: AUTRE_DOMAINE, liste: LISTE, auth })).toEqual({ message: MESSAGE_ENVOI });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('refus de Supabase (limite d’envoi) : même message, erreur journalisée sans l’adresse', async () => {
    const journal = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const auth = authFactice({ otp: { error: { name: 'AuthApiError', code: 'over_email_send_rate_limit', status: 429, message: `limite pour ${A}` } } });
    expect(await demanderConnexion({ saisie: A, liste: LISTE, auth })).toEqual({ message: MESSAGE_ENVOI });
    const ecrit = journal.mock.calls.flat().join(' ');
    expect(ecrit).toContain('over_email_send_rate_limit');
    expect(ecrit).toContain('429');
    expect(ecrit).not.toContain(A);
  });

  it('saisie qui n’est pas une adresse : message de format, aucun envoi', async () => {
    const auth = authFactice();
    expect((await demanderConnexion({ saisie: 'pas-une-adresse', liste: LISTE, auth })).message).toBe('Adresse email invalide.');
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });
});

describe('vérification du code', () => {
  it('adresse autorisée et code accepté : connexion', async () => {
    const auth = authFactice();
    expect(await verifierCode({ saisieEmail: A, saisieCode: ' 123456 ', liste: LISTE, auth })).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: A, token: '123456', type: 'email' });
  });

  it('adresse non autorisée : aucune vérification, message de code invalide', async () => {
    const auth = authFactice();
    expect(await verifierCode({ saisieEmail: HORS_LISTE, saisieCode: '123456', liste: LISTE, auth })).toEqual({ ok: false, message: MESSAGE_CODE_INVALIDE });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('code refusé par Supabase : message de code invalide', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const auth = authFactice({ verify: { data: { user: null }, error: { name: 'AuthApiError', code: 'otp_expired', status: 403 } } });
    expect(await verifierCode({ saisieEmail: A, saisieCode: '123456', liste: LISTE, auth })).toEqual({ ok: false, message: MESSAGE_CODE_INVALIDE });
  });

  it('code qui n’est pas fait de chiffres : refusé sans appel', async () => {
    const auth = authFactice();
    expect((await verifierCode({ saisieEmail: A, saisieCode: '12ab56', liste: LISTE, auth })).ok).toBe(false);
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });
});

describe('lien de connexion (/auth/confirm)', () => {
  it('lien valide d’une personne autorisée : connexion', async () => {
    const auth = authFactice();
    expect(await confirmerLien({ tokenHash: 'hachage-factice', type: 'email', liste: LISTE, auth })).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'hachage-factice', type: 'email' });
  });

  it('lien valide d’une personne retirée de la liste : session fermée, refus', async () => {
    const auth = authFactice({ verify: { data: { user: { email: HORS_LISTE } }, error: null } });
    expect(await confirmerLien({ tokenHash: 'hachage-factice', type: 'email', liste: LISTE, auth })).toEqual({ ok: false, motif: 'refuse' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('type de lien inattendu ou jeton absent : refus sans appel', async () => {
    const auth = authFactice();
    expect(await confirmerLien({ tokenHash: 'hachage-factice', type: 'signup', liste: LISTE, auth })).toEqual({ ok: false, motif: 'lien' });
    expect(await confirmerLien({ tokenHash: null, type: 'email', liste: LISTE, auth })).toEqual({ ok: false, motif: 'lien' });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('lien expiré : refus', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const auth = authFactice({ verify: { data: { user: null }, error: { name: 'AuthApiError', code: 'otp_expired', status: 403 } } });
    expect(await confirmerLien({ tokenHash: 'hachage-factice', type: 'email', liste: LISTE, auth })).toEqual({ ok: false, motif: 'lien' });
  });
});
