import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/* Lot 9.6 : traits soulignés retirés, menu à la hauteur de l'écran sur ordinateur. */
const css = readFileSync('src/app/globals.css', 'utf8');
const regle = (selecteur: string, dans = css): string => {
  const m = new RegExp(`^\\s*${selecteur.replace(/[.\\-]/g, '\\$&')} \\{([^}]*)\\}`, 'm').exec(dans);
  if (!m) throw new Error(`règle ${selecteur} absente de globals.css`);
  return m[1]!;
};

describe('sans trait souligné', () => {
  it.each(['.lien-personne', '.lien-nom', '.lien-fiche', '.lien-ouvrir', '.deconnexion'])('%s', (classe) => {
    expect(regle(classe)).toMatch(/text-decoration: none;/);
    expect(css).not.toMatch(new RegExp(`\\${classe}[^{]*\\{[^}]*text-decoration: underline`));
  });

  it('chaque lien « Ouvrir » porte une de ces classes', () => {
    const fichiers = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/app/**/*.tsx'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    const liens = fichiers.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/<(a|Link)\b(?:(?!<\/\1>)[\s\S])*?>\s*(?:\{[^}]*)?[Oo]uvrir\b/g)].map((m) => ({ f, lien: m[0] })));
    expect(liens.length).toBeGreaterThanOrEqual(4);
    // Écran Alertes : la classe est calculée, contrôlée sur la page rendue (tests/alertes/ecran.test.ts).
    for (const { f, lien } of liens) expect(lien, f).toMatch(/lien-ouvrir|lien-fiche|className=\{classe\}/);
  });
});

describe('menu sur ordinateur', () => {
  const debut = css.indexOf('@media (min-width: 56.01rem)');
  const ordinateur = css.slice(debut, css.indexOf('\n}', debut));

  it('hauteur de l’écran, fixe pendant le défilement ; seuls les onglets défilent sur un écran bas', () => {
    expect(regle('.menu', ordinateur)).toMatch(/position: sticky; top: 0; height: 100vh;/);
    expect(regle('.menu nav', ordinateur)).toMatch(/min-height: 0; overflow-y: auto; scrollbar-width: thin;/);
    expect(regle('.menu-pied', css)).toContain('margin-top: auto');
  });

  it('rien de cela sur téléphone', () => {
    expect(css.replace(ordinateur, '')).not.toMatch(/position: sticky; top: 0; height: 100vh/);
  });
});

describe('pagination', () => {
  it('« 1 … 26 27 28 … 52 » tient dans la carte d’un téléphone de 360 px : les points prennent moins de place', () => {
    const telephone = css.slice(css.indexOf('@media (max-width: 56rem)'));
    expect(regle('.pagination li > span', telephone)).toMatch(/min-width: 1\.5rem;/);
  });

  it('les traits entre alertes passées ne touchent pas les numéros de page', () => {
    expect(css).not.toMatch(/^\.alertes-passees li \{/m);
    expect(regle('.alertes-passees ul > li')).toContain('border-top');
  });
});
