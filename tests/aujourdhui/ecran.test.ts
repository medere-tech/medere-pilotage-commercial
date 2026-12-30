import type { PGlite } from '@electric-sql/pglite';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { appelAircall, insererCommerciauxAppels, insererUtilisateursAircall, viderAppels } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { devis, insererDevis } from '../aide/donnees-devis-clients';
import { figerDate } from '../aide/horloge';
import { rendreComplet } from '../aide/rendu';
import { rpcPglite } from '../aide/rpc-pglite';
import { defauts, texteVisible } from '../aide/textes';

/*
 * Lot 9.1b : l'écran Aujourd'hui et ses états (maquette Main, T_, E_ et ET_), rendus depuis la vraie base
 * migrée. Données inventées. « Maintenant » : mardi 22/12/2026, 16 h 02 à Paris.
 */
const MAINTENANT = '2026-12-22T15:02:00Z';
figerDate(MAINTENANT);
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const S = '\u00a0';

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
beforeEach(async () => {
  pannes = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await base.exec('delete from alertes; delete from collect_runs; delete from absences; delete from journees_speciales; delete from airtable_transactions; delete from objectifs_mensuels;');
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function collecte(source: string, fin: string): Promise<void> {
  await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '1 minute', $2, 'succes', 1, 'incrementale')`, [source, fin]);
}
const toutAJour = async () => {
  for (const s of ['airtable', 'aircall', 'flunter']) await collecte(s, '2026-12-22T15:00:00Z');
};
const appel = (utilisateur: string, debut: string, conversation = 60) => appelAircall(base, { utilisateur, debut, conversation, numero: `h-${debut}` });
const vente = (jour: string, montant: string, nom = 'Commercial A') => insererTransactions(base, [tx(jour, montant, nom)]);
const absence = (id: string, du: string, au: string) => rpcPglite(base, 'ajouter_absence', { p_auteur: 'auteur-factice', p_commercial: id, p_du: du, p_au: au });

async function rendre(parametres: Record<string, string> = {}): Promise<string> {
  const { default: Page } = await import('@/app/page');
  return rendreComplet((await Page({ searchParams: Promise.resolve(parametres) })) as ReactElement);
}
/** Partie du tableau (ordinateur) d'une personne. */
const rangee = (html: string, nom: string) => {
  const m = new RegExp(`<tr><th scope="row">(?:<a [^>]*>)?${nom}.*?</tr>`).exec(html);
  if (!m) throw new Error(`pas de ligne pour ${nom}`);
  return texteVisible(m[0]);
};
const section = (html: string, id: string) => {
  const m = new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`, 's').exec(html);
  if (!m) throw new Error(`pas de section ${id}`);
  return m[0];
};
/** Quel que soit l'état, aucun texte interdit. */
const propre = (html: string) => expect(texteVisible(html).split('\n').flatMap((l) => defauts(l))).toEqual([]);

describe('journée en cours', () => {
  beforeEach(async () => {
    await toutAJour();
    await vente('2026-02-02', '1.00'); // début de l'historique du CA
    await base.exec(`update airtable_transactions set cree_le = '2026-02-02T09:00:00Z'`);
    await vente('2026-12-21', '500.00');
    await vente('2026-12-22', '1234.50');
    await vente('2026-12-22', '99.00', 'Freelance F');
    await appel('501', '2026-12-22T10:41:00Z'); // 11 h 41 : après l'heure limite de 11 h 00
    await appel('501', '2026-12-22T13:41:00Z');
    await appel('502', '2026-12-22T08:00:00Z');
    await insererDevis(base, [devis('envoye', '2026-12-22T09:00:00Z', '300.00', A)]);
  });

  it('en-tête : date, heure, heures de mise à jour ; un seul h1 ; menu sur KPI du jour', async () => {
    const html = await rendre();
    propre(html);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(`mardi 22/12, 16${S}h${S}02`);
    expect(texteVisible(html)).toMatch(/À jour/);
    expect(html).toMatch(/<a aria-current="page" href="\/">|<a[^>]*href="\/"[^>]*aria-current="page"/);
  });

  it('semaine et jour : chiffres de la base, équipe seule, comparaison absente expliquée', async () => {
    const html = await rendre();
    const semaine = texteVisible(section(html, 't-semaine'));
    expect(semaine).toMatch(/1\s734,50\s€/); // sans les 99,00 € de la freelance
    expect(semaine).toMatch(/2 jours ouvrés sur 4 \(vendredi 25\/12 férié\)/);
    expect(semaine).toContain('Disponible à partir de février 2027');
    const jour = texteVisible(section(html, 't-jour'));
    expect(jour).toMatch(/1\s234,50\s€/);
    expect(jour).toMatch(/lundi 21\/12[\s\S]*500,00\s€/);
    expect(section(html, 't-jour')).toMatch(/undi 21\/12/);
    expect(jour).toMatch(/1, pour 300,00\s€/); // carte : au centime
    expect(texteVisible(section(html, 't-mois'))).toMatch(/CA de décembre[\s\S]*Objectif\s+pas encore disponible/);
  });

  it('par commercial : tardif seulement après l’heure limite, suivi du CA seulement, total de la base, freelances à part', async () => {
    const html = await rendre();
    const a = rangee(html, 'Commercial A');
    expect(a).toContain(`11${S}h${S}41, tardif`);
    expect(a).toContain(`dès 11${S}h${S}42`);
    expect(rangee(html, 'Commercial B')).not.toContain('tardif');
    expect(rangee(html, 'Commercial C')).toContain('Suivi sur le CA seulement');
    expect(rangee(html, 'Équipe')).toMatch(/1\s234,50\s€/);
    expect(rangee(html, 'Équipe')).toMatch(/2\u00a0h\u00a058\s+Commercial A/); // le plus long trou, et de qui
    const freelances = section(html, 't-freelances');
    expect(freelances).toMatch(/99,00\s€/);
    expect(section(html, 't-journee')).not.toContain('Freelance F');
    // Téléphone : les mêmes personnes, en cartes.
    expect(html.match(/carte-personne/g)).toHaveLength(6); // les personnes, l'équipe et le CA total
  });

  it('journée spéciale : dite à l’écran, et plus de « tardif »', async () => {
    await base.exec(`insert into journees_speciales (jour, libelle) values ('2026-12-22', 'Rencontres factices')`);
    const html = await rendre();
    propre(html);
    expect(texteVisible(html)).toContain('Journée spéciale : Rencontres factices.');
    expect(rangee(html, 'Commercial A')).not.toContain('tardif');
  });

  it('congé : étiquette et retour à la place des appels ; sans appel : dit comme tel', async () => {
    await base.exec(`delete from aircall_calls where aircall_user_id = '502'`);
    expect(rangee(await rendre(), 'Commercial B')).toContain('Sans appel aujourd’hui');
    await absence(B, '2026-12-22', '2026-12-24');
    const b = rangee(await rendre(), 'Commercial B');
    expect(b).toContain('En congé');
    expect(b).toContain('Retour lundi 28/12');
    expect(b).not.toContain('Sans appel');
    expect(b).not.toMatch(/€|\b0\b/); // en congé et sans vente : cellules vides, comme la maquette
  });

  it('tableau : montants des devis à l’euro, zéros atténués, plus long trou signalé', async () => {
    const html = await rendre();
    expect(rangee(html, 'Commercial A')).toMatch(/1\s+300\u00a0€/);
    expect(section(html, 't-journee')).toMatch(/class="tardif">2\u00a0h\u00a058</);
    expect(section(html, 't-journee')).toContain('class="nul">0<');
  });

  it('téléphone : heure de mise à jour sur une ligne, cartes courtes du jour et du mois', async () => {
    const html = await rendre();
    expect(texteVisible(html)).toContain(`16${S}h${S}00, prochaine à 17${S}h${S}00`);
    expect(texteVisible(section(html, 't-jour'))).toContain('0 devis signé');
  });

  it('constat : qui décroche et qui a atteint son objectif, d’après les statuts de la base', async () => {
    for (const id of [A, B, 'recCOMMERCIALC01']) await rpcPglite(base, 'enregistrer_objectif', { p_auteur: 'auteur-factice', p_commercial: id, p_mois: '2026-12-01', p_montant: 2200 });
    await vente('2026-12-21', '11000.00', 'Commercial C');
    const html = await rendre();
    expect(texteVisible(html)).toContain('Commercial B décroche.');
    expect(texteVisible(html)).toContain('ont déjà atteint leur objectif de la semaine.');
  });
});

describe('autres états', () => {
  it('jour passé : la journée seule, sans constat ni semaine ; précédent et suivant', async () => {
    await toutAJour();
    await vente('2026-12-21', '500.00');
    const html = await rendre({ jour: '2026-12-21' });
    propre(html);
    expect(html).toContain('<h1>KPI du jour</h1><p>lundi 21/12</p>');
    expect(html).not.toMatch(/class="constat"|t-semaine|t-mois|t-a-traiter|t-va-bien/);
    expect(texteVisible(html)).toContain('Sans appel ce jour-là');
    expect(html).toContain('href="/?jour=2026-12-20"');
    expect(html).toContain('href="/?jour=2026-12-22"');
    expect(section(html, 't-jour')).toMatch(/Vendredi 18\/12|vendredi 18\/12/); // jour ouvré précédent, sans lien
    expect(section(html, 't-jour')).not.toContain('href=');
  });

  it('objectif de la semaine dépassé : le dépassement remplace « Reste à faire », la jauge ne déborde pas', async () => {
    await toutAJour();
    await vente('2026-12-21', '15000.00');
    await appel('501', '2026-12-22T08:41:00Z');
    const html = await rendre();
    propre(html);
    const semaine = section(html, 't-semaine');
    expect(texteVisible(semaine)).toMatch(/Au-dessus de l’objectif\s+2\s000,00\s€/);
    expect(texteVisible(semaine)).not.toContain('Reste à faire');
    expect(semaine).toContain('style="width:100%"');
    expect(html).toMatch(/<em>2\s000\s€ de plus<\/em>/);
  });

  it('matin, rien encore : un message à la place d’un tableau de zéros, et les absents', async () => {
    await toutAJour();
    await absence(B, '2026-12-22', '2026-12-24');
    const html = await rendre();
    propre(html);
    expect(html).not.toContain('<table');
    const texte = texteVisible(html);
    expect(texte).toContain('La journée n’a pas encore commencé.');
    expect(html).not.toMatch(/t-semaine|t-mois|t-a-traiter/); // l'écran du matin de la maquette
    expect(texte).toContain('En congé aujourd’hui : Commercial B (retour lundi 28/12).');
    expect(html).toMatch(/Il reste <em>13\s000,00\s€<\/em> à faire cette semaine, sur 3 jours ouvrés\./);
    expect(html).toMatch(/href="\/alertes"[^>]*>Lire le brief du matin/);
  });

  it('une vente sans appel suffit à montrer le tableau', async () => {
    await toutAJour();
    await vente('2026-12-22', '10.00', 'Freelance F');
    expect(await rendre()).toContain('<table');
  });

  it('appels en retard : dit en tête, dans le constat et au-dessus du tableau, avec un bouton', async () => {
    await collecte('airtable', '2026-12-22T15:00:00Z');
    for (const s of ['aircall', 'flunter']) await collecte(s, '2026-12-22T09:00:00Z');
    await appel('501', '2026-12-22T08:41:00Z');
    const html = await rendre();
    propre(html);
    const texte = texteVisible(html);
    expect(texte).toContain('Appels en retard');
    expect(texte).toContain(`Les appels ne sont plus à jour depuis 10${S}h${S}00.`);
    expect(html).toContain('class="bandeau-retard"');
    expect(html).not.toContain('class="constat"'); // C32 : aucun jugement tant que les appels manquent
    expect(texte).toContain(`Appels arrêtés à 10${S}h${S}00`);
    expect(html).not.toContain('legende-barre'); // maquette E_Retard : l'heure d'arrêt prend la place de la légende
    expect(html).toMatch(/<form(?=[^>]*method="get")(?=[^>]*action="\/")[^>]*><button[^>]*><svg.*?<\/svg><span>Réessayer<span class="hors-telephone"> maintenant/);
    expect(texte).not.toMatch(/À jour/);
  });

  it('base en panne : carte d’erreur et bouton, aucun chiffre, le jour demandé est gardé', async () => {
    pannes = ['*'];
    const html = await rendre({ jour: '2026-12-21' });
    propre(html);
    expect(texteVisible(html)).toContain('Les données ne s’affichent pas.');
    expect(texteVisible(html)).toContain('Hors ligne');
    expect(texteVisible(html).replaceAll('\u00a0', ' ')).toContain('La connexion aux ventes, aux devis et aux appels a échoué à 16 h 02.');
    expect(html).toContain('<input type="hidden" name="jour" value="2026-12-21"/>');
    expect(texteVisible(html)).not.toMatch(/€|\b0\b/);
  });

  it('une seule lecture en panne : dite à sa place, le reste s’affiche', async () => {
    await toutAJour();
    await vente('2026-12-22', '1234.50');
    pannes = ['activite_jour', 'a_traiter', 'avancement_equipe', 'constat_aujourdhui'];
    const html = await rendre();
    propre(html);
    expect(rangee(html, 'Commercial A')).toContain('Appels non lus');
    expect(rangee(html, 'Commercial A')).toMatch(/1\s234,50\s€/);
    const texte = texteVisible(html);
    expect(texte).toContain('Liste non lue');
    expect(texte).toContain('Constat non lu');
    expect(texte.match(/Chiffre non lu/g)).toHaveLength(2);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/écran aujourd’hui, activité : activite_jour : panne simulée/));
  });

  it('fraîcheur non lue : jamais « À jour »', async () => {
    pannes = ['fraicheur_ecran'];
    const texte = texteVisible(await rendre());
    expect(texte).toContain('Heures de mise à jour non lues');
    expect(texte).not.toMatch(/À jour/);
  });
});
