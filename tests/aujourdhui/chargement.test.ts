import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { texteVisible } from '../aide/textes';

/* État « chargement » de la maquette (E_Chargement, ET_Chargement) : le titre de l'écran, un mot, la forme des cartes. */
let chemin = '/';
vi.mock('next/navigation', () => ({ usePathname: () => chemin }));
vi.mock('@/app/connexion/actions', () => ({ deconnexionAction: async () => undefined }));

async function rendre(ou: string): Promise<string> {
  chemin = ou;
  const { default: Chargement } = await import('@/app/loading');
  const html = renderToStaticMarkup(createElement(Chargement));
  return html.slice(html.indexOf('<main'));
}

describe('chargement', () => {
  it.each([['/', 'KPI du jour'], ['/semaine', 'Semaine en cours'], ['/kpi', 'Vue détaillée']])('%s : le titre « %s », « Chargement des données » visible, trois cartes', async (ou, titre) => {
    const html = await rendre(ou);
    expect(html).toContain(`<h1>${titre}</h1>`);
    expect(html).toMatch(/class="chargement" role="status"><svg.*?<\/svg>Chargement des données/);
    expect(html.match(/class="carte carte-(?:semaine|jour|mois)" aria-hidden="true"/g)).toHaveLength(3);
  });

  it('le tableau de la journée seulement sur KPI du jour ; aucun chiffre, aucun nom', async () => {
    expect(await rendre('/')).toContain('La journée, par commercial');
    expect(await rendre('/mois')).not.toContain('La journée');
    expect(texteVisible(await rendre('/'))).not.toMatch(/\d/);
  });
});
