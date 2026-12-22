/**
 * Refuse un nom de commercial dans un document (.md) du dépôt, qui est public.
 *
 *   node scripts/controle-noms.ts      (workflow .github/workflows/noms.yml)
 *
 * La liste vit dans le secret GitHub NOMS_COMMERCIAUX, une personne par ligne, jamais dans
 * le dépôt : ni en clair, ni en empreintes (une empreinte de prénom se retrouve avec une
 * simple liste de prénoms). Le journal de la CI est public lui aussi : on y écrit le
 * fichier et la ligne, jamais le nom. Liste absente ou vide : échec (fail-closed).
 * Aucune dépendance : le secret ne côtoie aucun paquet installé.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

/** Sans accent, en minuscules, tout ce qui n'est ni lettre ni chiffre devient une espace. */
const normaliser = (texte: string): string =>
  ` ${texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Chaque mot d'au moins 3 lettres (prénom, nom, partie d'un nom composé) est un terme refusé. */
export function termesInterdits(liste: string): string[] {
  return [...new Set(liste.split('\n').flatMap((l) => normaliser(l).trim().split(' ')).filter((mot) => mot.length >= 3))];
}

/** Numéros des lignes qui contiennent un terme, en mot entier. */
export function lignesAvecNom(texte: string, termes: string[]): number[] {
  return texte.split('\n').flatMap((ligne, i) => {
    const l = normaliser(ligne);
    return termes.some((t) => l.includes(` ${t} `)) ? [i + 1] : [];
  });
}

function executer(): void {
  const termes = termesInterdits(process.env.NOMS_COMMERCIAUX ?? '');
  if (termes.length === 0) {
    console.error('controle-noms : secret NOMS_COMMERCIAUX absent ou vide, contrôle impossible (docs/mise-en-service.md, §11).');
    process.exitCode = 1;
    return;
  }
  const fichiers = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], { encoding: 'utf8' })
    .split('\0')
    .filter((f) => f && existsSync(f));
  const trouves = fichiers.flatMap((f) => lignesAvecNom(readFileSync(f, 'utf8'), termes).map((n) => `${f}:${n}`));
  if (trouves.length > 0) {
    console.error(`controle-noms : ${trouves.length} ligne(s) avec un nom de commercial, à remplacer par un rôle :\n${trouves.join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`controle-noms : ${fichiers.length} documents lus, aucun nom de commercial.`);
}

if (import.meta.main) executer();
