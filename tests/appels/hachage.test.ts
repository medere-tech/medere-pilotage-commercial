import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { creerHacheurNumeros, normaliserE164 } from '@/lib/appels/hachage';

// Numéros inventés (plages réservées à la fiction ou au format seul) : aucune donnée réelle.
// Secret factice à faible entropie (pas de faux positif gitleaks) et assez long (≥ 32).
const SECRET = 'h'.repeat(48);

describe('normaliserE164', () => {
  it.each([
    ['+33612345678', '+33612345678'],
    ['+33 6 12 34 56 78', '+33612345678'],
    ['+1 800-123-4567', '+18001234567'],
    ['0033 6 12 34 56 78', '+33612345678'],
    [' +33.6.12.34.56.78 ', '+33612345678'],
  ])('« %s » devient %s', (brut, attendu) => {
    expect(normaliserE164(brut)).toBe(attendu);
  });

  it.each([['anonymous'], [''], ['06 12 34 56 78'], ['+33'], ['+1234567890123456'], ['+33 6 12 AB 56 78']])(
    'refuse « %s » (pas de numéro international lisible)',
    (brut) => {
      expect(normaliserE164(brut)).toBeNull();
    },
  );

  it('refuse ce qui n’est pas une chaîne', () => {
    expect(normaliserE164(null)).toBeNull();
    expect(normaliserE164(33612345678)).toBeNull();
  });
});

describe('creerHacheurNumeros', () => {
  it('rend le HMAC-SHA256 hexadécimal du numéro normalisé, avec le secret', () => {
    const hacher = creerHacheurNumeros(SECRET);
    const attendu = createHmac('sha256', SECRET).update('+33612345678', 'utf8').digest('hex');
    expect(hacher('+33 6 12 34 56 78')).toBe(attendu);
    expect(hacher('+33612345678')).toBe(attendu);
  });

  it('deux écritures du même numéro donnent le même haché ; deux numéros différents, deux hachés', () => {
    const hacher = creerHacheurNumeros(SECRET);
    expect(hacher('+33 6 12 34 56 78')).toBe(hacher('0033612345678'));
    expect(hacher('+33612345678')).not.toBe(hacher('+33612345679'));
  });

  it('le haché dépend du secret (rotation : tous les hachés changent)', () => {
    expect(creerHacheurNumeros(SECRET)('+33612345678')).not.toBe(creerHacheurNumeros(`${SECRET}-nouveau`)('+33612345678'));
  });

  it('rend null pour un numéro illisible, sans jamais hacher la valeur brute', () => {
    expect(creerHacheurNumeros(SECRET)('anonymous')).toBeNull();
  });

  it('ne contient jamais le numéro en clair', () => {
    const hache = creerHacheurNumeros(SECRET)('+33612345678');
    expect(hache).toMatch(/^[0-9a-f]{64}$/);
    expect(hache).not.toContain('612345678');
  });

  it('refuse un secret absent ou de moins de 32 caractères, sans recopier sa valeur', () => {
    expect(() => creerHacheurNumeros('')).toThrow(/PHONE_HASH_SECRET/);
    expect(() => creerHacheurNumeros('court-mais-secret')).toThrow(/au moins 32 caractères/);
    try {
      creerHacheurNumeros('court-mais-secret');
    } catch (erreur) {
      expect((erreur as Error).message).not.toContain('court-mais-secret');
    }
  });
});
