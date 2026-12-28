import { beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmerLien, demanderConnexion, MESSAGE_CODE_INVALIDE, verifierCode } from '@/lib/acces/connexion';

import { emailFactice } from '../aide/factices';

/*
 * Connexion par lien ou code envoyé par email (Supabase Auth, décision du 16/12/2026).
 * Aucun envoi pour une adresse non autorisée ; la réponse est la même pour toutes les adresses
 * (ADR-004) ; aucune création de compte (shouldCreateUser: false, doc Supabase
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
    expect(await demanderConnexion({ saisie: ` ${A.toUpperCase()} `, liste: LISTE, auth })).toEqual({ ok: true });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({ email: A, options: { shouldCreateUser: false } });
  });

  it.each([
    ['du domaine, hors liste', HORS_LISTE],
    ['de la liste, d’un autre domaine', AUTRE_DOMAINE],
  ])('adresse %s : aucun envoi, même réponse qu’une adresse autorisée', async (_cas, saisie) => {
    const auth = authFactice();
    expect(await demanderConnexion({ saisie, liste: LISTE, auth })).toEqual({ ok: true });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it.each([
    ['limite d’envoi', { code: 'over_email_send_rate_limit', status: 429 }],
    ['panne', { code: 'unexpected_failure', status: 500 }],
  ])('%s : même réponse, sinon elle trahirait une adresse autorisée ; erreur journalisée sans l’adresse', async (_cas, erreur) => {
    const journal = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const auth = authFactice({ otp: { error: { name: 'AuthApiError', message: `échec pour ${A}`, ...erreur } } });
    expect(await demanderConnexion({ saisie: A, liste: LISTE, auth })).toEqual({ ok: true });
    const ecrit = journal.mock.calls.flat().join(' ');
    expect(ecrit).toContain(erreur.code);
    expect(ecrit).toContain(String(erreur.status));
    expect(ecrit).not.toContain(A);
  });

  it('saisie qui n’est pas une adresse : message de format, aucun envoi', async () => {
    const auth = authFactice();
    expect(await demanderConnexion({ saisie: 'pas-une-adresse', liste: LISTE, auth })).toMatchObject({ ok: false });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });
});

describe('vérification du code', () => {
  it('adresse autorisée et code accepté : connexion', async () => {
    const auth = authFactice();
    expect(await verifierCode({ saisieEmail: A, saisieCode: ' 12345678 ', liste: LISTE, auth })).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: A, token: '12345678', type: 'email' });
  });

  it('code collé avec des espaces : accepté', async () => {
    const auth = authFactice();
    expect(await verifierCode({ saisieEmail: A, saisieCode: '1234 5678', liste: LISTE, auth })).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: A, token: '12345678', type: 'email' });
  });

  it.each(['1234567', '123456789', '123456'])('code « %s », pas 8 chiffres : refusé sans appel', async (saisieCode) => {
    const auth = authFactice();
    expect(await verifierCode({ saisieEmail: A, saisieCode, liste: LISTE, auth })).toEqual({ ok: false, message: MESSAGE_CODE_INVALIDE });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('adresse non autorisée : aucune vérification, message de code invalide', async () => {
    const auth = authFactice();
    expect(await verifierCode({ saisieEmail: HORS_LISTE, saisieCode: '12345678', liste: LISTE, auth })).toEqual({ ok: false, message: MESSAGE_CODE_INVALIDE });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('code refusé par Supabase : message de code invalide', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const auth = authFactice({ verify: { data: { user: null }, error: { name: 'AuthApiError', code: 'otp_expired', status: 403 } } });
    expect(await verifierCode({ saisieEmail: A, saisieCode: '12345678', liste: LISTE, auth })).toEqual({ ok: false, message: MESSAGE_CODE_INVALIDE });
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
