import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { montantsEnEuros } from '../aide/documents-publics';

/*
 * Le dépôt est public : aucun montant en euros dans les documents. Un test ne sait pas
 * reconnaître un montant réel d'un montant inventé, donc tout montant est refusé, sauf zéro
 * et l'exemple de format « 1 234,56 € ». Les emails sont gardés par aucun-email.test.ts, les
 * noms de commerciaux par scripts/controle-noms.ts (liste dans un secret GitHub).
 */
describe('l’instrument voit les montants', () => {
  it.each(['CA de 45 678,90 €', '45678.90€', '45 678,90 €', '45 678 €/semaine', '−246 €', '12 k€', '3 M€', '500 euros', '1 euro', '900 EUR', '| **98 765,40 €** |', '€ 1500', '1 234,56 € et 12 €'])('%s', (texte) => {
    expect(montantsEnEuros(texte)).toHaveLength(1);
  });

  it.each(['0 €', '0,00 €', '« 1 234,56 € »', 'quelques centaines d’euros', 'écart en euros', '20 % du CA', 'le 21/12/2026 en euros', '120 jours'])('laisse passer : %s', (texte) => {
    expect(montantsEnEuros(texte)).toEqual([]);
  });

  it('donne la ligne, jamais le montant', () => {
    expect(montantsEnEuros('rien\nCA 45 678,90 €')).toEqual([2]);
  });
});

describe('documents du dépôt', () => {
  it('aucun montant en euros dans un fichier .md', () => {
    const fichiers = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], { encoding: 'utf8' }).split('\0').filter((f) => f && existsSync(f));
    expect(fichiers).toContain('docs/cadrage.md');
    expect(fichiers.flatMap((f) => montantsEnEuros(readFileSync(f, 'utf8')).map((ligne) => `${f}:${ligne}`))).toEqual([]);
  });
});
