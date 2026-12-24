import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { phraseATraiter, phraseConstat, phraseQuiVaBien, type LigneATraiter, type LigneConstat, type LigneQuiVaBien } from '@/lib/constats/phrases';

import { appliquerMigration, creerBaseMigree } from '../aide/base-test';
import { appelAircall, insererCommerciauxAppels, insererUtilisateursAircall, viderAppels } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { devis, insererDevis } from '../aide/donnees-devis-clients';

/*
 * Lot 9.1a : ce que lira l'écran Aujourd'hui. Horloge simulée, données inventées.
 * Semaine du lundi 21/12/2026 : le vendredi 25/12 est férié, donc 4 jours ouvrés.
 * Décembre : Paris = UTC + 1. Objectif d'équipe du jeu : 1000 par semaine.
 */
const MIGRATION = '20261223090000_ecran_aujourdhui.sql';
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01'; // suivie sur le CA seulement
const F = 'recCOMMERCIALF01'; // freelance
const MARDI_16H = '2026-12-22T15:02:00Z';

let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs; delete from absences; delete from objectifs_mensuels; delete from airtable_transactions;');
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await base.exec(`update reglages set valeur = case cle when 'objectif_equipe_hebdo' then 1000 when 'retard_collecte_heures' then 2 when 'jours_sans_vente' then 3
    when 'seuil_devis_jours' then 7 when 'debut_couverture_n1' then 20260201 when 'heure_debut_journee' then 700 when 'heure_fin_journee' then 1900 when 'seuil_hausse_ca_pct' then 20
    when 'heure_brief_matin' then 900 when 'heure_fin_brief_matin' then 1200 when 'heure_limite_premier_appel' then 1100
    when 'seuil_baisse_activite_pct' then 30 when 'jours_min_moyenne_activite' then 5 else valeur end`);
});

type Ligne = Record<string, unknown>;
/** Lignes rendues comme par PostgREST : nombres, dates et instants en JSON. */
async function lire(appel: string, ...args: unknown[]): Promise<Ligne[]> {
  const { rows } = await base.query<{ r: Ligne[] }>(`select coalesce(json_agg(t), '[]'::json) as r from ${appel} t`, args);
  return rows[0]!.r;
}
const une = async (appel: string, ...args: unknown[]) => {
  const l = await lire(appel, ...args);
  expect(l).toHaveLength(1);
  return l[0]!;
};

async function collecte(source: string, fin: string): Promise<void> {
  await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '1 minute', $2, 'succes', 1, 'incrementale')`, [source, fin]);
}
const toutAJour = async (maintenant = MARDI_16H) => {
  const fin = new Date(Date.parse(maintenant) - 60_000).toISOString();
  for (const s of ['airtable', 'aircall', 'flunter']) await collecte(s, fin);
};
const vente = (jour: string, montant: string, nom = 'Commercial A', type: 'inscription' | 'desinscription' | 'devis' = 'inscription') => insererTransactions(base, [tx(jour, montant, nom, type)]);
async function venteCreee(jour: string, creeLe: string, montant: string, nom = 'Commercial A', type: 'inscription' | 'desinscription' = 'inscription') {
  const t = tx(jour, montant, nom, type);
  await insererTransactions(base, [t]);
  await base.query('update airtable_transactions set cree_le = $2 where record_id = $1', [t.record_id, creeLe]);
}
async function alerte(regle: string, cle: string, jour: string, commercial: string | null, o: { declenchee?: boolean; evaluee?: string; statut?: string; valeurs?: object } = {}) {
  await base.query(
    `insert into alertes (regle, cle, periode_debut, periode_fin, commercial_record_id, declenchee, valeurs, evaluee_le, statut_envoi) values ($1,$2,$3,$3,$4,$5,$6,$7,$8)`,
    [regle, cle, jour, commercial, o.declenchee ?? true, JSON.stringify(o.valeurs ?? {}), o.evaluee ?? '2026-12-22T08:10:00Z', o.statut ?? 'envoye'],
  );
}

describe('ordre des personnes : prénom, la personne suivie sur le CA seulement en dernier', () => {
  it('accents et casse ignorés, équipe puis freelances, ni inactif ni hors dashboard', async () => {
    await base.exec(`update airtable_commerciaux set hubspot_name = case record_id when '${A}' then 'zoé Factice' when '${B}' then 'Élodie Factice' when '${C}' then 'Agathe Factice' else hubspot_name end;
      insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre) values ('recCOMMERCIALG01', 'Fabien Factice', 'actif', 'equipe')`);
    expect((await lire('ordre_personnes()')).map((l) => [l.nom, l.bloc, l.rang])).toEqual([
      ['Élodie Factice', 'equipe', 1], ['Fabien Factice', 'equipe', 2], ['zoé Factice', 'equipe', 3], ['Agathe Factice', 'equipe', 4], ['Freelance F', 'freelances', 5],
    ]);
  });
});

describe('jour ouvré précédent', () => {
  it.each([
    ['mardi → lundi', '2026-12-22', '2026-12-21'], ['lundi → vendredi', '2026-12-21', '2026-12-18'], ['dimanche → vendredi', '2026-12-20', '2026-12-18'],
    ['lendemain d’un férié', '2026-11-12', '2026-11-10'], ['lundi après Noël férié', '2026-12-28', '2026-12-24'], ['premier jour du mois', '2026-12-01', '2026-11-30'],
    ['passage d’année', '2027-01-04', '2026-12-31'],
  ])('%s', async (_n, jour, attendu) => {
    const { rows } = await base.query<{ j: string }>('select jour_ouvre_precedent($1::date)::text as j', [jour]);
    expect(rows[0]!.j).toBe(attendu);
  });

  it('CA de l’équipe de ce jour, par la même fonction que l’écran du jour', async () => {
    await vente('2026-12-18', '150.25');
    await vente('2026-12-18', '-50.00', 'Commercial C', 'desinscription');
    await vente('2026-12-18', '900.00', 'Freelance F');
    await vente('2026-12-19', '70.00');
    expect(await une(`ca_jour_ouvre_precedent('2026-12-21', '2026-12-21')`)).toEqual({ jour: '2026-12-18', ca_equipe: 100.25 });
  });
});

describe('fraîcheur des données', () => {
  it('ventes et devis suivent Airtable ; les appels suivent la plus ancienne des deux sources', async () => {
    await collecte('airtable', '2026-12-22T15:01:00Z');
    await collecte('aircall', '2026-12-22T15:01:30Z');
    await collecte('flunter', '2026-12-22T14:01:00Z');
    const l = await lire('fraicheur_ecran($1::timestamptz)', MARDI_16H);
    expect(l.map((x) => [x.donnee, new Date(x.derniere_mise_a_jour as string).toISOString(), x.en_retard])).toEqual([
      ['appels', '2026-12-22T14:01:00.000Z', false], ['ventes', '2026-12-22T15:01:00.000Z', false], ['devis', '2026-12-22T15:01:00.000Z', false],
    ]);
    for (const x of l) expect(new Date(x.prochaine_mise_a_jour as string).toISOString()).toBe('2026-12-22T16:00:00.000Z');
  });

  it('une seule source d’appels en retard suffit ; jamais mise à jour : en retard, sans date', async () => {
    await collecte('aircall', '2026-12-22T15:01:00Z');
    await collecte('flunter', '2026-12-22T12:00:00Z');
    const l = await lire('fraicheur_ecran($1::timestamptz)', MARDI_16H);
    expect(l.map((x) => [x.donnee, x.en_retard])).toEqual([['appels', true], ['ventes', true], ['devis', true]]);
    expect(l[1]!.derniere_mise_a_jour).toBeNull();
    await base.exec(`delete from collect_runs where source = 'flunter'`);
    expect((await lire('fraicheur_ecran($1::timestamptz)', MARDI_16H))[0]).toMatchObject({ derniere_mise_a_jour: null, en_retard: true });
  });

  it('la prochaine mise à jour est l’heure pleine suivante, même à l’heure pile', async () => {
    const p = (await lire('fraicheur_ecran($1::timestamptz)', '2026-12-22T15:00:00Z'))[0]!.prochaine_mise_a_jour as string;
    expect(new Date(p).toISOString()).toBe('2026-12-22T16:00:00.000Z');
  });
});

describe('avancement de l’équipe', () => {
  const semaine = (jour: string, auj: string) => une(`avancement_equipe('semaine', $1::date, $2::date)`, jour, auj);

  it('mardi : repère au prorata des jours ouvrés, aujourd’hui compris ; avance et manque par jour', async () => {
    await vente('2026-12-21', '200.00');
    await vente('2026-12-22', '100.00');
    // Rythme : 200 par jour ouvré terminé ; projection 200 + 200 × 3 = 800.
    expect(await semaine('2026-12-22', '2026-12-22')).toMatchObject({
      debut: '2026-12-21', fin: '2026-12-27', ca_equipe: 300, objectif: 1000, atteint_pct: 30, jours_ouvres: 4, jours_ouvres_ecoules: 2,
      jours_ouvres_apres: 2, repere_pct: 50, repere_montant: 500, reste_a_faire: 700, projection: 800, avance: -200, manque_par_jour: 350,
      depassement: 0, dernier_jour_ouvre: '2026-12-24', feries: [{ jour: '2026-12-25', libelle: 'Noël' }],
    });
  });

  it('jeudi, dernier jour ouvré : plus aucun jour après, pas de division par zéro', async () => {
    await vente('2026-12-21', '900.00');
    expect(await semaine('2026-12-24', '2026-12-24')).toMatchObject({ jours_ouvres_ecoules: 4, jours_ouvres_apres: 0, repere_pct: 100, manque_par_jour: null, reste_a_faire: 100 });
  });

  it('un jour non ouvré ne compte pas comme écoulé (férié, samedi)', async () => {
    expect(await semaine('2026-11-11', '2026-11-11')).toMatchObject({ jours_ouvres: 4, jours_ouvres_ecoules: 2, jours_ouvres_apres: 2 });
    expect(await semaine('2026-12-19', '2026-12-19')).toMatchObject({ jours_ouvres: 5, jours_ouvres_ecoules: 5, jours_ouvres_apres: 0 });
  });

  it('semaine passée : 100 % ; semaine à venir : 0 % ; objectif dépassé : dépassement et aucun manque', async () => {
    await vente('2026-12-14', '1200.50');
    expect(await semaine('2026-12-14', '2026-12-22')).toMatchObject({ repere_pct: 100, depassement: 200.5, reste_a_faire: 0, manque_par_jour: null, atteint_pct: 120.1 });
    expect(await semaine('2026-12-28', '2026-12-22')).toMatchObject({ repere_pct: 0, jours_ouvres_ecoules: 0, jours_ouvres_apres: 4 });
  });

  it('mois : repère sur les jours ouvrés du mois ; objectif non disponible, donc ni % ni avance', async () => {
    await vente('2026-12-21', '200.00');
    expect(await une(`avancement_equipe('mois', '2026-12-22', '2026-12-22')`)).toMatchObject({
      debut: '2026-12-01', fin: '2026-12-31', ca_equipe: 200, jours_ouvres: 22, jours_ouvres_ecoules: 16, repere_pct: 72.7,
      objectif: null, atteint_pct: null, avance: null, manque_par_jour: null, repere_montant: null, reste_a_faire: null,
    });
  });

  it('période inconnue : erreur, jamais une ligne vide', async () => {
    await expect(lire(`avancement_equipe('trimestre', '2026-12-22', '2026-12-22')`)).rejects.toThrow(/période inconnue/);
  });
});

describe('plus long trou : heure de début', () => {
  const appel = (commercial: string, debut: string, conversation = 55) =>
    appelAircall(base, { utilisateur: commercial === A ? '501' : commercial === B ? '502' : '504', debut, conversation, numero: `h-${debut}` });

  it('fin du dernier appel avant le trou, heure de Paris ; la durée ne change pas', async () => {
    await appel(A, '2026-12-22T08:00:00Z'); // 9:00:00 à 9:01:00
    await appel(A, '2026-12-22T08:31:00Z'); // trou de 30 min
    await appel(A, '2026-12-22T10:32:00Z'); // trou de 2 h depuis 9:32
    const l = (await lire(`activite_jour('2026-12-22')`)).find((x) => x.commercial_record_id === A)!;
    expect(l).toMatchObject({ plus_long_trou_secondes: 7200, plus_long_trou_debut: '09:32' });
  });

  it('deux trous égaux : le premier ; un seul appel ou appels qui se recouvrent : aucune heure', async () => {
    await appel(A, '2026-12-22T08:00:00Z');
    await appel(A, '2026-12-22T09:01:00Z');
    await appel(A, '2026-12-22T10:02:00Z');
    await appel(B, '2026-12-22T08:00:00Z', 600);
    await appel(B, '2026-12-22T08:05:00Z');
    const l = await lire(`activite_jour('2026-12-22')`);
    expect(l.find((x) => x.commercial_record_id === A)).toMatchObject({ plus_long_trou_debut: '09:01' });
    expect(l.find((x) => x.commercial_record_id === B)).toMatchObject({ plus_long_trou_secondes: 0, plus_long_trou_debut: null });
    expect(l.find((x) => x.commercial_record_id === F)).toMatchObject({ plus_long_trou_secondes: null, plus_long_trou_debut: null });
  });

  it('mesuré de 7 h incluses à 19 h exclues : un appel du soir ou d’avant 7 h ne crée aucun trou, mais reste compté', async () => {
    await appel(A, '2026-12-22T03:00:00Z'); // 4:00:00, trois heures avant l'ouverture
    await appel(A, '2026-12-22T05:59:59Z'); // 6:59:59
    await appel(A, '2026-12-22T06:00:00Z'); // 7:00:00
    await appel(A, '2026-12-22T07:01:00Z'); // trou d'une heure
    await appel(A, '2026-12-22T18:00:00Z'); // 19:00:00 : soir
    await appel(A, '2026-12-22T20:50:00Z');
    const l = (await lire(`activite_jour('2026-12-22')`)).find((x) => x.commercial_record_id === A)!;
    expect(l).toMatchObject({ nb_appels: 6, heure_premier_appel: '04:00', heure_dernier_appel: '21:50', plus_long_trou_secondes: 3600, plus_long_trou_debut: '07:01' });
    await base.exec(`update reglages set valeur = 1901 where cle = 'heure_fin_journee'`);
    expect((await lire(`activite_jour('2026-12-22')`)).find((x) => x.commercial_record_id === A)).toMatchObject({ plus_long_trou_secondes: 39480, plus_long_trou_debut: '08:02' });
    await base.exec(`update reglages set valeur = 800 where cle = 'heure_debut_journee'`);
    expect((await lire(`activite_jour('2026-12-22')`)).find((x) => x.commercial_record_id === A)).toMatchObject({ plus_long_trou_debut: '08:02' });
  });

  it('un seul appel dans la journée de travail et un le soir : aucun trou', async () => {
    await appel(A, '2026-12-22T13:00:00Z');
    await appel(A, '2026-12-22T20:00:00Z');
    expect((await lire(`activite_jour('2026-12-22')`)).find((x) => x.commercial_record_id === A)).toMatchObject({ nb_appels: 2, plus_long_trou_secondes: null, plus_long_trou_debut: null });
  });

  it('le début de journée reste avant la fin : refus en base', async () => {
    await expect(base.exec(`update reglages set valeur = 1900 where cle = 'heure_debut_journee'`)).rejects.toThrow(/reglages_journee_check/);
    await expect(base.exec(`update reglages set valeur = 700 where cle = 'heure_fin_journee'`)).rejects.toThrow(/reglages_journee_check/);
  });

  it('heure d’été (30/03/2026) : le début est en heure de Paris', async () => {
    await appel(A, '2026-03-30T07:00:00Z');
    await appel(A, '2026-03-30T08:01:00Z');
    expect((await lire(`activite_jour('2026-03-30')`)).find((x) => x.commercial_record_id === A)).toMatchObject({ plus_long_trou_debut: '09:01' });
  });

  it('personne du plus long trou, par bloc : les freelances à part, aucun trou : aucune ligne', async () => {
    await appel(A, '2026-12-22T08:00:00Z');
    await appel(A, '2026-12-22T09:01:00Z');
    await appel(B, '2026-12-22T08:00:00Z');
    await appel(B, '2026-12-22T10:01:00Z');
    await appel(F, '2026-12-22T08:00:00Z');
    expect(await lire(`plus_long_trou_jour('2026-12-22')`)).toEqual([{ bloc: 'equipe', commercial_record_id: B, nom: 'Commercial B', duree_secondes: 7200, debut: '09:01' }]);
  });
});

describe('soir et week-end', () => {
  const lignes = (du: string, au = du) => lire('soir_week_end($1::date, $2::date, $3::date)', du, au, '2026-12-22');
  const de = (l: Ligne[], id: string) => l.find((x) => x.commercial_record_id === id)!;

  it('18:59:59 non, 19:00:00 oui, 23:59 oui, 0:30 compte dans son jour et n’est pas du soir', async () => {
    for (const d of ['2026-12-21T17:59:59Z', '2026-12-21T18:00:00Z', '2026-12-21T22:59:00Z', '2026-12-21T23:30:00Z'])
      await appelAircall(base, { utilisateur: '501', debut: d, conversation: 100, numero: `h-${d}` });
    expect(de(await lignes('2026-12-21'), A)).toMatchObject({ appels_soir: 2, duree_soir_secondes: 200, appels_week_end: 0, heure_fin_journee: '19:00' });
    expect(de(await lignes('2026-12-22'), A)).toMatchObject({ appels_soir: 0 });
  });

  it('un appel avant 7 h reste dans la journée, jamais « du soir »', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-21T05:30:00Z', numero: 'h-1' });
    expect(de(await lignes('2026-12-21'), A)).toMatchObject({ appels_soir: 0, appels_week_end: 0 });
  });

  it('week-end : toute la journée, sans double compte avec le soir ; un doublon ne compte qu’une fois', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-19T09:00:00Z', numero: 'h-1' });
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-19T09:00:20Z', numero: 'h-1' });
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-19T20:00:00Z', numero: 'h-2' });
    expect(de(await lignes('2026-12-14', '2026-12-20'), A)).toMatchObject({ appels_soir: 0, appels_week_end: 2 });
  });

  it('ventes : heure de création le jour du CA ; saisie un autre jour, l’heure ne dit rien', async () => {
    await venteCreee('2026-12-21', '2026-12-21T18:00:00Z', '100.10');
    await venteCreee('2026-12-21', '2026-12-21T17:59:59Z', '40.00');
    await venteCreee('2026-12-21', '2026-12-22T19:00:00Z', '70.00'); // saisie le lendemain soir
    await venteCreee('2026-12-19', '2026-12-21T10:00:00Z', '30.00', 'Commercial C'); // samedi
    await venteCreee('2026-12-21', '2026-12-21T19:00:00Z', '-20.00', 'Commercial A', 'desinscription');
    const l = await lignes('2026-12-19', '2026-12-21');
    expect(de(l, A)).toMatchObject({ ventes_soir: 1, montant_soir: 100.1, ventes_week_end: 0, montant_week_end: 0 });
    expect(de(l, C)).toMatchObject({ ventes_week_end: 1, montant_week_end: 30, appels_soir: null, appels_week_end: null, duree_soir_secondes: null });
    expect(l.find((x) => x.bloc === 'equipe' && x.ligne === 'total')).toMatchObject({ ventes_soir: 1, ventes_week_end: 1, montant_soir: 100.1, montant_week_end: 30 });
  });

  it('les appels de la personne suivie sur le CA et des freelances n’entrent pas dans le total de l’équipe', async () => {
    for (const u of ['501', '503', '504']) await appelAircall(base, { utilisateur: u, debut: '2026-12-21T19:00:00Z', numero: `h-${u}` });
    const l = await lignes('2026-12-21');
    expect(l.filter((x) => x.ligne === 'total').map((x) => [x.bloc, x.appels_soir])).toEqual([['equipe', 1], ['freelances', 1]]);
    expect(l.map((x) => x.ligne)).toEqual(['commercial', 'commercial', 'commercial', 'total', 'commercial', 'total']);
  });

  it('l’heure de fin est un réglage', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-21T17:30:00Z', numero: 'h-1' });
    await base.exec(`update reglages set valeur = 1830 where cle = 'heure_fin_journee'`);
    expect(de(await lignes('2026-12-21'), A)).toMatchObject({ appels_soir: 1, heure_fin_journee: '18:30' });
  });
});

describe('à traiter', () => {
  const aTraiter = (m = MARDI_16H) => lire('a_traiter($1::timestamptz)', m);
  /** Une vente récente de chacun : personne n'est en série sans vente. */
  const tousVendent = async () => {
    for (const n of ['Commercial A', 'Commercial B', 'Commercial C']) await vente('2026-12-21', '10.00', n);
  };
  /** Alertes d'appels du lundi 21/12 évaluées ce matin, sans déclenchement. */
  const evaluees = async () => {
    for (const c of [A, B]) for (const r of ['premier_appel_tardif', 'activite_en_baisse']) await alerte(r, `${c}:2026-12-21`, '2026-12-21', c, { declenchee: false, statut: 'sans_objet' });
  };

  it('rien à signaler : aucune ligne', async () => {
    await toutAJour();
    await tousVendent();
    await evaluees();
    expect(await aTraiter()).toEqual([]);
  });

  it('une ligne par personne, motifs dans l’ordre : sans vente, premier appel tardif, activité en baisse', async () => {
    await toutAJour();
    await vente('2026-12-21', '10.00', 'Commercial A');
    await vente('2026-12-21', '10.00', 'Commercial C');
    await vente('2026-12-16', '10.00', 'Commercial B');
    await alerte('activite_en_baisse', `${B}:2026-12-21`, '2026-12-21', B, { valeurs: { nb_appels: 9 } });
    await alerte('premier_appel_tardif', `${A}:2026-12-21`, '2026-12-21', A, { valeurs: { heure_premier_appel: '11:24:05' } });
    const l = await aTraiter();
    expect(l.map((x) => [x.categorie, x.nom, (x.motifs as Ligne[]).map((m) => m.regle)])).toEqual([
      ['urgent', 'Commercial B', ['jours_sans_vente', 'activite_en_baisse']],
      ['urgent', 'Commercial A', ['premier_appel_tardif']],
    ]);
    expect((l[0]!.motifs as { valeurs: Ligne }[])[0]!.valeurs).toMatchObject({ nb_jours: 3, derniere_vente: '2026-12-16' });
  });

  it('une vente aujourd’hui, même un devis, retire « sans vente » ; une désinscription non', async () => {
    await toutAJour();
    await tousVendent();
    await evaluees();
    await base.exec(`delete from airtable_transactions where deal_closer = 'Commercial B'`);
    await vente('2026-12-16', '10.00', 'Commercial B');
    await vente('2026-12-22', '-10.00', 'Commercial B', 'desinscription');
    expect((await aTraiter()).map((x) => x.nom)).toEqual(['Commercial B']);
    await vente('2026-12-22', '10.00', 'Commercial B', 'devis');
    expect(await aTraiter()).toEqual([]);
  });

  it('sous le seuil de jours : rien ; les jours d’absence ne comptent pas ; en congé aujourd’hui : retour indiqué', async () => {
    await toutAJour();
    await tousVendent();
    await evaluees();
    await base.exec(`delete from airtable_transactions where deal_closer = 'Commercial B'`);
    await vente('2026-12-17', '10.00', 'Commercial B'); // 2 jours ouvrés sans vente
    expect(await aTraiter()).toEqual([]);
    await base.exec(`update airtable_transactions set date_ca = '2026-12-16' where deal_closer = 'Commercial B'`);
    await base.query(`select ajouter_absence('auteur-factice', $1, '2026-12-22', '2026-12-24')`, [B]);
    expect((await aTraiter())[0]).toMatchObject({ nom: 'Commercial B', retour: '2026-12-28' });
    await base.query(`select ajouter_absence('auteur-factice', $1, '2026-12-17', '2026-12-17')`, [B]);
    expect(await aTraiter()).toEqual([]);
  });

  it('une alerte d’un autre jour ou d’une personne partie ne remonte pas', async () => {
    await toutAJour();
    await tousVendent();
    await evaluees();
    await alerte('premier_appel_tardif', `${A}:2026-12-18`, '2026-12-18', A);
    await alerte('activite_en_baisse', 'recANCIEN0000001:2026-12-21', '2026-12-21', 'recANCIEN0000001');
    expect(await aTraiter()).toEqual([]);
  });

  it('devis à relancer : strictement plus de 7 jours, équipe seulement, une seule ligne', async () => {
    await toutAJour();
    await tousVendent();
    await evaluees();
    await insererDevis(base, [
      devis('envoye', '2026-12-15T15:02:00Z', '500.00', A), // 7 jours pile : non
      devis('envoye', '2026-12-15T15:01:59Z', '100.50', A),
      devis('envoye', '2026-11-21T15:02:00Z', '200.00', C),
      devis('signe', '2026-11-01T10:00:00Z', '900.00', A, '2026-12-01'),
      devis('envoye', '2026-11-01T10:00:00Z', '900.00', F),
      devis('envoye', '2026-11-01T10:00:00Z', '900.00', null),
    ]);
    const l = await aTraiter();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ categorie: 'a_relancer', nom: null, motifs: [{ regle: 'devis_a_relancer', valeurs: { nb: 2, montant: 300.5, anciennete_max_jours: 31, seuil_jours: 7 } }] });
  });

  it('ventes en retard : ni « sans vente » ni devis, et on le dit ; appels en retard : pareil pour les appels', async () => {
    await collecte('airtable', '2026-12-22T10:00:00Z');
    await collecte('aircall', '2026-12-22T10:00:00Z');
    await collecte('flunter', '2026-12-22T15:00:00Z');
    await insererDevis(base, [devis('envoye', '2026-11-01T10:00:00Z', '900.00', A)]);
    await alerte('premier_appel_tardif', `${A}:2026-12-21`, '2026-12-21', A);
    expect((await aTraiter()).map((x) => [x.categorie, (x.motifs as Ligne[])[0]!.regle])).toEqual([['non_verifie', 'ventes_en_retard'], ['non_verifie', 'appels_en_retard']]);
  });

  it('alertes d’appels pas encore évaluées ce jour ouvré : dit ; le samedi : rien à attendre', async () => {
    await toutAJour();
    await tousVendent();
    expect((await aTraiter()).map((x) => (x.motifs as { regle: string; valeurs: Ligne }[])[0])).toEqual([{ regle: 'appels_non_verifies', valeurs: { jour: '2026-12-21' } }]);
    await toutAJour('2026-12-19T15:00:00Z');
    await vente('2026-12-18', '10.00', 'Commercial A');
    await vente('2026-12-18', '10.00', 'Commercial B');
    await vente('2026-12-18', '10.00', 'Commercial C');
    expect(await aTraiter('2026-12-19T15:00:00Z')).toEqual([]);
  });

  it('lit les alertes que le moteur écrit vraiment au brief du matin', async () => {
    for (const s of ['airtable', 'aircall', 'flunter']) await collecte(s, '2026-12-22T08:05:00Z');
    await tousVendent();
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-21T10:24:00Z', conversation: 40 }); // 11:24
    const { rows } = await base.query<{ id: number }>(`select ouvrir_alertes('2026-12-22T08:10:00Z', true) as id`);
    await base.query(`select * from evaluer_alertes($1, '2026-12-22T08:10:00Z')`, [rows[0]!.id]);
    const l = await aTraiter('2026-12-22T08:11:00Z');
    expect(l.map((x) => [x.nom, (x.motifs as { valeurs: Ligne }[])[0]!.valeurs.heure_premier_appel])).toEqual([['Commercial A', '11:24:00']]);
    expect(await une(`nb_alertes_du_jour('2026-12-22T08:11:00Z')`)).toEqual({ jour: '2026-12-22', nb: 1 });
  });
});

describe('ce qui va bien', () => {
  // Données collectées depuis janvier : la semaine précédente est couverte (C15).
  beforeEach(() => venteCreee('2026-01-15', '2026-01-15T10:00:00Z', '1.00'));
  const bien = (m = MARDI_16H) => lire('ce_qui_va_bien($1::timestamptz)', m);
  const faits = async (m?: string) => (await bien(m)).map((x) => [x.fait, x.nom]);

  it('hausse d’au moins 20 % pile, à nombre de jours égal : 19,99 % non', async () => {
    await toutAJour();
    await vente('2026-12-14', '100.00');
    await vente('2026-12-21', '119.99');
    expect(await faits()).toEqual([]);
    await vente('2026-12-21', '0.01');
    expect(await faits()).toEqual([['hausse_semaine', null], ['hausse_semaine', 'Commercial A']]);
    expect((await bien())[0]!.valeurs).toMatchObject({ ca: 120, ca_reference: 100, ecart: 20, ecart_pct: 20, jours: 1 });
  });

  it('trois faits au plus : objectifs atteints d’abord, puis l’équipe, puis le plus gros gain en euros ; jamais un freelance', async () => {
    await toutAJour();
    for (const n of ['Commercial A', 'Commercial B', 'Commercial C', 'Freelance F']) await vente('2026-12-14', '100.00', n);
    await vente('2026-12-21', '300.00', 'Commercial A');
    await vente('2026-12-21', '650.00', 'Commercial B');
    await vente('2026-12-21', '40.00', 'Commercial C');
    await vente('2026-12-21', '5000.00', 'Freelance F');
    expect(await faits()).toEqual([['hausse_semaine', null], ['hausse_semaine', 'Commercial B'], ['hausse_semaine', 'Commercial A']]);
    await vente('2026-12-22', '10.00', 'Commercial C'); // 1000 pile : objectif atteint
    await base.query(`insert into objectifs_mensuels (commercial_record_id, mois, montant) values ($1, '2026-12-01', 150)`, [C]);
    expect(await faits()).toEqual([['objectif_semaine_equipe', null], ['objectif_mois_personne', 'Commercial C'], ['hausse_semaine', null]]);
  });

  it('aucun fait sans référence, sans jour terminé, ni sur des ventes en retard', async () => {
    await toutAJour();
    await vente('2026-12-21', '500.00');
    expect(await faits()).toEqual([]); // référence à 0
    await vente('2026-12-14', '100.00');
    expect(await faits('2026-12-21T15:00:00Z')).toEqual([]); // lundi : aucun jour terminé
    await base.exec('delete from collect_runs');
    expect(await faits()).toEqual([]);
  });
});

describe('constat du jour : la première condition vraie gagne', () => {
  const constat = (m = MARDI_16H) => une('constat_aujourdhui($1::timestamptz)', m);

  it('1. source en retard, avant tout jugement', async () => {
    await toutAJour();
    await vente('2026-12-21', '5000.00');
    await base.exec(`delete from collect_runs where source = 'flunter'`);
    await collecte('flunter', '2026-12-22T12:02:00Z');
    expect(await constat()).toMatchObject({ code: 'donnees_en_retard', valeurs: { ventes_en_retard: false, appels_en_retard: true } });
  });

  it('2. objectif atteint pile', async () => {
    await toutAJour();
    await vente('2026-12-21', '999.99');
    expect((await constat()).code).toBe('projection_suffisante');
    await vente('2026-12-22', '0.01');
    expect(await constat()).toMatchObject({ code: 'objectif_atteint', valeurs: { avancement: { depassement: 0 } } });
  });

  it('3. projection égale à l’objectif : le cap est tenu ; 4. un centime de moins par jour : il manque', async () => {
    await toutAJour();
    await vente('2026-12-21', '250.00'); // projection : 250 × 4 = 1000
    expect(await constat()).toMatchObject({ code: 'projection_suffisante', valeurs: { avancement: { avance: 0 } } });
    await vente('2026-12-21', '-0.01', 'Commercial A', 'desinscription');
    expect(await constat()).toMatchObject({ code: 'projection_insuffisante', valeurs: { avancement: { manque_par_jour: 375.01 } } });
  });

  it('5. premier jour ouvré : le CA du jour, sans jugement ; sans objectif : pareil', async () => {
    await toutAJour('2026-12-21T15:00:00Z');
    await vente('2026-12-21', '80.00');
    expect(await constat('2026-12-21T15:00:00Z')).toMatchObject({ code: 'ca_du_jour', valeurs: { ca_jour: 80 } });
    await toutAJour();
    await base.exec(`delete from reglages where cle = 'objectif_equipe_hebdo'`);
    expect((await constat()).code).toBe('ca_du_jour');
    await base.exec(`insert into reglages (cle, valeur, unite, libelle) values ('objectif_equipe_hebdo', 1000, 'euros', 'Objectif factice')`);
  });

  it('le jour est celui de Paris : 23 h 30 UTC est déjà demain', async () => {
    await toutAJour('2026-12-21T23:30:00Z');
    expect((await constat('2026-12-21T23:30:00Z')).valeurs).toMatchObject({ jour: '2026-12-22' });
  });
});

describe('de la base à la phrase', () => {
  it('les phrases lisent les lignes telles que la base les rend', async () => {
    const lisible = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
    await toutAJour();
    await venteCreee('2026-01-15', '2026-01-15T10:00:00Z', '1.00');
    await vente('2026-12-14', '100.00');
    await vente('2026-12-21', '200.00');
    await vente('2026-12-21', '10.00', 'Commercial C');
    await vente('2026-12-16', '10.00', 'Commercial B');
    await insererDevis(base, [devis('envoye', '2026-12-01T10:00:00Z', '300.00', A)]);
    const c = phraseConstat((await une('constat_aujourdhui($1::timestamptz)', MARDI_16H)) as LigneConstat, '2026');
    expect([c.titre, c.suite].map((s) => lisible(s!))).toEqual([
      'Au rythme actuel, la semaine finirait à 160 € sous l’objectif.', 'Pour l’atteindre, il faut 395,00 € par jour ouvré, de demain au jeudi 24/12.',
    ]);
    const l = ((await lire('a_traiter($1::timestamptz)', MARDI_16H)) as LigneATraiter[]).map((x) => phraseATraiter(x, '2026'));
    expect(l.map((x) => x.titre)).toEqual([
      'Commercial B n’a rien vendu un jour ouvré depuis mercredi 16/12', '1 devis attend une signature depuis plus de 7 jours', 'Les premiers appels et les baisses d’activité',
    ]);
    expect(((await lire('ce_qui_va_bien($1::timestamptz)', MARDI_16H)) as LigneQuiVaBien[]).map((x) => phraseQuiVaBien(x)).map((p) => lisible(p.fort + p.suite))).toEqual([
      'L’équipe est en hausse de 110,0 % sur la semaine précédente, à la même date (1 jour ouvré)',
      'Commercial A est en hausse de 100,0 % sur la semaine précédente, à la même date (1 jour ouvré)',
    ]);
  });
});

describe('pastille des alertes', () => {
  it('alertes déclenchées aujourd’hui ; les devis d’un brief comptent une fois ; ni brief, ni stock initial, ni veille', async () => {
    await alerte('brief_matin', '2026-12-22', '2026-12-22', null);
    await alerte('premier_appel_tardif', 'x:1', '2026-12-21', A);
    await alerte('activite_en_baisse', 'x:2', '2026-12-21', A, { declenchee: false, statut: 'sans_objet' });
    await alerte('devis_non_signe', 'd3', '2026-12-01', A, { statut: 'etat_initial' });
    expect(await une('nb_alertes_du_jour($1::timestamptz)', MARDI_16H)).toEqual({ jour: '2026-12-22', nb: 1 }); // stock initial ignoré
    await alerte('devis_non_signe', 'd1', '2026-12-14', A);
    await alerte('devis_non_signe', 'd2', '2026-12-14', A);
    await alerte('jours_sans_vente', 'x:3', '2026-12-16', B, { evaluee: '2026-12-21T08:10:00Z' });
    expect(await une('nb_alertes_du_jour($1::timestamptz)', MARDI_16H)).toEqual({ jour: '2026-12-22', nb: 2 });
  });
});

describe('aucun changement visible', () => {
  const NOUVEAUX = [
    'heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_devis_archive_jours',
    'seuil_mi_mois_pct', 'seuil_statut_retard_pct', 'seuil_ecart_net_pct', 'seuil_jour_decroche_pct', // tranche 9.2a
    'min_contacts_ecart_net', 'min_devis_ecart_net', // tranche 9.3.1a
  ];

  it('les nouveaux réglages existent, mais la page Réglages actuelle ne les reçoit pas', async () => {
    const tous = (await lire('liste_reglages(true)')).map((l) => l.cle);
    const actuels = (await lire('liste_reglages()')).map((l) => l.cle);
    expect(tous).toEqual(expect.arrayContaining(NOUVEAUX));
    expect(actuels).toHaveLength(18);
    expect(tous.filter((c) => !NOUVEAUX.includes(c as string))).toEqual(actuels);
  });

  it('chaque nouvelle fonction est réservée au serveur', async () => {
    const { rows } = await base.query<{ nom: string; serveur: boolean; public: boolean }>(
      `select p.proname as nom, has_function_privilege('service_role', p.oid, 'execute') as serveur, has_function_privilege('anon', p.oid, 'execute') as public
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1) order by 1`,
      [['ordre_personnes', 'jour_ouvre_precedent', 'ca_jour_ouvre_precedent', 'fraicheur_ecran', 'avancement_equipe', 'activite_jour', 'plus_long_trou_jour', 'soir_week_end', 'a_traiter', 'ce_qui_va_bien', 'constat_aujourdhui', 'nb_alertes_du_jour', 'liste_reglages']],
    );
    expect(rows).toHaveLength(13);
    expect(rows.filter((r) => !r.serveur || r.public)).toEqual([]);
  });

  it('la description de la table des réglages ne contient plus de prénom, même si la production a l’ancien texte', async () => {
    const ancienne = await creerBaseMigree({ avant: MIGRATION });
    try {
      await ancienne.exec(`comment on table reglages is 'Réglages métier modifiables par Prénom (formulaire au lot 7).'`);
      await appliquerMigration(ancienne, MIGRATION);
      const { rows } = await ancienne.query<{ d: string }>(`select obj_description('public.reglages'::regclass) as d`);
      expect(rows[0]!.d).toMatch(/modifiables par la directrice commerciale/);
      expect(rows[0]!.d).not.toContain('Prénom');
    } finally {
      await ancienne.close();
    }
  });
});
