import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, insererCommerciauxAppels, insererUtilisateursAircall, viderAppels } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { figerDate } from '../aide/horloge';
import { rendreComplet } from '../aide/rendu';
import { rpcPglite } from '../aide/rpc-pglite';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Lot 9.2b : Semaine en cours, Mois en cours et Historique, et leurs états (maquette Semaine, Mois,
 * Historique, T_, E_ et ET_), rendus depuis la vraie base migrée. Données inventées. « Maintenant » :
 * mardi 22/12/2026, 16 h 02 à Paris. Semaine de 4 jours ouvrés (vendredi férié), mois de 22.
 */
figerDate('2026-12-22T15:02:00Z');
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';

let base: PGlite;
let pannes: string[] = [];
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: async () => 'personne' }));
vi.mock('@/lib/ca/transport-recette', () => ({
  transportRecette: () => async (f: string, a: Record<string, unknown>) => {
    if (pannes.includes(f) || pannes.includes('*')) throw new Error('panne simulée');
    return rpcPglite(base, f, a);
  },
}));

beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
const collecte = (source: string, fin: string) =>
  base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '1 minute', $2, 'succes', 1, 'incrementale')`, [source, fin]);
const vente = (jour: string, montant: string, nom = 'Commercial A') => insererTransactions(base, [tx(jour, montant, nom)]);
const absence = (id: string, du: string, au: string) => rpcPglite(base, 'ajouter_absence', { p_auteur: 'auteur-factice', p_commercial: id, p_du: du, p_au: au });
const objectif = (id: string, montant: number, mois = '2026-12-01') => rpcPglite(base, 'enregistrer_objectif', { p_auteur: 'auteur-factice', p_commercial: id, p_mois: mois, p_montant: montant });
let n = 0;
const appels = async (utilisateur: string, debut: string, nb: number) => {
  for (let i = 0; i < nb; i++) await appelAircall(base, { utilisateur, debut: new Date(Date.parse(debut) + i * 60_000).toISOString(), conversation: 60, numero: `h-e-${++n}` });
};

beforeEach(async () => {
  pannes = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await base.exec('delete from alertes; delete from collect_runs; delete from absences; delete from journees_speciales; delete from airtable_transactions; delete from objectifs_mensuels; delete from objectifs_totaux;');
  await base.exec(`update reglages set valeur = case cle when 'objectif_equipe_hebdo' then 1000 when 'debut_couverture_n1' then 20260201 else valeur end`);
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  for (const s of ['airtable', 'aircall', 'flunter']) await collecte(s, '2026-12-22T15:00:00Z');
  await vente('2026-02-02', '1.00');
  await base.exec(`update airtable_transactions set cree_le = '2026-02-01T09:00:00Z'`);
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Page = (p: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement>;
const PAGES = { semaine: () => import('@/app/semaine/page'), mois: () => import('@/app/mois/page'), historique: () => import('@/app/historique/page'), reglages: () => import('@/app/reglages/page'), 'devis-clients': () => import('@/app/devis-clients/page') };
async function rendre(page: keyof typeof PAGES, parametres: Record<string, string> = {}): Promise<string> {
  const { default: P } = (await PAGES[page]()) as { default: unknown };
  const html = await rendreComplet(await (P as Page)({ searchParams: Promise.resolve(parametres) }));
  // Quel que soit l'état : aucun texte interdit, un seul titre principal, aucun identifiant en double.
  expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);
  expect(html.match(/<h1/g)).toHaveLength(1);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  return html;
}
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return m[0];
};
const rangee = (html: string, id: string, nom: string) => {
  const m = new RegExp(`<tr[^>]*><th scope="row">(?:<a [^>]*>)?${nom}.*?</tr>`, 's').exec(section(html, id));
  if (!m) throw new Error(`pas de ligne pour ${nom}`);
  return texteVisible(m[0]);
};
const mot = (html: string) => texteVisible(html).replace(/\s+/g, ' ');

describe('Semaine en cours', () => {
  it('équipe : CA, objectif, reste, projection, jours ouvrés ; comparaison absente expliquée', async () => {
    await vente('2026-12-21', '300.00');
    await vente('2026-12-22', '100.50', 'Commercial B');
    await vente('2026-12-22', '99.00', 'Freelance F');
    await vente('2026-12-14', '200.00');
    const html = await rendre('semaine');
    expect(html).toMatch(/<h1>Semaine en cours<\/h1><p>du lundi 21\/12 au dimanche 27\/12, 4 jours ouvrés<\/p>/);
    const carte = mot(section(html, 't-equipe'));
    expect(carte).toMatch(/400,50 € sur 1 000 € /); // sans les 99,00 € de la freelance
    expect(carte).toMatch(/Reste à faire 599,50 €/);
    expect(carte).toMatch(/Projection de fin de semaine Projection 1 200,00 €/);
    expect(carte).toMatch(/Face à la semaine précédente Semaine précédente \+50,0 % 200,00 € au même stade/);
    expect(carte).toContain('Disponible à partir de février 2027');
    // Colonne « An dernier » toujours là, avec l'état « pas encore disponible » ; freelance à part, avec son montant.
    expect(section(html, 't-personnes')).toMatch(/<th scope="col"[^>]*>Semaine précédente</);
    expect(section(html, 't-personnes')).toMatch(/<th scope="col"[^>]*>An dernier</);
    const tableau = mot(/<table.*?<\/table>/s.exec(section(html, 't-personnes'))![0]);
    expect(tableau.match(/Disponible à partir de février 2027/g)).toHaveLength(1); // dit une fois pour toute la colonne
    for (const c of ['Avancement', 'Objectif', 'Atteint', 'Reste']) expect(section(html, 't-personnes'), c).toMatch(new RegExp(`<th scope="col"[^>]*>${c}<`));
    expect(mot(section(html, 't-personnes'))).toContain('Comparaison avec l’an dernier disponible à partir du lundi 08/02/2027');
    expect(mot(section(html, 't-freelances'))).toMatch(/Freelance F 99,00 € 1 vente/);
    expect(mot(section(html, 't-freelances'))).not.toContain('Commercial A');
    expect(carte).toContain('Un peu en retard'); // équipe : journée en cours comprise, 80,1 % du repère
  });

  it('jour par jour : fait, en cours, ce qu’il faudrait, férié, week-end', async () => {
    await vente('2026-12-21', '300.00');
    await vente('2026-12-22', '100.00');
    const jours = [...section(await rendre('semaine'), 't-jours').matchAll(/<li.*?<\/li>/gs)].map((m) => mot(m[0]).trim());
    expect(jours).toHaveLength(6);
    expect(jours[0]).toMatch(/300,00 €.*lundi 21\/12.*fait/);
    expect(jours[1]).toMatch(/100,00 €.*mardi 22\/12.*en cours/);
    expect(jours[2]).toMatch(/300,00 €.*mercredi 23\/12.*il faudrait/); // 600 € sur deux jours
    expect(jours[3]).toMatch(/300,00 €.*jeudi 24\/12.*il faudrait/);
    expect(jours[4]).toMatch(/Férié.*vendredi 25\/12/);
    expect(jours[5]).toMatch(/0,00 €.*week-end compté ici/);
  });

  it('sans aucun objectif personnel : « pas encore disponible », jamais 0, avec le lien pour saisir', async () => {
    await vente('2026-12-21', '300.00');
    const html = await rendre('semaine');
    const a = rangee(html, 't-personnes', 'Commercial A');
    expect(a).toMatch(/Objectif pas encore disponible/);
    expect(a).not.toMatch(/\b0,00\s€|0,0\s%|Atteint|Décroche/);
    expect(section(html, 't-personnes')).toContain('href="/reglages?mois=2026-12#objectifs"');
  });

  it('avec objectifs : statut sur les jours terminés, congé, comparaison par personne, ordre par prénom, total de l’équipe', async () => {
    for (const id of [A, B, C]) await objectif(id, 2200); // 400,00 € chacun pour la semaine
    await vente('2026-12-14', '50.00');
    await vente('2026-12-21', '100.00'); // repère d'un jour terminé sur 4 : 100,00 €
    await vente('2026-12-21', '450.00', 'Commercial B');
    await absence(C, '2026-12-21', '2026-12-24');
    const html = await rendre('semaine');
    const a = rangee(html, 't-personnes', 'Commercial A').replace(/\s+/g, ' ');
    expect(a).toContain('Dans le rythme'); // l'ancienne règle, journée en cours comprise, disait « Décroche »
    expect(a).toMatch(/100,00 € 400 € 25,0 % 300 €/); // CA au centime, le reste à l'euro
    expect(a).toContain('+100,0 %');
    const b = rangee(html, 't-personnes', 'Commercial B').replace(/\s+/g, ' ');
    expect(b).toContain('Atteint');
    expect(b).toContain('Aucun CA alors');
    const c = rangee(html, 't-personnes', 'Commercial C').replace(/\s+/g, ' ');
    expect(c).toContain('En congé jusqu’au jeudi 24/12');
    expect(c).not.toContain('Décroche');
    expect(c).toMatch(/0,00 € 400 €\s*$/); // comparaison sans objet : case vide, jamais un écart de 100 %
    const noms = [...section(html, 't-personnes').matchAll(/<th scope="row">(?:<a [^>]*>)?([^<]+)/g)].map((m) => m[1]);
    expect(noms).toEqual(['Commercial A', 'Commercial B', 'Commercial C', 'Équipe', 'CA total (toutes les ventes)']);
    expect(rangee(html, 't-personnes', 'Équipe')).toMatch(/550,00\s€/);
    const cartes = mot(section(html, 't-personnes').split('cartes-telephone')[1]!);
    expect(cartes).toContain('25,0 % de 400 €');
    expect(cartes).toContain('Retour lundi 28/12');
    // Téléphone : les mêmes personnes en cartes, équipe comprise ou non, mêmes chiffres.
    expect(section(html, 't-personnes').match(/<article/g)).toHaveLength(3);
  });

  it('sans objectif, absente tous les jours terminés : case vide, jamais un écart de 100 %', async () => {
    await vente('2026-12-14', '50.00', 'Commercial C');
    expect(rangee(await rendre('semaine'), 't-personnes', 'Commercial C')).toContain('100,0');
    await absence(C, '2026-12-21', '2026-12-24');
    const c = rangee(await rendre('semaine'), 't-personnes', 'Commercial C');
    expect(c).toContain('En congé');
    expect(c).not.toContain('100,0');
  });

  it('rythme d’appels : moyenne de l’équipe, mentions « à surveiller », absents hors moyenne', async () => {
    await appels('501', '2026-12-21T08:00:00Z', 12);
    await appels('502', '2026-12-21T10:30:00Z', 4); // 11 h 30 : après l'heure limite
    const html = await rendre('semaine');
    const b = rangee(html, 't-rythme', 'Commercial B').replace(/\s+/g, ' ');
    expect(b.match(/à surveiller/g)).toHaveLength(3);
    expect(b).toContain('11 h 30, à surveiller');
    expect(texteVisible(html.slice(html.indexOf('rythme-telephone')))).not.toMatch(/\d, à surveiller/); // téléphone : la valeur seule
    expect(rangee(html, 't-rythme', 'Commercial A')).not.toContain('à surveiller');
    expect(rangee(html, 't-rythme', 'Moyenne équipe')).toMatch(/8,0/);
    await absence(B, '2026-12-21', '2026-12-21');
    expect(rangee(await rendre('semaine'), 't-rythme', 'Commercial B')).toMatch(/En congé, hors moyenne/);
  });

  it('semaine passée : titre daté, ni « en cours » ni « il faudrait », objectif jugé', async () => {
    await vente('2026-12-14', '200.00');
    const html = await rendre('semaine', { jour: '2026-12-16' });
    expect(html).toContain('<h1>Semaine du lundi 14/12 au dimanche 20/12</h1>');
    expect(mot(html)).toMatch(/L’objectif de la semaine n’a pas été atteint : il a manqué 800,00 €/);
    expect(mot(section(html, 't-jours'))).not.toMatch(/en cours|il faudrait/);
    expect(mot(section(html, 't-equipe'))).toMatch(/Non atteint.*Il a manqué 800,00 €/);
    expect(html).toContain('href="/semaine?jour=2026-12-07"');
  });

  it('semaine à venir : dite comme telle, sans tableau de zéros', async () => {
    const html = await rendre('semaine', { jour: '2027-01-06' });
    expect(mot(html)).toContain('Cette semaine n’a pas commencé.');
    expect(html).not.toContain('<table');
  });

  it('constat : les jours qui restent, le férié ; comparaisons sur les jours terminés, nommés', async () => {
    await vente('2026-12-21', '100.00');
    const html = await rendre('semaine');
    expect(mot(html)).toMatch(/Il manque 450,00 € par jour mercredi et jeudi pour atteindre l’objectif\./);
    expect(mot(html)).toMatch(/Il manque 450,00 € par jour mercredi et jeudi\. /); // téléphone
    expect(mot(html)).toMatch(/Vendredi 25\/12 est férié : il reste 2 jours ouvrés après aujourd’hui\./);
    expect(mot(section(html, 't-personnes'))).toMatch(/même nombre de jours ouvrés terminés : lundi\. Le CA du week-end est compté dans sa semaine\./);
  });
});

describe('Mois en cours', () => {
  it('sans objectif : CA, projection, ventes, panier ; « pas encore disponible » ; note de saisonnalité', async () => {
    await vente('2026-12-01', '300.00');
    await vente('2026-12-05', '40.00'); // samedi
    await vente('2026-12-22', '100.00');
    const html = await rendre('mois');
    expect(html).toMatch(/<h1>Mois en cours<\/h1><p><span class="hors-telephone">décembre 2026, 16 jours ouvrés sur 22, aujourd’hui compris<\/span>/);
    const carte = mot(section(html, 't-equipe'));
    expect(carte).toMatch(/440,00 €/);
    expect(carte).toMatch(/Objectif pas encore disponible/);
    expect(carte).toMatch(/Reste à faire Pas encore disponible/);
    expect(carte).toMatch(/Nombre de ventes 3/);
    expect(carte).toMatch(/Panier moyen 146,67 €/);
    expect(mot(html)).toContain('L’objectif du mois n’est pas encore disponible : 0 objectif saisi sur 3.');
    const comparaisons = mot(section(html, 't-comparaisons'));
    expect(comparaisons).toContain('L’ouverture des budgets DPC gonfle décembre et janvier.');
    expect(comparaisons).toContain('Disponible à partir de février 2027');
    expect(comparaisons).toMatch(/Face à décembre 2025/);
    expect(comparaisons).toMatch(/Face à novembre 2026/);
    expect(comparaisons).toMatch(/Les ventes d’avant février 2026 ne sont pas complètes\. Une comparaison serait fausse\./);
    expect(comparaisons.indexOf('novembre 2026')).toBeLessThan(comparaisons.indexOf('décembre 2025')); // ce qui est disponible d'abord
    expect(mot(section(html, 't-courbe'))).toMatch(/Ventes du week-end, hors courbe : 40,00 € \(samedi 05\/12\)/);
  });

  it('avec objectifs : pourcentage, reste, projection et statut par personne ; un objectif manquant ne fait pas de somme partielle', async () => {
    await objectif(A, 1000);
    await objectif(B, 1000);
    await vente('2026-12-01', '700.00');
    let html = await rendre('mois');
    expect(rangee(html, 't-personnes', 'Commercial A').replace(/\s+/g, ' ')).toMatch(/Dans le rythme 700,00 € 1 000 € 70,0 % 300 €/); // repère 68,2 %
    expect(rangee(html, 't-personnes', 'Commercial C')).toMatch(/Objectif pas encore disponible/);
    expect(mot(section(html, 't-equipe'))).toMatch(/Objectif pas encore disponible/);
    await objectif(C, 500);
    html = await rendre('mois');
    expect(mot(section(html, 't-equipe'))).toMatch(/700,00 € sur 2 500 €, soit 28,0 %/);
    expect(section(html, 't-personnes')).toMatch(/<th scope="col"[^>]*>An dernier</);
  });

  it('constat du mois : où il finirait, puis l’écart avec le mois précédent quand il existe', async () => {
    for (const id of [A, B, C]) await objectif(id, 100);
    await vente('2026-12-01', '290.00');
    await vente('2026-11-02', '200.00');
    const t = mot(await rendre('mois'));
    expect(t).toMatch(/Décembre finirait à [\d ]+ €, [\d ]+ € au-dessus de l’objectif\./);
    expect(t).toMatch(/Le mois progresse de 45,0 % face à novembre, à date équivalente\./);
  });

  it('courbe : jours qui décrochent nommés avec leur montant ; jour à venir jamais à 0', async () => {
    await vente('2026-12-14', '200.00');
    await vente('2026-12-15', '100.00'); // sous 70 % de 200 € par jour
    const courbe = section(await rendre('mois'), 't-courbe');
    expect(mot(courbe)).toMatch(/Jour qui décroche/);
    expect(courbe).toMatch(/<title>mardi 15\/12 : équipe 100,00\s€, CA total 100,00\s€, jour qui décroche<\/title>/);
    expect(courbe).toMatch(/<title>lundi 14\/12 : équipe 200,00\s€, CA total 200,00\s€<\/title>/);
    expect(courbe).not.toMatch(/<title>mercredi 23\/12/);
    expect(mot(courbe)).toMatch(/mercredi 23\/12 à venir/);
    expect(courbe).toMatch(/<text[^>]*>\d[\d\u00a0]*<\/text>/); // axe sans €, comme la maquette
    expect(courbe).not.toMatch(/<text class="axe" x="[^"]*" y="[^"]*" text-anchor="end">[^<]*€/);
    expect(mot(courbe)).toContain('Rythme de l’objectif');
    expect(courbe).toMatch(/<text class="axe fort"[^>]*>22</); // aujourd'hui en gras
  });

  it('mois passé : titre daté, sans note de saisonnalité hors décembre et janvier', async () => {
    const html = await rendre('mois', { jour: '2026-11-15' });
    expect(html).toContain('<h1>CA de novembre 2026</h1>');
    expect(mot(html)).not.toContain('budgets DPC');
  });
});

describe('Historique', () => {
  it('équipe, chiffres clés, note de saisonnalité, une courbe par personne à la même échelle, total sur 12 mois', async () => {
    await vente('2026-12-14', '1200.00');
    await vente('2026-12-15', '150.00', 'Commercial B');
    await vente('2026-06-10', '2000.00');
    await vente('2026-12-15', '77.00', 'Freelance F');
    const html = await rendre('historique');
    expect(html).toContain('<h1>Historique</h1>');
    const equipe = mot(section(html, 't-equipe'));
    expect(equipe).toMatch(/Dernière semaine complète, du lundi 14\/12 au dimanche 20\/12 .*?1 350,00 €/);
    expect(equipe).toMatch(/Meilleure semaine 2 000,00 €/);
    expect(mot(html)).toContain('L’ouverture des budgets DPC gonfle décembre et janvier.');
    expect(mot(html)).toMatch(/Comparaison avec l’an dernier disponible à partir du lundi 08\/02\/2027/); // C14 : semaine 5 de 2027 face au 26/01/2026, incomplète
    const personnes = section(html, 't-personnes');
    expect([...personnes.matchAll(/<h3><a [^>]*>([^<]+)/g)].map((m) => m[1])).toEqual(['Commercial A', 'Commercial B', 'Commercial C']);
    expect(mot(personnes)).toMatch(/3 201 € depuis le lundi 02\/02/); // moins de 52 semaines couvertes : jamais « sur 12 mois »
    expect(new Set([...personnes.matchAll(/data-max="([^"]+)"/g)].map((m) => m[1])).size).toBe(1);
    expect(mot(section(html, 't-freelances'))).toMatch(/77 €/);
    // Lot 9.6 : « Voir les valeurs » reste sous la courbe d'équipe, plus sous les cartes par personne.
    for (const id of ['t-personnes', 't-freelances']) expect(section(html, id)).not.toContain('<details');
    expect(section(html, 't-equipe')).toContain('Voir les valeurs');
    expect(equipe).toMatch(/Même semaine l’an dernier Face à l’an dernier Disponible à partir de février 2027/);
    expect(html).toMatch(/<text[^>]*>juil\.</);
    expect(html).toMatch(/<a class="retour hors-ordinateur" href="\/plus"/);
  });

  it('textes réduits : ni « S51 2026 », ni « N-1 », ni phrase répétée par courbe', async () => {
    await vente('2026-12-14', '1200.00');
    const t = mot(await rendre('historique'));
    expect(t).not.toMatch(/\bS\d{1,2} 20\d\d|N-1|M-1/);
    expect(t.match(/an dernier disponible à partir/g)).toHaveLength(1);
  });
});

describe('états communs aux trois pages', () => {
  const TOUTES = ['semaine', 'mois', 'historique'] as const;

  it.each(TOUTES)('%s, base en panne : carte d’erreur, aucun chiffre, bouton qui recharge cette page', async (page) => {
    pannes = ['*'];
    const html = await rendre(page, page === 'historique' ? {} : { jour: '2026-12-15' });
    expect(texteVisible(html)).toContain('Les données ne s’affichent pas.');
    expect(texteVisible(html)).not.toMatch(/€|\b0\b/);
    expect(html).toMatch(new RegExp(`<form(?=[^>]*action="/${page}")`));
    if (page !== 'historique') expect(html).toContain('<input type="hidden" name="jour" value="2026-12-15"/>');
  });

  it.each(TOUTES)('%s, ventes en retard : dit en tête et dans le constat, avec un bouton', async (page) => {
    await base.exec(`delete from collect_runs where source = 'airtable'`);
    await collecte('airtable', page === 'historique' ? '2026-12-18T09:00:00Z' : '2026-12-22T09:00:00Z');
    const html = await rendre(page);
    expect(texteVisible(html)).toContain('Ventes et devis en retard');
    expect(texteVisible(html)).toContain('Les ventes et les devis ne sont plus à jour depuis');
    expect(html).toContain('class="bandeau-retard"');
    expect(html).toMatch(new RegExp(`<form(?=[^>]*action="/${page}")[^>]*>.*?Réessayer<span class="hors-telephone"> maintenant`, 's'));
  });

  it.each([
    ['semaine', ['rythme_appels_semaine', 'ca_semaine_par_jour', 'comparaison_ca_avec_total', 'constat_periode'], /non lu/g, 5],
    ['mois', ['courbe_mois_avec_total', 'comparaison_ca_avec_total', 'constat_periode'], /non lu/g, 4],
    ['historique', ['historique_hebdo', 'constat_historique'], /non lu/g, 2],
  ] as const)('%s, une partie en panne : dite à sa place, le reste s’affiche', async (page, fonctions, motif, minimum) => {
    await vente('2026-12-14', '300.00');
    await vente('2026-12-21', '300.00');
    pannes = [...fonctions];
    const html = await rendre(page);
    expect(texteVisible(html).match(motif)!.length).toBeGreaterThanOrEqual(minimum);
    expect(texteVisible(html)).toMatch(/300,00\s€/);
    for (const f of fonctions) expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${f} : panne simulée`));
  });

  it('appels en retard : dit au-dessus du rythme d’appels, pas dans le constat du CA', async () => {
    await base.exec(`delete from collect_runs where source <> 'airtable'`);
    for (const s of ['aircall', 'flunter']) await collecte(s, '2026-12-22T09:00:00Z');
    const html = await rendre('semaine');
    expect(mot(section(html, 't-rythme'))).toContain('Appels arrêtés à 10 h 00');
    expect(texteVisible(html)).not.toContain('Les ventes et les devis ne sont plus à jour');
    expect(texteVisible(html)).toContain('Les appels ne sont plus à jour depuis');
  });
});

describe('Réglages (lot 9.4a), comme la maquette', () => {
  const champ = (html: string, nom: string) => new RegExp(`<input[^>]*name="${nom}"[^>]*>`).exec(html)?.[0];
  const reglages = (modifications: object) => rpcPglite(base, 'enregistrer_reglages_ecran', { p_auteur: 'auteur-factice', p_modifications: modifications });

  it('cartes dans l’ordre de la maquette, titre, accès, retour vers Plus sur téléphone', async () => {
    const html = await rendre('reglages');
    expect([...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => m[1])).toEqual(['Objectifs', 'Alertes', 'Appels et clients', 'Absences', 'Journées spéciales', 'Repères et comparaisons', 'Historique des modifications']);
    expect(html).toMatch(/<h1>Réglages<\/h1><p>modifiables par les personnes autorisées<\/p>/);
    expect(html).toMatch(/<a[^>]*class="retour hors-ordinateur"[^>]*href="\/plus"/);
  });

  it('objectifs : mois en cours, un champ par personne de l’équipe, total quand tout est saisi', async () => {
    await objectif(A, 8000);
    let html = await rendre('reglages');
    expect(html).toContain('id="objectifs"');
    expect(html).toMatch(/<option value="2026-12-01" selected="">Décembre 2026<\/option><option value="2027-01-01">Janvier 2027<\/option>/);
    expect(champ(html, `objectif:${A}`)).toMatch(/value="8\s000"/);
    expect(champ(html, `objectif:${B}`)).toContain('value=""');
    expect(html).not.toContain('objectif:recCOMMERCIALF01');
    expect(mot(html)).toContain('Total : pas encore disponible, 1 sur 3 saisis');
    expect(mot(html)).toContain('Reprendre ces objectifs en janvier 2027');
    await objectif(B, 700.5);
    await objectif(C, 300);
    html = await rendre('reglages');
    expect(champ(html, 'objectif_total')).toContain('value=""');
    expect(mot(html)).toContain('Objectif mensuel total');
    await base.exec(`insert into objectifs_totaux (mois, montant) values ('2026-12-01', 90000)`);
    expect(champ(await rendre('reglages'), 'objectif_total')).toMatch(/value="90\s000"/);
    expect(mot(html)).toMatch(/Total : 9\s000,50 €/);
  });

  it('mois par l’adresse, même passé ; adresse illisible : mois en cours', async () => {
    await objectif(A, 8000, '2026-10-01');
    const octobre = await rendre('reglages', { mois: '2026-10' });
    expect(octobre).toContain('<option value="2026-10-01" selected="">Octobre 2026</option>');
    expect(champ(octobre, `objectif:${A}`)).toMatch(/value="8\s000"/);
    expect(mot(octobre)).toContain('Reprendre ces objectifs en novembre');
    expect(await rendre('reglages', { mois: 'x' })).toContain('<option value="2026-12-01" selected="">');
  });

  it('alertes : une ligne par alerte de la maquette, sans champ que le moteur ne lit pas', async () => {
    const html = await rendre('reglages');
    const carte = section(html, 't-alertes');
    expect([...carte.matchAll(/<legend>(.*?)<\/legend>/g)].map((m) => m[1])).toEqual([
      'Équipe en retard le mercredi', 'Commercial en retard à mi-mois', 'Premier appel tardif', 'Activité du jour en baisse', 'Semaine en baisse face à l’an dernier', 'Devis non signé', 'Plusieurs jours sans vente',
    ]);
    expect([...carte.matchAll(/name="reglage:([^"]+)"/g)].map((m) => m[1])).toEqual([
      'heure_brief_matin', 'heure_fin_brief_matin', 'delai_expiration_envoi_heures', 'seuil_alerte_mercredi_pct', 'heure_alerte_mercredi', 'seuil_mi_mois_pct', 'heure_limite_premier_appel',
      'seuil_baisse_activite_pct', 'jours_min_moyenne_activite', 'seuil_baisse_n1_pct', 'seuil_devis_jours', 'jours_sans_vente',
    ]);
    expect(carte).not.toContain('type="checkbox"');
    expect(champ(carte, 'reglage:heure_brief_matin')).toMatch(/type="time"[^>]*value="09:00"/);
    expect(champ(carte, 'reglage:seuil_mi_mois_pct')).toContain('value="50"');
  });

  it('absences : état du jour, retour au travail, suppression nommée', async () => {
    await absence(A, '2026-12-21', '2026-12-24');
    await absence(B, '2027-01-04', '2027-01-08');
    await absence(C, '2026-11-30', '2026-12-02');
    const carte = section(await rendre('reglages'), 't-absences');
    expect(mot(carte)).toMatch(/Commercial B .*du lundi 04\/01\/2027 au vendredi 08\/01\/2027 .*À venir.*Commercial A .*du lundi 21\/12 au jeudi 24\/12 .*retour le lundi 28\/12 .*En cours.*Commercial C .*Terminée/);
    expect(carte).toContain('aria-label="Supprimer l’absence de Commercial A, du lundi 21/12 au jeudi 24/12"');
  });

  it('historique : quand, qui, réglage, avant, après, sur ordinateur et sur téléphone ; écriture technique nommée', async () => {
    await objectif(A, 8000);
    await reglages({ reglages: { objectif_equipe_hebdo: 12000 } });
    const carte = section(await rendre('reglages'), 't-historique');
    expect([...carte.matchAll(/<th scope="col">(.*?)<\/th>/g)].map((m) => m[1])).toEqual(['Quand', 'Qui', 'Réglage', 'Avant', 'Après']);
    expect(mot(carte)).toMatch(/auteur-factice Objectif d’équipe par semaine 1\s000\s€ 12\s000\s€/);
    expect(mot(carte)).toMatch(/auteur-factice Objectif de décembre, Commercial A aucun 8\s000\s€/);
    expect(mot(carte)).toMatch(/Objectif d’équipe par semaine 1\s000\s€ devient 12\s000\s€/);
    expect(mot(carte)).toContain('mise à jour technique');
  });

  it('rien à enregistrer : la barre n’est pas affichée', async () => {
    expect(await rendre('reglages')).not.toContain('non enregistrée');
  });

  it.each([
    ['liste_objectifs', 'Objectifs personnels illisibles', 'reglage:objectif_equipe_hebdo'],
    ['liste_objectifs_totaux', 'Objectif mensuel total illisible', `objectif:${A}`],
    ['liste_absences', 'Absences illisibles', 'reglage:objectif_equipe_hebdo'],
    ['liste_journees_speciales', 'Journées spéciales illisibles', 'reglage:objectif_equipe_hebdo'],
    ['liste_reglages', 'Réglages illisibles', `objectif:${A}`],
    ['journal_reglages', 'Historique illisible', 'reglage:objectif_equipe_hebdo'],
  ])('%s en panne : dit dans sa carte, le reste s’affiche', async (panne, message, reste) => {
    pannes = [panne];
    const html = await rendre('reglages');
    expect(mot(html)).toContain(message);
    expect(champ(html, reste)).toBeDefined();
  });
});

describe('Devis et Réglages : mêmes états que les autres écrans (lot 9.4c)', () => {
  it.each(['devis-clients', 'reglages'] as const)('%s, base en panne : carte d’erreur, aucun chiffre, bouton qui recharge cette page', async (page) => {
    pannes = ['*'];
    const html = await rendre(page);
    expect(texteVisible(html)).toContain('Les données ne s’affichent pas.');
    expect(texteVisible(html)).not.toMatch(/€|illisible/);
    expect(html).toMatch(new RegExp(`<form(?=[^>]*action="/${page}")`));
    expect(html).not.toContain('name="reglage:');
  });

  it('devis, ventes et devis en retard : dit en tête et dans le bandeau, avec un bouton', async () => {
    await base.exec(`delete from collect_runs where source = 'airtable'`);
    await collecte('airtable', '2026-12-22T09:00:00Z');
    const html = await rendre('devis-clients');
    expect(texteVisible(html)).toContain('Ventes et devis en retard');
    expect(html).toContain('class="bandeau-retard"');
    expect(html).toMatch(/<form(?=[^>]*action="\/devis-clients")/);
  });

  it('devis, seuls les appels en retard : pas de bandeau, cet écran ne montre aucun appel', async () => {
    await base.exec(`delete from collect_runs where source <> 'airtable'`);
    for (const s of ['aircall', 'flunter']) await collecte(s, '2026-12-22T09:00:00Z');
    expect(await rendre('devis-clients')).not.toContain('class="bandeau-retard"');
  });

  it('devis, une partie en panne : dite à sa place, le reste s’affiche', async () => {
    pannes = ['signature_devis'];
    const html = await rendre('devis-clients');
    expect(texteVisible(html)).toContain('Chiffres non lus');
    expect(texteVisible(html)).toContain('Aucun devis en attente.');
  });

  it('aucun devis en attente ni archivé : dit en toutes lettres, sans liste vide', async () => {
    await base.exec('delete from airtable_devis');
    const html = await rendre('devis-clients');
    expect(texteVisible(html)).toContain('Aucun devis en attente.');
    expect(texteVisible(html)).toContain('Aucun devis archivé.');
    expect(html).not.toContain('<ul></ul>');
  });
});
