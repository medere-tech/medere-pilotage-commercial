import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciauxAppels, insererUtilisateursAircall } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { figerDate } from '../aide/horloge';
import { rendreComplet } from '../aide/rendu';
import { rpcPglite } from '../aide/rpc-pglite';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Lot 9.8 : partout où le CA de l'équipe est affiché, le CA total (toutes les ventes) est juste à côté, avec
 * ses pourcentages. Rendu depuis la vraie base migrée, données inventées. Mardi 22/12/2026, 16 h 02 à Paris.
 */
figerDate('2026-12-22T15:02:00Z');
const TOTAL = 'CA total (toutes les ventes)';
let base: PGlite;
let pannes: string[] = [];
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({
  transportRecette: () => async (f: string, a: Record<string, unknown>) => {
    if (pannes.includes(f)) throw new Error('panne simulée');
    return rpcPglite(base, f, a);
  },
}));

const regler = (cle: string, valeur: number) => base.query('update reglages set valeur = $2 where cle = $1', [cle, valeur]);
beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  for (const s of ['airtable', 'aircall', 'flunter'])
    await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, '2026-12-22T14:59:00Z', '2026-12-22T15:00:00Z', 'succes', 1, 'incrementale')`, [s]);
  await insererTransactions(base, [
    tx('2026-12-21', '300.00', 'Commercial A'), tx('2026-12-21', '50.00', 'Direct DPC'), tx('2026-12-21', '20.00', 'Freelance F'),
    tx('2026-12-22', '100.00', 'Commercial B'), tx('2026-12-22', '7.00', ''), // en attente d'attribution
    tx('2026-12-14', '200.00', 'Commercial A'), tx('2026-12-14', '40.00', 'Direct DPC'), tx('2026-12-01', '10.00', 'Commercial B'),
    tx('2026-11-02', '100.00', 'Commercial A'), tx('2026-11-02', '10.00', 'Personne Inconnue'),
    tx('2025-12-22', '150.00', 'Commercial A'), tx('2025-12-22', '50.00', 'Direct DPC'), tx('2025-12-15', '100.00', 'Commercial A'), tx('2025-12-15', '60.00', 'Direct DPC'),
    tx('2025-01-02', '1.00', 'Commercial A'),
  ]);
  await base.exec(`update airtable_transactions set cree_le = '2025-01-01T09:00:00Z'`);
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  pannes = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await regler('objectif_equipe_hebdo', 1000);
  await regler('debut_couverture_n1', 20250101);
});

const PAGES = { jour: () => import('@/app/page'), semaine: () => import('@/app/semaine/page'), mois: () => import('@/app/mois/page'), historique: () => import('@/app/historique/page'), kpi: () => import('@/app/kpi/page') };
async function rendre(page: keyof typeof PAGES, parametres: Record<string, string> = {}): Promise<string> {
  const { default: P } = (await PAGES[page]()) as { default: unknown };
  const html = await rendreComplet(await (P as (p: unknown) => Promise<ReactElement>)({ searchParams: Promise.resolve(parametres) }));
  expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);
  return html;
}
const mot = (html: string) => texteVisible(html).replace(/\s+/g, ' ');
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return mot(m[0]);
};
const rangee = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html)![0];
  return [...m.matchAll(/<tr[^>]*>.*?<\/tr>/gs)].map((x) => mot(x[0]).trim()).filter((t) => t.includes(TOTAL));
};
const constat = (html: string) => mot(/<div class="constat">.*?<\/div>/s.exec(html)![0]);

describe('KPI du jour', () => {
  it('semaine, jour et mois : le total à côté de l’équipe, dans le même style', async () => {
    const html = await rendre('jour');
    const semaine = section(html, 't-semaine');
    expect(semaine).toMatch(/CA équipe 400,00 € sur 1 000 €.*CA total \(toutes les ventes\) 477,00 €/);
    expect(semaine).toContain('Semaine précédente +50,0 %');
    expect(semaine).toContain('Semaine précédente, CA total +54,2 %'); // 370 face à 240
    expect(semaine).toContain('An dernier +100,0 %');
    expect(semaine).toContain('An dernier, CA total +85,0 %'); // 370 face à 200
    const jour = section(html, 't-jour');
    expect(jour).toMatch(/CA équipe 100,00 €.*CA total \(toutes les ventes\) 107,00 €/); // vente en attente comprise
    expect(jour).toContain('lundi 21/12 300,00 €');
    expect(jour).toContain('lundi 21/12, CA total 370,00 €');
    expect(section(html, 't-mois')).toMatch(/CA équipe 610,00 €.*CA total \(toutes les ventes\) 727,00 €/);
    // Même balise, même classe : même taille et même relief.
    for (const montants of [['400,00', '477,00'], ['100,00', '107,00']]) {
      const [e, t] = montants.map((m) => new RegExp(`<p class="([^"]*)"><strong>${m}[\\s\\u00a0\\u202f]€</strong>`).exec(html)?.[1]);
      expect(e).toBeTruthy();
      expect(t).toBe(e);
    }
  });

  it('tableau de la journée : une ligne de total sous l’équipe, sur ordinateur et téléphone', async () => {
    const html = await rendre('jour');
    expect(rangee(html, 't-journee')).toEqual([`${TOTAL} 107,00 €`]);
    expect(mot(/<article class="carte carte-personne carte-total">.*?<\/article>/s.exec(html)![0])).toMatch(/Équipe 100,00 € CA total \(toutes les ventes\) 107,00 €/);
  });

  it('jour passé : total du jour choisi et du jour ouvré d’avant', async () => {
    const jour = section(await rendre('jour', { jour: '2026-12-21' }), 't-jour');
    expect(jour).toMatch(/300,00 €.*CA total \(toutes les ventes\) 370,00 €/);
    expect(jour).toMatch(/vendredi 18\/12, CA total 0,00 €/);
  });

  it('constat : la phrase qui cite le CA de l’équipe cite ensuite le total', async () => {
    await regler('objectif_equipe_hebdo', 390);
    expect(constat(await rendre('jour'))).toMatch(/CA de la semaine : 400,00 €, pour un objectif de 390 €\. CA total \(toutes les ventes\) : 477,00 €\./);
  });

  it('total non lu : l’écran le dit, le CA de l’équipe reste affiché', async () => {
    pannes = ['avancement_par_personne', 'ca_jour_precedent_avec_total'];
    expect(section(await rendre('jour'), 't-semaine')).toMatch(/400,00 €.*CA total \(toutes les ventes\) non lu/);
  });
});

describe('Semaine en cours', () => {
  it('carte, écarts, tableau par commercial et détail en euros', async () => {
    const html = await rendre('semaine');
    const carte = section(html, 't-equipe');
    expect(carte).toMatch(/400,00 € sur 1 000 €.*CA total \(toutes les ventes\) 477,00 €/);
    expect(carte).toContain('Face à la semaine précédente, CA total Semaine précédente, CA total +54,2 % 240,00 € au même stade');
    expect(carte).toContain('Face à l’an dernier, CA total An dernier, CA total +85,0 % 200,00 € au même stade');
    expect(rangee(html, 't-personnes')).toEqual([`${TOTAL} - 477,00 € - - - +54,2 % +85,0 %`]);
    expect(rangee(html, 'detail-precedente')[0]).toMatch(/370,00 € 240,00 € \+130,00 € \+54,2 %/);
  });

  it('objectif, jauge, reste et projection restent ceux de l’équipe', async () => {
    const carte = section(await rendre('semaine'), 't-equipe');
    expect(carte).toContain('Reste à faire 600,00 €');
    expect(carte).toContain('Projection de fin de semaine Projection 1 200,00 €');
  });

  it('an dernier pas encore disponible : dit une fois, sans ligne vide pour le total', async () => {
    await regler('debut_couverture_n1', 20260201);
    const html = await rendre('semaine');
    const carte = section(html, 't-equipe');
    expect(carte).toContain('Disponible à partir de février 2027');
    expect(carte).not.toContain('An dernier, CA total');
    expect(rangee(html, 't-personnes')).toEqual([`${TOTAL} - 477,00 € - - - +54,2 %`]);
  });

  it('constat', async () => {
    await regler('objectif_equipe_hebdo', 390);
    expect(constat(await rendre('semaine'))).toMatch(/CA : 400,00 €, pour un objectif de 390,00 €\. CA total \(toutes les ventes\) : 477,00 €\./);
  });
});

describe('Mois en cours', () => {
  it('carte, comparaisons, tableau et détail', async () => {
    const html = await rendre('mois');
    expect(section(html, 't-equipe')).toMatch(/610,00 €.*CA total \(toutes les ventes\) 727,00 €/);
    const face = section(html, 't-comparaisons');
    expect(face).toMatch(/Face à novembre 2026 \+410,0 % 100,00 € après 15 jours ouvrés/);
    expect(face).toMatch(/Face à novembre 2026, CA total \+463,6 % 110,00 € après 15 jours ouvrés/);
    expect(face).toMatch(/Face à décembre 2025, CA total/);
    const [ligne] = rangee(html, 't-personnes');
    expect(ligne).toContain('727,00 €');
    expect(ligne).toContain('+463,6 %');
    expect(ligne).not.toMatch(/\d+ - $|Pas de vente/);
  });
});

describe('Historique', () => {
  it('dernière semaine, an dernier, écart et meilleure semaine, pour toutes les ventes', async () => {
    const html = await rendre('historique');
    const carte = section(html, 't-equipe');
    expect(carte).toMatch(/Dernière semaine complète, CA total .*?240,00 €/);
    expect(carte).toMatch(/Même semaine l’an dernier, CA total .*?160,00 €/);
    expect(carte).toMatch(/Écart, CA total .*?\+50,0 %/); // l'équipe : 200 face à 100
    expect(carte).toMatch(/Meilleure semaine, CA total 240,00 €/);
    expect(constat(html)).toMatch(/CA : 200,00 €, pour un objectif de 1 000,00 €\. CA total \(toutes les ventes\) : 240,00 €\./);
  });

  it('total non lu : dit, sans effacer l’équipe', async () => {
    pannes = ['historique_total'];
    expect(section(await rendre('historique'), 't-equipe')).toMatch(/200,00 €.*CA total .*?non lu/);
  });
});

describe('Vue détaillée', () => {
  it('CA de la période : le total à côté, sur ordinateur et téléphone', async () => {
    const html = await rendre('kpi', { periode: 'mois' });
    expect(section(html, 't-ca')).toMatch(/610 € ce mois.*727 € CA total \(toutes les ventes\)/);
    expect(mot(html)).toMatch(/CA total \(toutes les ventes\) 727 €/);
  });
});
