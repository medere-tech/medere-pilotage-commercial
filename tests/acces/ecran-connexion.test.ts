import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { EtatConnexion } from '@/app/connexion/actions';
import { MESSAGE_CODE_INVALIDE } from '@/lib/acces/connexion';
import { DUREE_VALIDITE, LONGUEUR_CODE, VALIDITE_SECONDES } from '@/lib/acces/code';

import { emailFactice } from '../aide/factices';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Écran Connexion (lot 9.4c, maquettes Connexion, Connexion_code, E_Connexion_code, E_Connexion_refus) :
 * l'adresse, puis le code. Supabase factice, adresses inventées.
 * L'écran de refus de la maquette n'est pas repris : même réponse pour toutes les adresses (ADR-004).
 */
const A = emailFactice('personne-a');
const auth = vi.hoisted(() => ({ signInWithOtp: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/acces/client-auth', () => ({ creerClientAuthEcriture: async () => ({ auth }) }));
vi.mock('@/lib/env/serveur', () => ({ lireEnvironnementAuth: () => ({}) }));
vi.mock('next/navigation', () => ({
  redirect: (adresse: string) => {
    throw new Error(`redirection ${adresse}`);
  },
}));

const DEPART: EtatConnexion = { etape: 'adresse', email: '', message: null };
const agir = async (precedent: EtatConnexion, champs: Record<string, string>) => {
  const { connexionAction } = await import('@/app/connexion/actions');
  const formulaire = new FormData();
  // Une case par chiffre, toutes du même nom, comme dans la page.
  for (const [cle, valeur] of Object.entries(champs)) for (const v of cle === 'code' ? valeur : [valeur]) formulaire.append(cle, v);
  return connexionAction(precedent, formulaire);
};
const ecran = async (etat: EtatConnexion, avis: string | null = null) => {
  const { EcranConnexion } = await import('@/app/connexion/formulaires');
  return renderToStaticMarkup(createElement(EcranConnexion, { etat, avis, agir: () => undefined, enCours: false }));
};
const page = async (parametres: Record<string, string>) => {
  const { default: Page } = await import('@/app/connexion/page');
  return renderToStaticMarkup((await Page({ searchParams: Promise.resolve(parametres) })) as ReactElement);
};
const net = (html: string) => texteVisible(html).replace(/\s+/g, ' ').trim();

beforeEach(() => {
  vi.stubEnv('DASHBOARD_EMAILS', A);
  auth.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  auth.verifyOtp.mockReset().mockResolvedValue({ data: { user: { email: A } }, error: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('étapes de la connexion', () => {
  it('adresse autorisée : écran du code, avec l’adresse saisie', async () => {
    const etat = await agir(DEPART, { intention: 'demander', email: ` ${A} ` });
    expect(etat).toEqual({ etape: 'code', email: A, message: null });
  });

  it('adresse autorisée, sans accès, limite d’envoi ou panne : même parcours, mêmes textes, à l’adresse près', async () => {
    const parcours = async (email: string) => {
      const demande = await agir(DEPART, { intention: 'demander', email });
      const refus = await agir(demande, { intention: 'verifier', email, code: '12345678' });
      const renvoi = await agir(refus, { intention: 'renvoyer', email });
      return JSON.stringify([demande, refus, renvoi, await ecran(demande), await ecran(refus), await ecran(renvoi)]).replaceAll(email, 'ADRESSE');
    };
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { code: 'otp_expired', status: 403 } });
    const autorisee = await parcours(A);
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(2);
    auth.signInWithOtp.mockClear();
    expect(await parcours(emailFactice('personne-hors-liste'))).toBe(autorisee);
    expect(await parcours(emailFactice('ailleurs', 'autre-domaine.example'))).toBe(autorisee);
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    for (const status of [429, 500]) {
      auth.signInWithOtp.mockResolvedValue({ error: { code: 'erreur_factice', status } });
      expect(await parcours(A)).toBe(autorisee);
    }
    // Le texte ne promet rien : il ne dit pas qu'un email est parti.
    expect(net(await ecran({ etape: 'code', email: A, message: null }))).toContain('Si cette adresse est autorisée');
  });

  it('saisie qui n’est pas une adresse : on reste sur l’adresse, champ signalé', async () => {
    const etat = await agir(DEPART, { intention: 'demander', email: 'pas-une-adresse' });
    expect(etat).toMatchObject({ etape: 'adresse', email: 'pas-une-adresse', message: { ton: 'erreur' } });
    const html = await ecran(etat);
    expect(html).toMatch(/<input(?=[^>]*type="email")(?=[^>]*aria-invalid="true")(?=[^>]*aria-describedby="erreur-connexion")/);
    expect(html).toMatch(/id="erreur-connexion" role="alert"/);
  });

  it('code faux ou expiré : même écran, même adresse, champ signalé', async () => {
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { code: 'otp_expired', status: 403 } });
    const etat = await agir({ etape: 'code', email: A, message: null }, { intention: 'verifier', email: A, code: '12345678' });
    expect(etat).toEqual({ etape: 'code', email: A, message: { ton: 'erreur', texte: MESSAGE_CODE_INVALIDE } });
    const html = await ecran(etat);
    expect(html.match(/<input[^>]*aria-invalid="true"/g)).toHaveLength(8);
    expect(html).toMatch(/role="group"[^>]*aria-describedby="erreur-connexion"/);
    expect(net(html)).toContain('Renvoyer un code');
  });

  it('bon code : tableau de bord', async () => {
    await expect(agir({ etape: 'code', email: A, message: null }, { intention: 'verifier', email: A, code: '12345678' })).rejects.toThrow('redirection /');
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: A, token: '12345678', type: 'email' });
  });

  it('renvoyer un code : confirmé ; changer d’adresse : retour à l’adresse, sans envoi', async () => {
    const code: EtatConnexion = { etape: 'code', email: A, message: null };
    expect(await agir(code, { intention: 'renvoyer', email: A })).toMatchObject({ etape: 'code', email: A, message: { ton: 'info' } });
    auth.signInWithOtp.mockClear();
    expect(await agir(code, { intention: 'changer', email: A })).toEqual({ etape: 'adresse', email: A, message: null });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });
});

describe('textes', () => {
  it('réglages de Supabase : 3600 secondes et 8 chiffres, dits à l’écran', async () => {
    expect([VALIDITE_SECONDES, LONGUEUR_CODE]).toEqual([3600, 8]);
    expect(net(await page({}))).toContain('un lien et un code à 8 chiffres par email');
    const html = await ecran({ etape: 'code', email: A, message: null });
    expect(html).toMatch(/role="group" aria-label="Code à 8 chiffres"/);
    const cases = html.match(/<input[^>]*name="code"[^>]*>/g)!;
    expect(cases.map((c) => /aria-label="([^"]*)"/.exec(c)![1])).toEqual(Array.from({ length: 8 }, (_, i) => `Chiffre ${i + 1} sur 8`));
    // Pas de maxlength : il couperait un code collé ou rempli par le téléphone.
    for (const c of cases) expect(c).not.toMatch(/maxlength/i);
    expect(html.match(/one-time-code/g)).toHaveLength(1);
  });

  it('écran du code : adresse saisie et vraie durée de validité, jamais les 10 minutes de la maquette', async () => {
    const html = await ecran({ etape: 'code', email: A, message: null });
    expect(html).toContain(`<b>${A}</b>`);
    expect(net(html)).toContain(`valables ${DUREE_VALIDITE}`);
    expect(DUREE_VALIDITE).toBe('une heure');
    expect(net(html)).not.toContain('10 minutes');
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
  });

  it.each([[{}], [{ motif: 'refuse' }], [{ motif: 'lien' }], [{ motif: 'indisponible' }]])('page %j : un seul titre, une seule étape, aucun texte interdit ni adresse', async (parametres) => {
    const html = await page(parametres as Record<string, string>);
    const texte = net(html);
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(texte).toContain('Se connecter');
    expect(texte).toContain('Accès réservé. Aucun mot de passe à retenir.');
    expect(html).not.toContain('one-time-code');
    expect(html).not.toContain('@');
    expect(html.includes('role="alert"')).toBe('motif' in parametres);
    expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);
  });

  it('l’avis de l’adresse disparaît dès qu’une étape a répondu', async () => {
    expect(await ecran({ etape: 'code', email: A, message: null }, 'avis factice')).not.toContain('avis factice');
    expect(await ecran({ etape: 'adresse', email: A, message: { ton: 'erreur', texte: 'autre' } }, 'avis factice')).not.toContain('avis factice');
    expect(await ecran(DEPART, 'avis factice')).toContain('avis factice');
  });
});
