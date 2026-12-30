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
 * Lots 9.8 et 9.9 : à côté de la carte du CA de l'équipe, une carte de même forme pour le CA total (toutes les
 * ventes), avec son objectif. Rendu depuis la vraie base migrée, données inventées. Mardi 22/12/2026, 16 h 02 à Paris.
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
  await base.exec('delete from objectifs_totaux');
});
/** Objectif mensuel total de décembre : 4 000 €, donc 1 000 € par semaine. */
const saisir = (montant = 4000, mois = '2026-12-01') => base.query('insert into objectifs_totaux (mois, montant) values ($1, $2)', [mois, montant]);

const PAGES = { jour: () => import('@/app/page'), semaine: () => import('@/app/semaine/page'), mois: () => import('@/app/mois/page'), historique: () => import('@/app/historique/page'), kpi: () => import('@/app/kpi/page') };
async function rendre(page: keyof typeof PAGES, parametres: Record<string, string> = {}): Promise<string> {
  const { default: P } = (await PAGES[page]()) as { default: unknown };
  const html = await rendreComplet(await (P as (p: unknown) => Promise<ReactElement>)({ searchParams: Promise.resolve(parametres) }));
  expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);
  return html;
}
/** Les classes de la carte, et la suite de ses balises : la forme, sans les textes. */
const forme = (html: string, id: string) => new RegExp(`<section class="([^"]*)"[^>]*aria-labelledby="${id}"`).exec(html)?.[1];
const mot = (html: string) => texteVisible(html).replace(/\s+/g, ' ');
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return mot(m[0]).trim();
};
const rangee = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html)![0];
  return [...m.matchAll(/<tr[^>]*>.*?<\/tr>/gs)].map((x) => mot(x[0]).trim()).filter((t) => t.includes(TOTAL));
};
const constat = (html: string) => mot(/<div class="constat">.*?<\/div>/s.exec(html)![0]);

const MANQUANT = 'Aucun objectif saisi pour décembre. Le pourcentage d’atteinte s’affichera ensuite. Saisir l’objectif';

describe('KPI du jour', () => {
  it('semaine : la carte de l’équipe comme avant, celle du total à côté, avec les mêmes règles', async () => {
    await saisir();
    const html = await rendre('jour');
    const equipe = section(html, 't-semaine');
    expect(equipe).toMatch(/^CA de la semaine Voir la semaine 400,00 € sur 1 000 €, soit 40,0 %/);
    expect(equipe).toContain('Semaine précédente +50,0 %');
    expect(equipe).toContain('An dernier +100,0 %');
    expect(equipe).not.toMatch(/477,00|CA total/);
    const total = section(html, 't-semaine-total');
    expect(total).toMatch(/^CA total de la semaine \(toutes les ventes\) Voir la semaine 477,00 € sur 1 000 €, soit 47,7 %/);
    expect(total).toContain('où l’on devrait être ce soir');
    expect(total).toContain('Reste à faire 523,00 €');
    expect(total).toContain('Projection 1 480,00 €'); // 370 le lundi, un jour sur quatre
    expect(total).toContain('Semaine précédente +54,2 %'); // 370 face à 240
    expect(total).toContain('An dernier +85,0 %'); // 370 face à 200
    expect(html.replace(/[\u00a0\u202f]/g, ' ')).toContain('aria-label="47,7 % de l’objectif atteint, repère de ce soir : 50,0 %"');
    for (const [a, b] of [['t-semaine', 't-semaine-total'], ['t-jour', 't-jour-total'], ['t-mois', 't-mois-total']]) {
      expect(forme(html, a!)).toBeTruthy();
      expect(forme(html, b!)).toBe(forme(html, a!));
    }
    expect([...html.matchAll(/aria-labelledby="(t-(?:semaine|jour(?!n)|mois)[^"]*)"/g)].map((m) => m[1])).toEqual(['t-semaine', 't-semaine-total', 't-jour', 't-jour-total', 't-mois', 't-mois-total']);
  });

  it('jour et mois', async () => {
    await saisir();
    const html = await rendre('jour');
    expect(section(html, 't-jour')).toMatch(/^CA du jour 100,00 €.*lundi 21\/12 300,00 €/);
    expect(section(html, 't-jour')).not.toContain('107,00');
    expect(section(html, 't-jour-total')).toMatch(/^CA total du jour 107,00 €.*lundi 21\/12 370,00 €/); // vente en attente comprise
    expect(section(html, 't-mois')).toMatch(/^CA de décembre Voir le mois 610,00 €/);
    const mois = section(html, 't-mois-total');
    expect(mois).toMatch(/^CA total de décembre Voir le mois 727,00 € ?727 €/);
    expect(mois).toMatch(/Objectif 4 000 € Atteint 18,2 %, repère \d+,\d % Projection [\d ]+,\d\d €/);
  });

  it('sans objectif mensuel total : « Objectif manquant » et le lien vers les Réglages, jamais de pourcentage', async () => {
    const html = await rendre('jour');
    for (const id of ['t-semaine-total', 't-mois-total']) {
      const carte = section(html, id);
      expect(carte).toContain('Objectif manquant');
      expect(carte).toContain(MANQUANT);
    }
    expect(section(html, 't-semaine-total')).not.toMatch(/47,7|soit/);
    expect(html).toContain('href="/reglages?mois=2026-12#objectifs"');
  });

  it('tableau de la journée : une ligne de total sous l’équipe ; sur téléphone, sa propre carte', async () => {
    const html = await rendre('jour');
    expect(rangee(html, 't-journee')).toEqual([`${TOTAL} 107,00 €`]);
    const cartes = [...html.matchAll(/<article class="carte carte-personne carte-total">.*?<\/article>/gs)].map((m) => mot(m[0]).trim());
    expect(cartes).toHaveLength(2);
    expect(cartes[0]).toMatch(/^Équipe 100,00 €/);
    expect(cartes[0]).not.toContain('107,00');
    expect(cartes[1]).toBe(`${TOTAL} 107,00 €`);
  });

  it('jour passé : total du jour choisi et du jour ouvré d’avant', async () => {
    const jour = section(await rendre('jour', { jour: '2026-12-21' }), 't-jour-total');
    expect(jour).toMatch(/CA total de la journée 370,00 €.*vendredi 18\/12 0,00 €/);
  });

  it('constat : la phrase qui cite le CA de l’équipe cite ensuite le total', async () => {
    await regler('objectif_equipe_hebdo', 390);
    expect(constat(await rendre('jour'))).toMatch(/CA de la semaine : 400,00 €, pour un objectif de 390 €\. CA total \(toutes les ventes\) : 477,00 €\./);
  });

  it('total non lu : sa carte le dit, celle de l’équipe reste affichée', async () => {
    pannes = ['avancement_total', 'ca_jour_precedent_avec_total'];
    const html = await rendre('jour');
    expect(section(html, 't-semaine')).toContain('400,00 €');
    expect(mot(html).match(/CA total (de la semaine \(toutes les ventes\)|de décembre|du mois) Chiffre non lu/g)).toHaveLength(2);
  });
});

describe('Semaine en cours', () => {
  it('deux cartes de même forme : objectif, statut, reste, projection, écarts', async () => {
    await saisir();
    const html = await rendre('semaine');
    const equipe = section(html, 't-equipe');
    expect(equipe).toMatch(/400,00 € sur 1 000 €.*Reste à faire 600,00 €.*Projection 1 200,00 €/);
    expect(equipe).not.toMatch(/477,00|CA total/);
    const total = section(html, 't-total');
    expect(forme(html, 't-total')).toBe(forme(html, 't-equipe'));
    expect(total).toMatch(/^CA total \(toutes les ventes\).*Un peu en retard 477,00 € sur 1 000 €.*Reste à faire 523,00 €.*Projection 1 480,00 €/);
    expect(total).toContain('Face à la semaine précédente Semaine précédente +54,2 % 240,00 € au même stade');
    expect(total).toContain('Face à l’an dernier An dernier +85,0 % 200,00 € au même stade');
    expect(rangee(html, 't-personnes')).toEqual([`${TOTAL} - 477,00 € - - - +54,2 % +85,0 %`]);
    expect(rangee(html, 'detail-precedente')[0]).toMatch(/370,00 € 240,00 € \+130,00 € \+54,2 %/);
  });

  it('an dernier pas encore disponible : chaque carte dit pourquoi', async () => {
    await regler('debut_couverture_n1', 20260201);
    const html = await rendre('semaine');
    for (const id of ['t-equipe', 't-total']) expect(section(html, id)).toContain('Disponible à partir de février 2027');
    expect(rangee(html, 't-personnes')).toEqual([`${TOTAL} - 477,00 € - - - +54,2 %`]);
  });

  it('sans objectif, semaine passée, puis total non lu', async () => {
    expect(section(await rendre('semaine'), 't-total')).toMatch(/477,00 €.*Objectif manquant.*Aucun objectif saisi pour décembre/);
    await saisir();
    expect(section(await rendre('semaine', { jour: '2026-12-15' }), 't-total')).toMatch(/Non atteint.*240,00 € sur 1 000 €.*Il a manqué 760,00 €/);
    pannes = ['avancement_total'];
    const html = await rendre('semaine');
    expect(section(html, 't-equipe')).toContain('400,00 €');
    expect(section(html, 't-total')).toContain('Chiffre non lu');
  });

  it('constat', async () => {
    await regler('objectif_equipe_hebdo', 390);
    expect(constat(await rendre('semaine'))).toMatch(/CA : 400,00 €, pour un objectif de 390,00 €\. CA total \(toutes les ventes\) : 477,00 €\./);
  });
});

/** Les deux « Voir les valeurs » d'une courbe : titre, colonnes, et la ligne demandée. */
const valeurs = (html: string, id: string, periode: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html)![0];
  return [...m.matchAll(/<details class="calcul"><summary>(Voir les valeurs[^<]*)<\/summary>(.*?)<\/details>/gs)].map(([, titre, t]) => ({
    titre,
    colonnes: [...t!.matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].slice(1).map((c) => mot(c[1]!)),
    ligne: [...t!.matchAll(/<tr>(.*?)<\/tr>/gs)].map((r) => mot(r[1]!).trim()).find((r) => r.includes(periode)),
  }));
};
const traces = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html)![0];
  return new Set([...m.matchAll(/<path d="[^"]*" class="([^"]*)"/g)].map((x) => x[1]));
};

describe('Mois en cours', () => {
  it('cartes, comparaisons, tableau et détail', async () => {
    await saisir();
    const html = await rendre('mois');
    expect(section(html, 't-equipe')).toMatch(/610,00 €.*Nombre de ventes 4 /);
    expect(section(html, 't-equipe')).not.toContain('727,00');
    const total = section(html, 't-total');
    expect(forme(html, 't-total')).toBe(forme(html, 't-equipe'));
    expect(total).toMatch(/727,00 € sur 4 000 €, soit 18,2 %.*Reste à faire 3 273,00 €.*Nombre de ventes 8 Panier moyen 90,88 €/);
    expect(section(html, 't-comparaisons')).toMatch(/Face à novembre 2026 \+410,0 % 100,00 € après 15 jours ouvrés/);
    expect(section(html, 't-comparaisons')).not.toContain('110,00');
    const face = section(html, 't-comparaisons-total');
    expect(forme(html, 't-comparaisons-total')).toBe(forme(html, 't-comparaisons'));
    expect(face).toMatch(/Face à novembre 2026 \+463,6 % 110,00 € après 15 jours ouvrés/);
    const [ligne] = rangee(html, 't-personnes');
    expect(ligne).toContain('727,00 €');
    expect(ligne).toContain('+463,6 %');
  });

  it('courbe : la ligne du total, son rythme et son an dernier ; un « Voir les valeurs » pour chaque CA', async () => {
    await saisir();
    const html = await rendre('mois');
    expect(traces(html, 't-courbe')).toEqual(new Set(['trait', 'trait trait-reference', 'trait trait-repere', 'trait trait-total', 'trait trait-reference trait-total', 'trait trait-repere trait-total']));
    const [equipe, total] = valeurs(html, 't-courbe', '22/12');
    expect(equipe).toEqual({ titre: 'Voir les valeurs, équipe', colonnes: ['Équipe, décembre 2026', 'Équipe, décembre 2025', 'Rythme de l’objectif'], ligne: 'mardi 22/12 (en cours) 100,00 € 150,00 € 250,00 €' });
    expect(total).toEqual({ titre: 'Voir les valeurs, CA total', colonnes: ['CA total, décembre 2026', 'CA total, décembre 2025', 'Rythme de l’objectif total'], ligne: 'mardi 22/12 (en cours) 107,00 € 200,00 € 250,00 €' });
    expect(html).toContain('<title>lundi 21/12 : équipe 300,00 €, CA total 370,00 €</title>'.replaceAll(' €', '\u00a0€'));
    expect(section(html, 't-courbe')).toMatch(/Équipe, décembre 2026.*CA total, décembre 2026/); // légende
  });

  it('ventes hors courbe, week-end et jours fériés : celles du total aussi', async () => {
    await insererTransactions(base, [tx('2026-12-19', '30.00', 'Direct DPC'), tx('2026-12-25', '60.00', 'Direct DPC')]);
    try {
      const html = await rendre('mois', { jour: '2026-12-22' });
      expect(section(html, 't-courbe')).toContain('CA total du week-end : 30,00 €.');
      expect(section(html, 't-courbe')).toContain('CA total des jours fériés, hors courbe : vendredi 25/12 (60,00 €).');
    } finally {
      await base.exec(`delete from airtable_transactions where date_ca in ('2026-12-19', '2026-12-25')`);
    }
  });

  it('courbe sans objectif total : pas de ligne de rythme, les autres restent', async () => {
    const html = await rendre('mois');
    expect(traces(html, 't-courbe')).toContain('trait trait-total');
    expect(traces(html, 't-courbe')).not.toContain('trait trait-repere trait-total');
  });
});

describe('Historique', () => {
  it('chiffres clés du total dans leur propre carte, l’équipe comme avant', async () => {
    const html = await rendre('historique');
    const equipe = section(html, 't-equipe');
    expect(equipe).toMatch(/Dernière semaine complète.*?200,00 €.*Même semaine l’an dernier.*?100,00 €.*Écart.*?\+100,0 %/);
    const carte = section(html, 't-total');
    expect(carte).toMatch(/^CA total \(toutes les ventes\) .*Dernière semaine complète, du lundi 14\/12 au dimanche 20\/12 .*?240,00 €/);
    expect(carte).toMatch(/Même semaine l’an dernier .*?160,00 €.*Écart .*?\+50,0 %.*Meilleure semaine 240,00 €/);
    expect(constat(html)).toMatch(/CA : 200,00 €, pour un objectif de 1 000,00 €\. CA total \(toutes les ventes\) : 240,00 €\./);
  });

  it('courbe : le total, son an dernier, son objectif par semaine ; valeurs séparées', async () => {
    await saisir();
    const html = await rendre('historique');
    expect(traces(html, 't-equipe')).toEqual(new Set(['trait', 'trait trait-reference', 'trait trait-repere', 'trait trait-total', 'trait trait-reference trait-total', 'trait trait-repere trait-total']));
    const [equipe, total] = valeurs(html, 't-equipe', '14/12');
    expect(equipe!.titre).toBe('Voir les valeurs, équipe');
    expect(equipe!.ligne).toMatch(/200,00 € 100,00 € 1 000,00 €$/);
    expect(total!.colonnes).toEqual(['CA total, 12 derniers mois', 'CA total, un an plus tôt', 'Objectif du CA total, par semaine']);
    expect(total!.ligne).toMatch(/240,00 € 160,00 € 1 000,00 €$/);
  });

  it('total non lu : dit, sans effacer l’équipe', async () => {
    pannes = ['historique_total', 'historique_hebdo_total'];
    const html = await rendre('historique');
    expect(section(html, 't-equipe')).toMatch(/200,00 €/);
    expect(section(html, 't-equipe')).toContain('Courbe du CA total non lue');
    expect(section(html, 't-total')).toContain('non lu');
  });
});

describe('Vue détaillée', () => {
  it('CA de la période : le total dans sa propre carte, avec ses parts, sur ordinateur et téléphone', async () => {
    const html = await rendre('kpi', { periode: 'mois' });
    expect(section(html, 't-ca')).toMatch(/610 € ce mois/);
    expect(section(html, 't-ca')).not.toContain('727');
    const total = section(html, 't-ca-total');
    expect(forme(html, 't-ca-total')).toBe(forme(html, 't-ca'));
    expect(total).toMatch(/727 € ce mois.*Par spécialité.*Par format/);
    const volets = [...html.matchAll(/<details class="carte volet[^>]*>.*?<\/details>/gs)].map((m) => mot(m[0]).trim());
    expect(volets.find((v) => v.startsWith(TOTAL))).toMatch(/727 €/);
    expect(volets.find((v) => v.startsWith('D’où vient le CA'))).not.toContain('727');
  });
});
