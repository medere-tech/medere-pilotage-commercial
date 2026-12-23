import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { noteSaisonnalite, phraseHistorique, phrasePeriode, raisonN1, type DisponibiliteN1 } from '@/lib/constats/phrases-periodes';

import { appliquerMigration, creerBaseMigree } from '../aide/base-test';
import { appelAircall, insererCommerciauxAppels, insererUtilisateursAircall, viderAppels } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';

/*
 * Lot 9.2a : ce que liront Semaine en cours, Mois en cours et Historique. Données inventées.
 * Semaine du lundi 21/12/2026 : vendredi férié, 4 jours ouvrés. Décembre 2026 : 22 jours ouvrés ;
 * novembre 2026 : 20. Objectif d'équipe du jeu : 1000 par semaine.
 */
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01'; // suivie sur le CA seulement
const F = 'recCOMMERCIALF01'; // freelance
const AUTEUR = 'auteur-factice';
const MARDI = '2026-12-22';
const MARDI_16H = '2026-12-22T15:02:00Z';

let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs; delete from absences; delete from journees_speciales; delete from objectifs_mensuels; delete from airtable_transactions;');
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await base.exec(`update reglages set valeur = case cle when 'objectif_equipe_hebdo' then 1000 when 'retard_collecte_heures' then 2 when 'debut_couverture_n1' then 20260201
    when 'heure_debut_journee' then 700 when 'heure_brief_matin' then 900 when 'heure_fin_brief_matin' then 1200 when 'seuil_mi_mois_pct' then 50 when 'seuil_statut_retard_pct' then 75
    when 'seuil_ecart_net_pct' then 20 when 'heure_limite_premier_appel' then 1100 when 'seuil_jour_decroche_pct' then 70 else valeur end`);
});

type Ligne = Record<string, unknown>;
async function lire(appel: string, ...args: unknown[]): Promise<Ligne[]> {
  const { rows } = await base.query<{ r: Ligne[] }>(`select coalesce(json_agg(t), '[]'::json) as r from ${appel} t`, args);
  return rows[0]!.r;
}
const une = async (appel: string, ...args: unknown[]) => {
  const l = await lire(appel, ...args);
  expect(l).toHaveLength(1);
  return l[0]!;
};
const vente = (jour: string, montant: string, nom = 'Commercial A', type: 'inscription' | 'desinscription' | 'devis' = 'inscription') => insererTransactions(base, [tx(jour, montant, nom, type)]);
/** La couverture du CA vient aussi des données : la plus ancienne création doit précéder le réglage. */
const ventesAnciennes = () => base.exec(`update airtable_transactions set cree_le = '2025-02-26T10:00:00Z'`);
const absence = (qui: string, du: string, au: string) => base.query(`select ajouter_absence($1, $2, $3::date, $4::date)`, [AUTEUR, qui, du, au]);
const speciale = (jour: string) => base.query(`select ajouter_journee_speciale($1, $2::date, 'Rencontre factice')`, [AUTEUR, jour]);
const objectif = (qui: string, mois: string, montant: number) => base.query(`select enregistrer_objectif($1, $2, $3::date, $4)`, [AUTEUR, qui, mois, montant]);
const objectifs = async (mois: string, montant: number) => {
  for (const q of [A, B, C]) await objectif(q, mois, montant);
};
async function role<T>(nom: string, f: () => Promise<T>): Promise<T> {
  await base.exec(`set role ${nom}`);
  try {
    return await f();
  } finally {
    await base.exec('reset role');
  }
}
async function collectes(maintenant = MARDI_16H, sources = ['airtable', 'aircall', 'flunter']) {
  for (const s of sources) {
    await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '10 minutes', $2::timestamptz - interval '9 minutes', 'succes', 1, 'incrementale')`, [s, maintenant]);
  }
}

describe('objectifs mensuels : saisie, modification, suppression et journal (C35)', () => {
  const journal = async () => (await lire('journal_reglages(50)')).filter((l) => l.objet === 'objectif');

  it('ajout, modification et suppression journalisés : qui, avant, après', async () => {
    await role('service_role', async () => {
      await objectif(A, '2027-01-01', 8000);
      await objectif(A, '2027-01-01', 8500.5);
      await objectif(A, '2027-01-01', 8500.5); // inchangé : aucune ligne
      await base.query(`select supprimer_objectif($1, $2, '2027-01-01')`, [AUTEUR, A]);
    });
    const o = (montant: number) => ({ commercial_record_id: A, mois: '2027-01-01', montant });
    expect((await journal()).reverse().map((l) => [l.action, l.objectif_avant, l.objectif_apres, l.auteur, l.libelle])).toEqual([
      ['ajout', null, o(8000), AUTEUR, 'Objectif du mois : Commercial A'],
      ['modification', o(8000), o(8500.5), AUTEUR, 'Objectif du mois : Commercial A'],
      ['suppression', o(8500.5), null, AUTEUR, 'Objectif du mois : Commercial A'],
    ]);
    expect(await lire('objectifs_mensuels')).toEqual([]);
  });

  it('refus : montant nul ou négatif, milieu de mois, freelance, inconnu, auteur vide, suppression sans objet', async () => {
    await expect(objectif(A, '2027-01-01', 0)).rejects.toThrow(/objectifs_mensuels_montant_check/);
    await expect(objectif(A, '2027-01-01', -5)).rejects.toThrow(/objectifs_mensuels_montant_check/);
    await expect(objectif(A, '2027-01-12', 5)).rejects.toThrow(/objectifs_mensuels_mois_check/);
    await expect(objectif(F, '2027-01-01', 5)).rejects.toThrow(/équipe/);
    await expect(objectif('recINCONNU000001', '2027-01-01', 5)).rejects.toThrow(/équipe/);
    await expect(base.query(`select enregistrer_objectif(' ', $1, '2027-01-01', 5)`, [A])).rejects.toThrow(/auteur absent/);
    await expect(base.query(`select supprimer_objectif($1, $2, '2027-01-01')`, [AUTEUR, A])).rejects.toThrow(/introuvable/);
  });

  it('droits : service_role passe par les fonctions seulement ; rien pour l’API publique', async () => {
    await expect(role('service_role', () => base.query(`insert into objectifs_mensuels (commercial_record_id, mois, montant) values ($1, '2027-01-01', 5)`, [A]))).rejects.toThrow(/permission denied/);
    for (const r of ['anon', 'authenticated']) {
      await expect(role(r, () => objectif(A, '2027-01-01', 5))).rejects.toThrow(/permission denied/);
      await expect(role(r, () => base.query(`select * from avancement_par_personne('mois')`))).rejects.toThrow(/permission denied/);
    }
  });

  it('liste du mois : toute l’équipe dans l’ordre de l’écran, sans objectif = vide, jamais 0', async () => {
    await objectif(B, '2027-01-01', 700);
    expect((await lire(`liste_objectifs('2027-01-15')`)).map((l) => [l.nom, l.mois, l.montant])).toEqual([
      ['Commercial A', '2027-01-01', null], ['Commercial B', '2027-01-01', 700], ['Commercial C', '2027-01-01', null],
    ]);
  });
});

describe('objectif de la semaine d’une personne : prorata des jours ouvrés (C35)', () => {
  const deLaSemaine = async (lundi: string, qui = A) => {
    const [a, m, j] = lundi.split('-').map(Number) as [number, number, number];
    const fin = new Date(Date.UTC(a, m - 1, j + 6)).toISOString().slice(0, 10);
    return (await lire(`objectifs_periode($1::date, $2::date)`, lundi, fin)).find((l) => l.commercial_record_id === qui)!.objectif;
  };

  it('4 jours ouvrés sur 22 ; semaine complète : 5 sur 22 ; arrondi au centime', async () => {
    await objectif(A, '2026-12-01', 2200);
    expect(await deLaSemaine('2026-12-21')).toBe(400);
    expect(await deLaSemaine('2026-12-14')).toBe(500);
    await objectif(A, '2026-12-01', 1000);
    expect(await deLaSemaine('2026-12-21')).toBe(181.82);
  });

  it('semaine à cheval : la part de chaque mois ; un seul mois manquant : pas encore disponible', async () => {
    await objectif(A, '2026-12-01', 2200);
    expect(await deLaSemaine('2026-11-30')).toBeNull();
    await objectif(A, '2026-11-01', 2000);
    expect(await deLaSemaine('2026-11-30')).toBe(500); // 1 jour sur 20, puis 4 sur 22
    // Du 28/12 au 03/01 : le seul jour de semaine de janvier est férié, janvier n'est pas nécessaire.
    expect(await deLaSemaine('2026-12-28')).toBe(400);
  });

  it('ni absence ni journée spéciale ne réduisent l’objectif', async () => {
    await objectif(A, '2026-12-01', 2200);
    await absence(A, '2026-12-21', '2026-12-22');
    await speciale('2026-12-23');
    expect(await deLaSemaine('2026-12-21')).toBe(400);
  });
});

describe('objectif du mois de l’équipe : la somme, seulement quand les huit sont saisis (C35)', () => {
  it('incomplet : pas encore disponible, avec le nombre saisi ; complet : somme, reste, repère, avance', async () => {
    await vente('2026-12-21', '1600.00');
    await objectif(A, '2026-12-01', 1100);
    await objectif(B, '2026-12-01', 1100);
    expect(await une(`objectif_equipe_mois('2026-12-22')`)).toEqual({ mois: '2026-12-01', objectif: null, nb_saisis: 2, nb_personnes: 3 });
    expect(await une(`avancement_equipe('mois', $1::date, $1::date)`, MARDI)).toMatchObject({ objectif: null, atteint_pct: null, reste_a_faire: null, manque_par_jour: null, avance: null });
    await objectif(C, '2026-12-01', 1100);
    // Reste 1700 sur 6 jours ouvrés après le 22/12 ; projection : 1600 × 22 / 15.
    expect(await une(`avancement_equipe('mois', $1::date, $1::date)`, MARDI)).toMatchObject({
      objectif: 3300, atteint_pct: 48.5, reste_a_faire: 1700, jours_ouvres_apres: 6, manque_par_jour: 283.33, repere_montant: 2400, projection: 2346.67, avance: -953.33,
    });
  });
});

describe('jour par jour (C36)', () => {
  it('semaine : états, férié, week-end ; un jour à venir n’a pas de CA mais ce qu’il faudrait', async () => {
    await vente('2026-12-21', '300.00');
    await vente('2026-12-22', '100.00', 'Commercial C');
    await vente('2026-12-22', '900.00', 'Freelance F');
    const j = await lire(`ca_semaine_par_jour($1::date, $1::date)`, MARDI);
    expect(j.map((l) => [l.jour, l.etat, l.ca_equipe, l.il_faudrait, l.ferie])).toEqual([
      ['2026-12-21', 'termine', 300, null, null],
      ['2026-12-22', 'en_cours', 100, null, null],
      ['2026-12-23', 'a_venir', null, 300, null],
      ['2026-12-24', 'a_venir', null, 300, null],
      ['2026-12-25', 'a_venir', null, null, 'Noël'],
      ['2026-12-26', 'a_venir', null, null, null],
      ['2026-12-27', 'a_venir', null, null, null],
    ]);
    expect(j.map((l) => l.week_end)).toEqual([false, false, false, false, false, true, true]);
  });

  it('la somme des jours est le CA de la semaine et du mois, week-end, férié et vente datée d’avance compris', async () => {
    for (const [jour, m] of [['2026-12-01', '10.01'], ['2026-12-20', '20.02'], ['2026-12-25', '3.03'], ['2026-12-26', '4.04']] as const) await vente(jour, m);
    await vente('2026-12-21', '-5.00', 'Commercial B', 'desinscription');
    const somme = (l: Ligne[]) => Math.round(l.reduce((s, x) => s + Number(x.ca_equipe ?? 0) * 100, 0)) / 100;
    expect(somme(await lire(`ca_semaine_par_jour($1::date, $1::date)`, MARDI))).toBe(2.07);
    expect((await une(`avancement_equipe('semaine', $1::date, $1::date)`, MARDI)).ca_equipe).toBe(2.07);
    expect(somme(await lire(`courbe_mois($1::date, $1::date)`, MARDI))).toBe(32.1);
    expect(somme(await lire(`ca_mois_par_jour($1::date, $1::date)`, MARDI))).toBe(32.1);
    expect((await une(`avancement_equipe('mois', $1::date, $1::date)`, MARDI)).ca_equipe).toBe(32.1);
  });

  it('journée spéciale nommée ; le CA de ce jour reste compté', async () => {
    await speciale('2026-12-21');
    await vente('2026-12-21', '50.00');
    expect((await lire(`ca_semaine_par_jour($1::date, $1::date)`, MARDI))[0]).toMatchObject({ journee_speciale: 'Rencontre factice', ca_equipe: 50, ouvre: true });
  });
});

describe('courbe du mois : rythme et jour qui décroche (C36)', () => {
  const jour = async (j: string, auj = MARDI) => (await lire(`courbe_mois($1::date, $1::date)`, auj)).find((l) => l.jour === j)!;

  it('rythme : objectif de la semaine ÷ ses jours ouvrés ; rien hors des jours ouvrés', async () => {
    expect((await jour('2026-12-16')).rythme).toBe(200);
    expect((await jour('2026-12-22')).rythme).toBe(250); // semaine de Noël : 4 jours
    expect((await jour('2026-12-25')).rythme).toBeNull();
    expect((await jour('2026-12-19')).rythme).toBeNull();
  });

  it('décroche : jour ouvré terminé strictement sous 70 % du rythme ; ni aujourd’hui, ni week-end, ni journée spéciale', async () => {
    await vente('2026-12-15', '140.00'); // 70 % pile : non
    await vente('2026-12-16', '139.99');
    await speciale('2026-12-17');
    expect((await jour('2026-12-15')).decroche).toBe(false);
    expect((await jour('2026-12-16')).decroche).toBe(true);
    expect((await jour('2026-12-17')).decroche).toBe(false);
    expect((await jour('2026-12-19')).decroche).toBe(false);
    expect((await jour('2026-12-22')).decroche).toBe(false);
    expect((await jour('2026-12-23')).decroche).toBe(false);
  });

  it('an dernier : même rang de jour ouvré ; masqué avec sa raison tant que la période n’est pas complète', async () => {
    await vente('2026-02-02', '70.00');
    await vente('2027-02-01', '90.00');
    await ventesAnciennes();
    expect(await jour('2026-12-16')).toMatchObject({ n1_disponible: false, ca_n1: null, jour_n1: null });
    expect(await jour('2027-02-01', '2027-02-10')).toMatchObject({ n1_disponible: true, rang: 1, jour_n1: '2026-02-02', ca_n1: 70 });
  });
});

describe('avancement par personne (C35, C37)', () => {
  const lignes = (periode: string, jour = MARDI, auj = MARDI) => lire(`avancement_par_personne($1, $2::date, $3::date)`, periode, jour, auj);
  const de = async (periode: string, qui: string, jour = MARDI, auj = MARDI) => (await lignes(periode, jour, auj)).find((l) => l.commercial_record_id === qui)!;

  it('sans objectif : CA et projection seulement, jamais 0 ni statut', async () => {
    await vente('2026-12-21', '300.00');
    for (const p of ['semaine', 'mois']) {
      expect(await de(p, A)).toMatchObject({ ca: 300, objectif: null, atteint_pct: null, reste_a_faire: null, avance: null, statut: null });
    }
  });

  it('projection par personne : la règle de l’équipe, appliquée à une personne ; l’équipe reste identique', async () => {
    await vente('2026-12-21', '300.00');
    await vente('2026-12-20', '7.00');
    await vente('2026-12-22', '999.00'); // journée en cours : hors projection
    await vente('2026-12-21', '100.00', 'Freelance F');
    expect((await de('semaine', A)).projection).toBe(1200);
    expect((await de('mois', A)).projection).toBe(447); // 307 + 300 / 15 × 7
    expect((await de('semaine', B)).projection).toBe(0);
    expect((await de('semaine', F)).projection).toBe(400);
    const equipe = (await lignes('mois')).find((l) => l.bloc === 'equipe' && l.ligne === 'total')!;
    expect(equipe.projection).toBe((await une(`synthese_mois($1::date, $1::date)`, MARDI)).projection);
    expect((await de('semaine', A, '2026-12-21', '2026-12-21')).projection).toBeNull(); // premier jour ouvré
  });

  it('statut : jours ouvrés terminés seulement ; atteint, dans le rythme, un peu en retard, décroche ; bornes incluses', async () => {
    await objectifs('2026-12-01', 2200); // 400 par personne pour la semaine ; mardi, un jour terminé sur 4 : repère 25 %, soit 100
    await vente('2026-12-21', '400.00', 'Commercial A');
    await vente('2026-12-21', '100.00', 'Commercial B');
    await vente('2026-12-21', '75.00', 'Commercial C');
    expect([(await de('semaine', A)).statut, (await de('semaine', B)).statut, (await de('semaine', C)).statut]).toEqual(['atteint', 'dans_le_rythme', 'un_peu_en_retard']);
    await vente('2026-12-22', '-0.01', 'Commercial C', 'desinscription');
    expect(await de('semaine', C)).toMatchObject({ statut: 'decroche', objectif: 400, reste_a_faire: 325.01, repere_pct: 25 });
  });

  it('le matin, sans vente du jour, une personne à l’heure hier soir reste « Dans le rythme » ; le lendemain, la journée terminée compte', async () => {
    await objectifs('2026-12-01', 2200);
    await vente('2026-12-21', '100.00');
    expect(await de('semaine', A)).toMatchObject({ statut: 'dans_le_rythme', repere_pct: 25 });
    expect(await de('semaine', A, '2026-12-23', '2026-12-23')).toMatchObject({ statut: 'decroche', repere_pct: 50 });
    // Mois : mardi 22/12, 15 jours terminés sur 22 ; journée en cours hors du repère.
    expect((await de('mois', A)).repere_pct).toBe(68.2);
  });

  it('l’équipe garde son repère : journée en cours comprise, comme sur KPI du jour', async () => {
    await objectifs('2026-12-01', 2200);
    await vente('2026-12-21', '300.00');
    const equipe = (await lignes('semaine')).find((l) => l.bloc === 'equipe' && l.ligne === 'total')!;
    expect(equipe).toMatchObject({ repere_pct: 50, statut: 'decroche' }); // 300 sur 1000, 60 % du repère
    expect(equipe.repere_pct).toBe((await une(`avancement_equipe('semaine', $1::date, $1::date)`, MARDI)).repere_pct);
  });

  it('aucun jugement avant un premier jour ouvré terminé ; période finie : atteint ou non atteint', async () => {
    await objectifs('2026-12-01', 2200);
    expect((await de('semaine', A, '2026-12-21', '2026-12-21')).statut).toBeNull();
    await vente('2026-12-14', '499.99');
    await vente('2026-12-14', '500.00', 'Commercial B');
    expect((await de('semaine', A, '2026-12-14')).statut).toBe('non_atteint');
    expect((await de('semaine', B, '2026-12-14')).statut).toBe('atteint');
  });

  it('congé : aucun statut si la personne n’a travaillé aucun jour terminé ; retour affiché', async () => {
    await objectifs('2026-12-01', 2200);
    await absence(A, '2026-12-21', '2026-12-21'); // seul jour terminé : absente, revenue aujourd'hui
    await absence(B, '2026-12-22', '2026-12-24'); // présente hier, en congé aujourd'hui
    await absence(C, '2026-12-21', '2026-12-24');
    expect(await de('semaine', A)).toMatchObject({ statut: null, objectif: 400, jours_absence: 1, conge_jusquau: null, retour: null });
    expect(await de('semaine', B)).toMatchObject({ statut: 'decroche', jours_absence: 1, conge_jusquau: '2026-12-24', retour: '2026-12-28' });
    expect(await de('semaine', C)).toMatchObject({ statut: null, jours_absence: 2 });
    expect((await de('mois', A)).statut).toBe('decroche');
    expect((await de('semaine', C, '2026-12-22', '2026-12-28')).statut).toBeNull(); // semaine finie, absente tout du long
  });

  it('ordre de l’écran, freelances et non attribué à part, sans objectif ; période inconnue refusée', async () => {
    await vente('2026-12-21', '5.00', 'Inconnu');
    const l = await lignes('semaine');
    expect(l.map((x) => x.nom ?? `${String(x.bloc)}`)).toEqual(['Commercial A', 'Commercial B', 'Commercial C', 'equipe', 'Freelance F', 'freelances', 'non_attribue', 'en_attente', 'total']);
    expect(l.find((x) => x.bloc === 'equipe' && x.ligne === 'total')).toMatchObject({ objectif: 1000 });
    expect(l.find((x) => x.bloc === 'non_attribue')).toMatchObject({ ca: 5, objectif: null, statut: null });
    await expect(lignes('trimestre')).rejects.toThrow(/période inconnue/);
  });
});

describe('rythme d’appels : moyenne de l’équipe et « à surveiller » (C38)', () => {
  let n = 0;
  const appels = async (utilisateur: string, debut: string, nb: number, conversation = 60) => {
    for (let i = 0; i < nb; i++) await appelAircall(base, { utilisateur, debut: new Date(Date.parse(debut) + i * 120_000).toISOString(), conversation, numero: `h-p-${++n}` });
  };
  const rythme = async (auj = MARDI) => lire(`rythme_appels_semaine($1::date, $1::date)`, auj);

  it('moyenne simple des personnes ; au moins 20 % moins bien : à surveiller', async () => {
    await appels('501', '2026-12-21T08:00:00Z', 12); // A : 9 h 00
    await appels('502', '2026-12-21T09:00:00Z', 8); // B : 10 h 00
    const l = await rythme();
    const [a, b, m] = [l.find((x) => x.commercial_record_id === A)!, l.find((x) => x.commercial_record_id === B)!, l.find((x) => x.ligne === 'moyenne')!];
    expect(m).toMatchObject({ appels_par_jour: 10, duree_par_jour_secondes: 600, premier_appel: '09:30' });
    expect(b).toMatchObject({ appels_a_surveiller: true, duree_a_surveiller: true }); // 8 = 10 − 20 %
    expect(a).toMatchObject({ appels_a_surveiller: false, duree_a_surveiller: false });
    await base.exec(`update reglages set valeur = 20.01 where cle = 'seuil_ecart_net_pct'`);
    expect((await rythme()).find((x) => x.commercial_record_id === B)).toMatchObject({ appels_a_surveiller: false });
  });

  it('premier appel à surveiller : heure moyenne strictement après l’heure limite de l’alerte, à la seconde, sans regarder l’équipe', async () => {
    await appels('501', '2026-12-21T10:00:00Z', 1); // A : 11 h 00 pile
    await appels('502', '2026-12-21T10:00:01Z', 1); // B : 11 h 00 min 01 s
    await appels('504', '2026-12-21T12:00:00Z', 1); // freelance : jamais jugée
    const vus = async (jour = MARDI) => Object.fromEntries((await rythme(jour)).filter((x) => x.ligne === 'commercial').map((x) => [x.nom, x.premier_appel_a_surveiller]));
    expect(await vus()).toEqual({ 'Commercial A': false, 'Commercial B': true, 'Freelance F': null });
    // 20 % plus tard que l'équipe mais avant 11 h : rien à signaler (l'ancienne lecture l'aurait signalé).
    await viderAppels(base);
    await insererCommerciauxAppels(base);
    await insererUtilisateursAircall(base);
    await appels('501', '2026-12-21T06:00:00Z', 1); // 7 h 00
    await appels('502', '2026-12-21T09:30:00Z', 1); // 10 h 30
    expect(await vus()).toMatchObject({ 'Commercial A': false, 'Commercial B': false });
    await base.exec(`update reglages set valeur = 1029 where cle = 'heure_limite_premier_appel'`);
    expect(await vus()).toMatchObject({ 'Commercial A': false, 'Commercial B': true });
    // C'est bien la moyenne de la semaine : lundi 10 h 30, mardi 9 h 00, donc 9 h 45.
    await appels('502', '2026-12-22T08:00:00Z', 1);
    expect(await vus('2026-12-23')).toMatchObject({ 'Commercial B': false });
  });

  it('absent toute la période : hors de la moyenne, sans mention ; freelance jamais comparé', async () => {
    await appels('501', '2026-12-21T08:00:00Z', 10);
    await appels('504', '2026-12-21T08:00:00Z', 1);
    await absence(B, '2026-12-21', '2026-12-21');
    const l = await rythme();
    expect(l.find((x) => x.ligne === 'moyenne')).toMatchObject({ appels_par_jour: 10 });
    expect(l.find((x) => x.commercial_record_id === B)).toMatchObject({ jours_retenus: 0, appels_par_jour: null, appels_a_surveiller: null });
    expect(l.find((x) => x.commercial_record_id === F)).toMatchObject({ appels_par_jour: 1, appels_a_surveiller: null });
    expect(l.some((x) => x.commercial_record_id === C)).toBe(false); // suivie sur le CA seulement
  });

  it('présent sans aucun appel : 0 appel, à surveiller, sans heure', async () => {
    await appels('501', '2026-12-21T08:00:00Z', 10);
    expect((await rythme()).find((x) => x.commercial_record_id === B)).toMatchObject({ appels_par_jour: 0, appels_a_surveiller: true, premier_appel: null, premier_appel_a_surveiller: null });
  });

  it('journée spéciale et premier jour de la semaine : aucune moyenne, aucune mention', async () => {
    await appels('501', '2026-12-21T08:00:00Z', 10);
    await speciale('2026-12-21');
    for (const l of [...(await rythme()), ...(await rythme('2026-12-21'))]) expect([l.appels_par_jour, l.appels_a_surveiller ?? null]).toEqual([null, null]);
  });
});

describe('Historique : chiffres clés (C39)', () => {
  const stats = async (auj: string, qui: string | null = null) => (await lire(`historique_statistiques($1::date)`, auj)).find((l) => l.bloc === 'equipe' && l.commercial_record_id === qui)!;

  it('dernière semaine complète, meilleure semaine, total et date de départ des ventes complètes', async () => {
    await vente('2026-01-15', '9999.00'); // avant la couverture : jamais compté
    await vente('2026-03-10', '800.00');
    await vente('2026-12-15', '500.00', 'Commercial B');
    await vente('2026-12-21', '2000.00'); // semaine en cours : dans le total, jamais « meilleure »
    await ventesAnciennes();
    expect(await stats(MARDI)).toMatchObject({
      derniere_lundi: '2026-12-14', derniere_ca: 500, derniere_objectif: 1000, derniere_ca_n1: null, derniere_ecart_pct: null,
      meilleure_lundi: '2026-03-09', meilleure_ca: 800, total: 3300, depuis: '2026-02-02', nb_semaines: 47, periode_complete: false,
      nb_semaines_comparees: 0, ecart_pct: null,
    });
    expect(await stats(MARDI, B)).toMatchObject({ derniere_ca: 500, meilleure_ca: 500, total: 500, derniere_objectif: null });
  });

  it('écart sur 12 mois : seulement les semaines complètes qui ont leur semaine N-1, des deux côtés', async () => {
    await vente('2026-02-03', '100.00'); // semaine 6 de 2026
    await vente('2026-02-10', '100.00'); // semaine 7
    await vente('2026-02-17', '7000.00'); // semaine 8 : N-1 de la semaine en cours, ignorée
    await vente('2027-02-09', '150.00');
    await vente('2027-02-16', '100.00');
    await vente('2027-02-23', '9000.00');
    await ventesAnciennes();
    expect(await stats('2027-02-24')).toMatchObject({ nb_semaines_comparees: 2, ca_compare: 250, ca_compare_n1: 200, ecart_pct: 25, derniere_ca: 100, derniere_ca_n1: 100, derniere_ecart_pct: 0, periode_complete: true });
  });

  it('égalité : la semaine la plus récente ; référence à 0 : aucun pourcentage', async () => {
    await vente('2026-03-10', '10.00');
    await vente('2026-04-14', '10.00');
    await ventesAnciennes();
    expect((await stats(MARDI)).meilleure_lundi).toBe('2026-04-13');
    expect((await stats('2027-02-24', B)).ecart_pct).toBeNull();
  });
});

describe('N-1 : à partir de quand, et pourquoi (C39)', () => {
  it('dates tirées de la couverture, jamais écrites en dur', async () => {
    await vente('2026-03-10', '1.00');
    await ventesAnciennes();
    const d = await une('disponibilite_n1()');
    expect(d).toEqual({ couverture: '2026-02-01', semaines_a_partir_du: '2027-02-08', mois_a_partir_du: '2027-02-01' });
    expect(raisonN1(d as DisponibiliteN1, 'mois')).toBe('Comparaison avec l’an dernier disponible à partir de février 2027 : les ventes ne sont complètes que depuis février 2026.');
    expect(raisonN1(d as DisponibiliteN1, 'semaine', '2026')).toBe('Comparaison avec l’an dernier disponible à partir du lundi 08/02/2027 : les ventes ne sont complètes que depuis février 2026.');
    const premiere = await lire(`comparaison_ca('semaine_n1', '2027-02-08', '2027-02-10')`);
    const avant = await lire(`comparaison_ca('semaine_n1', '2027-02-01', '2027-02-05')`);
    expect([premiere[0]!.disponible, avant[0]!.disponible]).toEqual([true, false]);
    await base.exec(`update reglages set valeur = 20260302 where cle = 'debut_couverture_n1'`);
    expect(await une('disponibilite_n1()')).toMatchObject({ semaines_a_partir_du: '2027-03-08', mois_a_partir_du: '2027-04-01' });
  });

  it('couverture inconnue : aucune date', async () => {
    expect(await une('disponibilite_n1()')).toEqual({ couverture: null, semaines_a_partir_du: null, mois_a_partir_du: null });
    expect(raisonN1({ couverture: null, semaines_a_partir_du: null, mois_a_partir_du: null }, 'mois')).toBe('Comparaison avec l’an dernier pas encore disponible.');
  });
});

describe('constats de Semaine, Mois et Historique (C40)', () => {
  const constat = async (periode: string, maintenant = MARDI_16H, jour: string | null = null) => {
    const l = (await une(`constat_periode($1, $2::timestamptz, $3::date)`, periode, maintenant, jour)) as { code: string; valeurs: Ligne };
    return { code: l.code, ...phrasePeriode(l, '2026') };
  };

  it('semaine : la première condition vraie gagne', async () => {
    expect((await constat('semaine')).code).toBe('donnees_en_retard');
    await collectes(MARDI_16H, ['airtable']); // les appels en retard n’empêchent pas de juger le CA
    expect(await constat('semaine')).toMatchObject({ code: 'projection_insuffisante' });
    await vente('2026-12-21', '250.00');
    expect(await constat('semaine')).toMatchObject({ code: 'projection_suffisante' });
    await vente('2026-12-22', '750.00');
    expect(await constat('semaine')).toMatchObject({ code: 'objectif_atteint', titre: 'L’objectif de la semaine est atteint.' });
  });

  it('semaine : montant par jour restant', async () => {
    await collectes();
    await vente('2026-12-21', '100.00');
    expect(await constat('semaine')).toMatchObject({
      titre: 'Il manque 450,00\u00a0€ par jour jusqu’au jeudi 24/12 pour atteindre l’objectif.', accent: '450,00\u00a0€ par jour',
      suite: 'Au rythme actuel, la semaine finirait à 400,00\u00a0€, soit 600,00\u00a0€ sous l’objectif.',
    });
  });

  it('période passée : atteint ou manqué, même si la dernière mise à jour est en retard', async () => {
    await vente('2026-12-14', '900.00');
    expect((await constat('semaine', MARDI_16H, '2026-12-14')).code).toBe('donnees_en_retard'); // aucune mise à jour connue
    await collectes('2026-12-21T09:00:00Z'); // en retard mardi, mais postérieure à la fin de la semaine
    expect(await constat('semaine', MARDI_16H, '2026-12-14')).toMatchObject({ code: 'objectif_manque', titre: 'L’objectif de la semaine n’a pas été atteint : il a manqué 100,00\u00a0€.' });
  });

  it('mois sans objectifs saisis : CA et projection, sans jugement ; puis avec', async () => {
    await collectes();
    await vente('2026-12-21', '1500.00');
    expect(await constat('mois')).toMatchObject({ code: 'sans_objectif', titre: 'Au rythme actuel, décembre finirait à 2\u202f200,00\u00a0€.', suite: 'L’objectif du mois n’est pas encore disponible : 0 objectif saisi sur 3.' });
    await objectifs('2026-12-01', 700);
    expect(await constat('mois')).toMatchObject({ code: 'projection_suffisante', titre: 'Au rythme actuel, décembre finirait à 2\u202f200,00\u00a0€, soit 100,00\u00a0€ au-dessus de l’objectif.' });
  });

  it('premier jour ouvré : CA seulement', async () => {
    await collectes('2026-12-21T15:02:00Z');
    expect(await constat('semaine', '2026-12-21T15:02:00Z')).toMatchObject({ code: 'sans_projection', titre: 'CA de la semaine : 0,00\u00a0€.' });
    await expect(une(`constat_periode('trimestre')`)).rejects.toThrow(/période inconnue/);
  });

  it('historique : dernière semaine complète face à l’objectif', async () => {
    const lireConstat = async () => {
      const l = (await une(`constat_historique($1::timestamptz)`, MARDI_16H)) as { code: string; valeurs: Ligne };
      return { code: l.code, ...phraseHistorique(l, '2026') };
    };
    expect((await lireConstat()).code).toBe('sans_donnee');
    await vente('2026-12-15', '1000.00');
    await ventesAnciennes();
    expect((await lireConstat()).code).toBe('donnees_en_retard');
    await collectes('2026-12-21T09:00:00Z');
    expect(await lireConstat()).toMatchObject({ code: 'objectif_atteint', titre: 'La semaine du lundi 14/12 au dimanche 20/12 a atteint l’objectif : 1\u202f000,00\u00a0€.' });
    await vente('2026-12-15', '-0.01', 'Commercial A', 'desinscription');
    expect(await lireConstat()).toMatchObject({ code: 'objectif_manque', titre: 'La semaine du lundi 14/12 au dimanche 20/12 a fini 0,01\u00a0€ sous l’objectif.' });
  });
});

describe('note de saisonnalité (C41)', () => {
  it('décembre et janvier seulement ; aucune date de budget ; renvoie à l’an dernier selon sa disponibilité', () => {
    expect(noteSaisonnalite('2026-11-01', false)).toBeNull();
    expect(noteSaisonnalite('2027-02-01', true)).toBeNull();
    const [sans, avec] = [noteSaisonnalite('2026-12-01', false)!, noteSaisonnalite('2027-01-01', true)!];
    expect(sans).toBe('L’ouverture des budgets DPC gonfle décembre et janvier. Comparez avec prudence au mois précédent : la même période de l’an dernier est plus parlante, mais elle n’est pas encore disponible.');
    expect(avec).toBe('L’ouverture des budgets DPC gonfle décembre et janvier. Comparez plutôt à la même période de l’an dernier qu’au mois précédent.');
    for (const n of [sans, avec, noteSaisonnalite(null, false)!]) expect(n).not.toMatch(/\d/);
  });
});

describe('alerte de mi-mois (C42)', () => {
  // Décembre 2026 : 22 jours ouvrés, le onzième est le mardi 15 ; brief évalué le mercredi 16.
  async function brief(maintenant: string) {
    await collectes(maintenant);
    const { rows: o } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, true) as id', [maintenant]);
    const { rows } = await base.query<{ bloquee: boolean; motifs: string[] }>('select * from evaluer_alertes($1, $2::timestamptz)', [o[0]!.id, maintenant]);
    await base.query(`select terminer_alertes($1, 'succes', null, 0, $2::timestamptz)`, [o[0]!.id, maintenant]);
    return rows[0]!;
  }
  const alertes = async () => (await lire('alertes')).filter((a) => a.regle === 'objectif_mi_mois').sort((a, b) => String(a.commercial_record_id).localeCompare(String(b.commercial_record_id)));

  it('sous 50 % strictement ; dans le brief ; 50 % pile : non ; sans objectif : non évalué', async () => {
    await objectif(A, '2026-12-01', 1000);
    await objectif(B, '2026-12-01', 1000);
    await vente('2026-12-10', '499.99');
    await vente('2026-12-10', '500.00', 'Commercial B');
    await absence(A, '2026-12-07', '2026-12-08');
    const e = await brief('2026-12-16T08:10:00Z');
    const l = await alertes();
    expect(l.map((a) => [a.commercial_record_id, a.cle, a.declenchee, a.statut_envoi])).toEqual([
      [A, `${A}:2026-12-01`, true, 'dans_le_brief'], [B, `${B}:2026-12-01`, false, 'sans_objet'],
    ]);
    expect(l[0]!.valeurs).toMatchObject({ mois: '2026-12-01', ca: 499.99, objectif: 1000, seuil_pct: 50, seuil_montant: 500, jours_ouvres_termines: 11, jours_ouvres: 22, jours_absence: 2, nom: 'Commercial A' });
    const b = (await lire('alertes')).find((a) => a.regle === 'brief_matin')!.valeurs as { alertes: { regle: string }[] };
    expect(b.alertes.map((a) => a.regle)).toContain('objectif_mi_mois');
    expect(e.motifs.join()).toContain('objectif de mi-mois : 1 objectif non saisi');
  });

  it('ni avant la moitié des jours ouvrés, ni une seconde fois au brief suivant', async () => {
    await objectif(A, '2026-12-01', 1000);
    await brief('2026-12-15T08:10:00Z');
    expect(await alertes()).toEqual([]);
    await brief('2026-12-16T08:10:00Z');
    expect(await alertes()).toHaveLength(1);
    await objectif(B, '2026-12-01', 1000); // saisi après la mi-mois : pas d’alerte tardive
    await brief('2026-12-17T08:10:00Z');
    expect(await alertes()).toHaveLength(1);
  });

  it('brief du jour de mi-mois bloqué : évaluée au brief suivant', async () => {
    await objectif(A, '2026-12-01', 1000);
    await brief('2026-12-17T08:10:00Z');
    expect(await alertes()).toHaveLength(1);
  });

  it('le seuil est un réglage', async () => {
    await objectif(A, '2026-12-01', 1000);
    await vente('2026-12-10', '450.00');
    await base.exec(`update reglages set valeur = 45 where cle = 'seuil_mi_mois_pct'`);
    await brief('2026-12-16T08:10:00Z');
    expect((await alertes())[0]!.declenchee).toBe(false);
  });
});

describe('migration de la tranche 9.2b : applicable sur la base actuelle', () => {
  const MIGRATION = '20261223170000_statut_premier_appel.sql';
  it('données, réglages modifiés, colonnes et droits conservés ; seuls trois libellés changent', async () => {
    const avant = await creerBaseMigree({ avant: MIGRATION });
    try {
      await avant.exec(`insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre) values ('recX', 'Commercial X', 'actif', 'equipe')`);
      await avant.query(`select enregistrer_objectif($1, 'recX', '2026-12-01', 2200)`, [AUTEUR]);
      await avant.exec(`update reglages set valeur = 1030 where cle = 'heure_limite_premier_appel'`);
      const etat = async () => {
        const q = async (sql: string) => (await avant.query<Ligne>(sql)).rows;
        return {
          objectifs: await q('select * from objectifs_mensuels'),
          valeurs: await q('select cle, valeur, unite, modifie_le from reglages order by cle'),
          journal: await q('select * from reglages_journal order by id'),
          signatures: await q(`select p.proname, pg_get_function_result(p.oid) as r, p.proacl::text as droits from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by p.oid::regprocedure::text`),
        };
      };
      const libelles = async () => Object.fromEntries((await avant.query<{ cle: string; libelle: string }>('select cle, libelle from reglages')).rows.map((r) => [r.cle, r.libelle]));
      const [e, l] = [await etat(), await libelles()];
      await appliquerMigration(avant, MIGRATION);
      expect(await etat()).toEqual(e);
      const l2 = await libelles();
      expect(Object.keys(l).filter((c) => l[c] !== l2[c]).sort()).toEqual(['heure_limite_premier_appel', 'seuil_ecart_net_pct', 'seuil_statut_retard_pct']);
    } finally {
      await avant.close();
    }
  });
});
