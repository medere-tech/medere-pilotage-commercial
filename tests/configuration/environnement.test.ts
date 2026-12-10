import { describe, expect, it } from 'vitest';

import {
  CLE_ANCIEN_FORMAT_FACTICE,
  CLE_PUBLIABLE_SUPABASE_FACTICE,
  CLE_SECRETE_SUPABASE_FACTICE,
  CRON_SECRET_FACTICE,
  URL_SUPABASE_FACTICE,
} from '../aide/factices';

import { ErreurEnvironnement, lireEnvironnementServeur, lireJetonAirtable } from '@/lib/env/serveur';

const CLE_SECRETE_FACTICE = CLE_SECRETE_SUPABASE_FACTICE;
const CRON_FACTICE = CRON_SECRET_FACTICE;

function environnementValide(): Record<string, string | undefined> {
  return {
    SUPABASE_URL: URL_SUPABASE_FACTICE,
    SUPABASE_SECRET_KEY: CLE_SECRETE_FACTICE,
    CRON_SECRET: CRON_FACTICE,
  };
}

describe('lireEnvironnementServeur', () => {
  it('rend les trois valeurs quand le contrat est respecté', () => {
    expect(lireEnvironnementServeur(environnementValide())).toEqual({
      supabaseUrl: URL_SUPABASE_FACTICE,
      supabaseSecretKey: CLE_SECRETE_FACTICE,
      cronSecret: CRON_FACTICE,
    });
  });

  it.each(['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'CRON_SECRET'])('refuse une variable %s absente', (nom) => {
    const env = { ...environnementValide(), [nom]: undefined };
    expect(() => lireEnvironnementServeur(env)).toThrow(ErreurEnvironnement);
    expect(() => lireEnvironnementServeur(env)).toThrow(nom);
  });

  it('refuse une URL Supabase qui n’est pas en https', () => {
    const env = { ...environnementValide(), SUPABASE_URL: 'http://projet-factice.supabase.co' };
    expect(() => lireEnvironnementServeur(env)).toThrow('SUPABASE_URL');
  });

  it('refuse une clé secrète à l’ancien format (jeton JWT service_role)', () => {
    const env = { ...environnementValide(), SUPABASE_SECRET_KEY: CLE_ANCIEN_FORMAT_FACTICE };
    expect(() => lireEnvironnementServeur(env)).toThrow('sb_secret_');
  });

  it('refuse une clé publiable placée à la place de la clé secrète', () => {
    const env = { ...environnementValide(), SUPABASE_SECRET_KEY: CLE_PUBLIABLE_SUPABASE_FACTICE };
    expect(() => lireEnvironnementServeur(env)).toThrow('SUPABASE_SECRET_KEY');
  });

  it('signale le renommage quand seule l’ancienne variable SUPABASE_SERVICE_ROLE_KEY est définie', () => {
    const env = { ...environnementValide(), SUPABASE_SECRET_KEY: undefined, SUPABASE_SERVICE_ROLE_KEY: CLE_SECRETE_FACTICE };
    expect(() => lireEnvironnementServeur(env)).toThrow(/renommée.*SUPABASE_SECRET_KEY/);
  });

  it('refuse un CRON_SECRET de moins de 32 caractères', () => {
    const env = { ...environnementValide(), CRON_SECRET: 'trop-court' };
    expect(() => lireEnvironnementServeur(env)).toThrow('CRON_SECRET');
  });

  it('ne recopie jamais la valeur fautive dans le message d’erreur', () => {
    const fautive = `${CLE_ANCIEN_FORMAT_FACTICE}-valeur-qui-ne-doit-pas-fuir`;
    const env = { ...environnementValide(), SUPABASE_SECRET_KEY: fautive, CRON_SECRET: 'court-et-secret' };
    try {
      lireEnvironnementServeur(env);
      expect.unreachable('la validation aurait dû échouer');
    } catch (erreur) {
      const message = (erreur as Error).message;
      expect(message).not.toContain(fautive);
      expect(message).not.toContain('court-et-secret');
    }
  });
});

describe('lireJetonAirtable (collecte Airtable, lot 2)', () => {
  it('rend le jeton sans espaces autour', () => {
    expect(lireJetonAirtable({ AIRTABLE_TOKEN: '  jeton-airtable-factice ' })).toBe('jeton-airtable-factice');
  });

  it.each([undefined, '', '   '])('refuse un jeton absent ou vide (%j), en nommant la variable', (valeur) => {
    expect(() => lireJetonAirtable({ AIRTABLE_TOKEN: valeur })).toThrow(ErreurEnvironnement);
    expect(() => lireJetonAirtable({ AIRTABLE_TOKEN: valeur })).toThrow('AIRTABLE_TOKEN');
  });

  it('n’est pas exigé par lireEnvironnementServeur : l’accueil ne dépend pas du jeton Airtable', () => {
    expect(() => lireEnvironnementServeur(environnementValide())).not.toThrow();
  });
});
