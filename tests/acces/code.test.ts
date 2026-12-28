import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { dureeEnClair, repartirChiffres } from '@/lib/acces/code';

/* Code de connexion : une case par chiffre, longueur et validité réglées à un seul endroit. */
const VIDES = Array<string>(8).fill('');
const cases = (t: string) => Array.from({ length: 8 }, (_, i) => (t[i] ?? '').trim());

describe('répartition dans les cases', () => {
  it.each([['12345678'], ['1234 5678'], [' 1234-5678\n'], ['Code : 12345678']])('code entier « %s » : les 8 cases, quelle que soit la case de départ', (colle) => {
    for (const depart of [0, 3, 7]) expect(repartirChiffres(VIDES, depart, colle)).toEqual({ cases: cases('12345678'), suivante: 7 });
    expect(repartirChiffres(cases('99999999'), 7, colle).cases).toEqual(cases('12345678'));
  });

  it('un chiffre : sa case, puis la suivante ; à la dernière, on y reste', () => {
    expect(repartirChiffres(VIDES, 0, '4')).toEqual({ cases: cases('4'), suivante: 1 });
    expect(repartirChiffres(cases('1234567'), 7, '8')).toEqual({ cases: cases('12345678'), suivante: 7 });
  });

  it('début de code collé : à partir de la case choisie, sans déborder', () => {
    expect(repartirChiffres(cases('12'), 2, '345')).toEqual({ cases: cases('12345'), suivante: 5 });
    expect(repartirChiffres(VIDES, 6, '345').cases).toEqual(cases('      34'));
  });

  it('aucun chiffre : rien ne change', () => {
    expect(repartirChiffres(cases('12'), 1, 'ab')).toEqual({ cases: cases('12'), suivante: 1 });
  });
});

describe('un seul endroit', () => {
  it('durée en clair, déduite des secondes', () => {
    expect([3600, 7200, 600, 60].map(dureeEnClair)).toEqual(['une heure', '2 heures', '10 minutes', '1 minute']);
  });

  it('ni la validité ni la longueur ne sont écrites ailleurs dans la connexion', () => {
    const fichiers = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/app/connexion', 'src/lib/acces'], { encoding: 'utf8' }).split('\n').filter((f) => f && !f.endsWith('/code.ts'));
    expect(fichiers.length).toBeGreaterThan(4);
    for (const f of fichiers) expect(readFileSync(f, 'utf8'), f).not.toMatch(/3600|une heure|[68] chiffres|sur 8|\\d\{\d/);
  });
});
