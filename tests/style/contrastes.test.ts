import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/* WCAG 2.1 AA : contrastes calculés sur les jetons réellement écrits dans globals.css, et cibles de 44 px. */
const css = readFileSync('src/app/globals.css', 'utf8');
const jeton = (nom: string): string => {
  const m = new RegExp(`--${nom}:\\s*(#[0-9a-f]{6})\\b`).exec(css);
  if (!m) throw new Error(`jeton --${nom} absent`);
  return m[1]!;
};
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contraste(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
}

describe('contrastes des jetons', () => {
  it('l’instrument : noir sur blanc 21, gris clair refusé', () => {
    expect(contraste('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contraste('#aaaaaa', '#ffffff')).toBeLessThan(4.5);
  });
  it.each([
    ...['texte', 'texte-second', 'texte-discret', 'marque', 'marque-fonce', 'erreur', 'succes', 'alerte'].flatMap((t) => [[t, 'surface'], [t, 'fond'], [t, 'survol']]),
    ['texte-second', 'trait-doux'], ['texte', 'trait-doux'], ['succes', 'succes-fond'], ['alerte', 'alerte-fond'], ['erreur', 'erreur-fond'], ['erreur', 'baisse-fond'], ['texte', 'baisse-fond'], ['texte-discret', 'baisse-fond'], ['marque', 'marque-fond'], ['marque-fonce', 'marque-fond'], ['surface', 'texte'], ['surface', 'marque'],
  ])('texte %s sur %s : 4,5 au moins', (texte, fond) => {
    expect(contraste(jeton(texte!), jeton(fond!))).toBeGreaterThanOrEqual(4.5);
  });
  it.each([['champ', 'surface'], ['champ', 'fond'], ['marque', 'fond'], ['marque', 'trait-doux'], ['serie-1', 'surface'], ['serie-2', 'surface'], ['serie-total', 'surface'], ['texte-second', 'surface'], ['erreur', 'surface'],
    ...['succes', 'barre-alerte', 'erreur'].map((t) => [t, 'trait-doux'])] as [string, string][])('élément %s sur %s : 3 au moins', (a, b) => {
    expect(contraste(jeton(a), jeton(b))).toBeGreaterThanOrEqual(3);
  });
});

describe('ligne du CA total', () => {
  const ecart = (a: string, b: string) => Math.hypot(...[1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)));
  it('sa couleur est une teinte du système, loin de l’équipe, de l’an dernier et des couleurs d’état', () => {
    const couleur = jeton('serie-total');
    expect(['teinte-2', 'teinte-3', 'teinte-4', 'teinte-5', 'teinte-7'].map(jeton)).toContain(couleur);
    for (const autre of ['serie-1', 'serie-2', 'marque', 'succes', 'alerte', 'barre-alerte', 'erreur']) expect(ecart(couleur, jeton(autre)), autre).toBeGreaterThan(50);
    expect(css).toMatch(/\.trait-total \{[^}]*stroke: var\(--serie-total\)/);
  });
});

describe('feuille de style', () => {
  it('une classe n’est définie qu’une fois hors des règles d’écran : aucun écran ne modifie le composant d’un autre', () => {
    const seules = [...css.matchAll(/^\.([a-z0-9-]+) \{/gm)].map((m) => m[1]!);
    expect(seules.length).toBeGreaterThan(50);
    expect(seules.filter((c, i) => seules.indexOf(c) !== i)).toEqual([]);
  });

  it('une seule courbe par taille d’écran : aucune règle ne réaffiche celle qui est masquée', () => {
    expect(css).toMatch(/\.hors-ordinateur[^{]*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.hors-telephone[^{]*\{[^}]*display:\s*none/);
    expect(css).not.toMatch(/\.courbe svg[^{]*\{[^}]*display:/);
  });

  it('cible tactile de 44 px, focus visible, mouvement réduit respecté', () => {
    expect(css).toMatch(/--cible:\s*44px/);
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--marque\)/);
    expect(css).toContain('prefers-reduced-motion');
    expect(css).not.toMatch(/outline:\s*(?:0|none)/);
  });
});
