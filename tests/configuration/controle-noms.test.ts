import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { lignesAvecNom, termesInterdits } from '../../scripts/controle-noms.ts';

/* Noms INVENTÉS : la vraie liste ne vit que dans le secret GitHub NOMS_COMMERCIAUX. */
const LISTE = 'Zéphyrine Dutilleul-Marbot\r\n\n  Oxane   Quillivéré  \n';

describe('recherche des noms', () => {
  const termes = termesInterdits(LISTE);

  it.each([
    'Zéphyrine Dutilleul-Marbot', 'zephyrine est absente', 'DUTILLEUL MARBOT', 'Dutilleul-Marbot : 3 ventes', '**Oxane**', 'l’avis d’Oxane', 'voir Quillivere.', 'Quillive\u0301re\u0301', 'zephyrine.quillivere',
  ])('voit : %s', (texte) => {
    expect(lignesAvecNom(`rien\n${texte}`, termes)).toEqual([2]);
  });

  it.each(['la directrice commerciale', 'Oxanette', 'le marbotage', 'une personne de l’équipe'])('laisse passer : %s', (texte) => {
    expect(lignesAvecNom(texte, termes)).toEqual([]);
  });
});

describe('commande', () => {
  let dossier: string;
  const lancer = (noms: string | undefined) =>
    spawnSync(process.execPath, [resolve('scripts/controle-noms.ts')], { cwd: dossier, encoding: 'utf8', env: { ...process.env, NOMS_COMMERCIAUX: noms } });

  beforeAll(() => {
    dossier = mkdtempSync(join(tmpdir(), 'controle-noms-'));
    execFileSync('git', ['init', '-q'], { cwd: dossier });
    writeFileSync(join(dossier, 'propre.md'), 'Rien à signaler.\n');
  });
  afterAll(() => rmSync(dossier, { recursive: true, force: true }));

  it('aucun nom : réussite', () => {
    expect(lancer(LISTE).status).toBe(0);
  });

  it.each([undefined, '', ' \n '])('liste absente ou vide (%j) : échec, jamais un succès par défaut', (noms) => {
    const r = lancer(noms);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('NOMS_COMMERCIAUX');
  });

  it('un nom trouvé : échec, avec le fichier et la ligne, sans jamais écrire le nom', () => {
    writeFileSync(join(dossier, 'fuite.md'), 'ligne 1\nOxane a vendu.\n');
    const r = lancer(LISTE);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('fuite.md:2');
    expect(r.stdout + r.stderr).not.toMatch(/oxane|quilliv|dutilleul|zephyrine|zéphyrine/i);
  });
});
