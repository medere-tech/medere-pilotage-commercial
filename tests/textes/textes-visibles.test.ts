import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { defauts, INTERDITS, INTERDITS_RENDUS, texteVisible } from '../aide/textes';

/*
 * Lot 8 ter, B5 : aucun texte affiché ou envoyé ne contient de tiret long, de demi-cadratin,
 * de numéro de règle ou de décision, ni « (s) ». Contrôlé partout où un tel texte s'écrit :
 * code (textes et JSX, jamais les commentaires), fonctions et libellés de la base, email.
 * Les pages rendues sont contrôlées dans pages-rendues.test.ts.
 */

const fichiers = (dossier: string): string[] =>
  readdirSync(dossier, { withFileTypes: true }).flatMap((e) => {
    const chemin = join(dossier, e.name).replace(/\\/g, '/');
    return e.isDirectory() ? fichiers(chemin) : /\.tsx?$/.test(chemin) ? [chemin] : [];
  });

/** Textes d'une source TypeScript : chaînes, morceaux de gabarits et texte JSX. Les commentaires n'en sont pas. */
function textesDe(chemin: string, source: string): { ligne: number; texte: string }[] {
  const arbre = ts.createSourceFile(chemin, source, ts.ScriptTarget.Latest, true, chemin.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const textes: { ligne: number; texte: string }[] = [];
  const visiter = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) {
      textes.push({ ligne: arbre.getLineAndCharacterOfPosition(n.getStart()).line + 1, texte: n.text });
    }
    ts.forEachChild(n, visiter);
  };
  visiter(arbre);
  return textes;
}

const defautsDuCode = (chemin: string, source: string) =>
  textesDe(chemin, source).flatMap(({ ligne, texte }) => defauts(texte, INTERDITS).map((d) => `${chemin}:${ligne} ${d}`));

describe('l’instrument voit les défauts', () => {
  it.each([
    ['tiret long', "const a = 'Brief \u2014 mardi';"],
    ['demi-cadratin en JSX', 'const a = <p>lundi \u2013 mardi</p>;'],
    ['règle dans un gabarit', 'const a = `${b} (C12) ${c}`;'],
    ['décision', "const a = 'question Q7';"],
    ['ADR', "const a = 'voir ADR-006';"],
    ['lot', "const a = 'prévu au lot 6';"],
    ['accord', 'const a = `${n} appel(s) passé`;'],
  ])('%s', (_nom, source) => {
    expect(defautsDuCode('exemple.tsx', source)).toHaveLength(1);
  });

  it('un commentaire du code n’est pas un texte affiché', () => {
    expect(defautsDuCode('exemple.ts', "// C12 \u2014 règle(s)\n/* ADR-006 */ const a = 'ok';")).toEqual([]);
  });

  it.each([
    ['2:05', 'à 11:41'], ['secondes', 'à 11:41:05'], ['heure collée', 'à 11h41'], ['ancien format', 'à 11h 41'],
    ['espaces ordinaires', 'à 11 h 41'], ['seconde espace ordinaire', 'à 11\u00a0h 41'], ['première espace ordinaire', 'à 11 h\u00a041'], ['heure seule collée', 'dès 7h'],
    ['durée à espaces ordinaires', '1 h 02 min'], ['jour abrégé', 'lun. 21/12'], ['date nue', 'le 21/12'], ['date ISO', 'le 2026-12-21'], ['montant', '12345.60 €'],
    ['double ponctuation', 'fin. ; suite'], ['deux points', 'fin. .'], ['nom technique', 'table collect_runs'], ['flèche', 'appel → vente'],
  ])('texte rendu, %s', (_nom, texte) => {
    expect(defauts(texte)).not.toEqual([]);
  });

  it('un texte conforme passe', () => {
    expect(defauts('Lundi : 25 appels passés, dernier à 11\u00a0h\u00a041 le lundi 21/12. Total 12 345,60 €, 1\u00a0h\u00a002\u00a0min au téléphone... fin.', INTERDITS_RENDUS)).toEqual([]);
    expect(texteVisible('<p aria-label="Jour &amp; nuit">a<strong>b</strong></p>').split('\n').filter(Boolean)).toEqual(['ab', 'Jour & nuit']);
  });
});

describe('textes du code', () => {
  // Seule exception : ce fichier RECONNAÎT « (s) » dans les anciens motifs du journal pour le retirer à l'affichage.
  const RECONNAISSEURS = new Set(['src/lib/format/motifs.ts']);
  it('aucun texte de src/ ne contient un motif interdit', () => {
    const sources = fichiers('src').filter((f) => !RECONNAISSEURS.has(f));
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.flatMap((f) => defautsDuCode(f, readFileSync(f, 'utf8')))).toEqual([]);
  });
});

describe('email de connexion', () => {
  it('objet et corps du modèle à coller dans Supabase', () => {
    const doc = readFileSync('docs/mise-en-service.md', 'utf8');
    const modeles = [...doc.matchAll(/```html\r?\n([\s\S]*?)```/g)].map((m) => m[1]!);
    expect(modeles.length).toBeGreaterThan(0);
    const objets = [...doc.matchAll(/(?:Subject|[Oo]bjet)[^`\n]*`([^`]+)`/g)].map((m) => m[1]!);
    for (const texte of [...modeles, ...objets]) expect(defauts(texteVisible(texte.replace(/\{\{.*?\}\}/g, '0')))).toEqual([]);
  });
});

describe('textes de la base (motifs, avertissements, libellés des réglages)', () => {
  let base: PGlite;
  beforeAll(async () => {
    base = await creerBaseMigree();
  });
  afterAll(async () => {
    await base.close();
  });

  it('aucune fonction SQL publique ne rend un texte interdit', async () => {
    const { rows } = await base.query<{ nom: string; corps: string }>(
      `select p.proname as nom, p.prosrc as corps from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`,
    );
    expect(rows.length).toBeGreaterThan(20);
    const trouves = rows.flatMap(({ nom, corps }) =>
      [...corps.replace(/--.*$/gm, '').matchAll(/'(?:[^']|'')*'/g)].flatMap((m) => defauts(m[0], INTERDITS).map((d) => `${nom} ${d}`)),
    );
    expect(trouves).toEqual([]);
  });

  it('aucun libellé de réglage', async () => {
    const { rows } = await base.query<{ cle: string; libelle: string }>('select cle, libelle from reglages');
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.flatMap((r) => defauts(r.libelle).map((d) => `${r.cle} ${d}`))).toEqual([]);
  });
});
