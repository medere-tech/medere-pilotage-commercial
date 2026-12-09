import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/*
 * CLAUDE.md, interdit 5 : aucun email écrit dans le dépôt. Les emails des
 * commerciaux se lisent dans Airtable à l'exécution. Ce test parcourt chaque
 * fichier suivi ou à suivre par git (le .gitignore exclut exports/ et .env*).
 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const BINAIRES = /\.(png|jpg|jpeg|gif|ico|woff2?|zip)$/i;

function fichiersDuDepot(): string[] {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !BINAIRES.test(f));
}

describe('dépôt', () => {
  it('ne contient aucune adresse email', () => {
    const trouvees: string[] = [];
    for (const fichier of fichiersDuDepot()) {
      let contenu: string;
      try {
        contenu = readFileSync(fichier, 'utf8');
      } catch {
        continue; // fichier supprimé du disque mais encore dans l'index
      }
      for (const m of contenu.matchAll(EMAIL)) trouvees.push(`${fichier} : ${m[0].replace(/^[^@]+/, '…')}`);
    }
    expect(trouvees).toEqual([]);
  });
});
