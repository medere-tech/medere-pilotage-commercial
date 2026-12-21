import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { appelFlunter, insererCommerciauxAppels, utilisateurFlunter, viderAppels } from '../aide/donnees-appels';

/*
 * Lot 8 bis, partie A (C27, décision de Déthié du 21/12/2026) : absences des commerciaux,
 * saisies à l'écran des réglages. Commercial actif hors « Hors dashboard », du / au inclus,
 * jours entiers ; au >= du ; pas de chevauchement pour un même commercial. Ajout,
 * modification et suppression passent par le journal immuable du lot 7. Effets : moyennes
 * d'activité de la semaine et alerte C18 (d) sans les jours d'absence ; la vue détaillée
 * des jours sans vente ne change pas. Données inventées.
 */
const AUTEUR = 'auteur-factice';
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';
const H = 'recCOMMERCIALH01';
const ANCIEN = 'recANCIEN0000001';

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

async function viderJournal(): Promise<void> {
  await base.exec(`alter table reglages_journal disable trigger user; delete from reglages_journal; alter table reglages_journal enable trigger user;`);
}

beforeEach(async () => {
  await base.exec(`alter table absences disable trigger user; delete from absences; alter table absences enable trigger user;`);
  await base.exec('delete from airtable_transactions;');
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await viderJournal();
});

function ajouter(commercial: string, du: string, au: string, auteur = AUTEUR) {
  return sousRole(base, 'service_role', async () => {
    const { rows } = await base.query<{ id: number }>(`select ajouter_absence($1, $2, $3::date, $4::date) as id`, [auteur, commercial, du, au]);
    return Number(rows[0]!.id);
  });
}

function modifier(id: number, du: string, au: string, auteur = AUTEUR) {
  return sousRole(base, 'service_role', () => base.query(`select modifier_absence($1, $2, $3::date, $4::date)`, [auteur, id, du, au]));
}

function supprimer(id: number, auteur = AUTEUR) {
  return sousRole(base, 'service_role', () => base.query(`select supprimer_absence($1, $2)`, [auteur, id]));
}

async function journal() {
  const { rows } = await base.query<{ objet: string; action: string; cle: string; commercial_record_id: string; absence_avant: unknown; absence_apres: unknown; auteur: string; ancienne_valeur: string | null }>(
    `select objet, action, cle, commercial_record_id, absence_avant, absence_apres, auteur, ancienne_valeur::text from reglages_journal order by id`,
  );
  return rows;
}

describe('saisie des absences (écran Réglages)', () => {
  it('ajout, modification et suppression passent par le journal immuable du lot 7 (qui, quoi, avant, après)', async () => {
    const id = await ajouter(A, '2026-12-14', '2026-12-18');
    await modifier(id, '2026-12-15', '2026-12-18', 'autre-auteur-factice');
    await supprimer(id);
    const lignes = await journal();
    expect(lignes).toEqual([
      { objet: 'absence', action: 'ajout', cle: 'absence', commercial_record_id: A, absence_avant: null, absence_apres: { du: '2026-12-14', au: '2026-12-18', commercial_record_id: A }, auteur: AUTEUR, ancienne_valeur: null },
      {
        objet: 'absence', action: 'modification', cle: 'absence', commercial_record_id: A,
        absence_avant: { du: '2026-12-14', au: '2026-12-18', commercial_record_id: A }, absence_apres: { du: '2026-12-15', au: '2026-12-18', commercial_record_id: A },
        auteur: 'autre-auteur-factice', ancienne_valeur: null,
      },
      { objet: 'absence', action: 'suppression', cle: 'absence', commercial_record_id: A, absence_avant: { du: '2026-12-15', au: '2026-12-18', commercial_record_id: A }, absence_apres: null, auteur: AUTEUR, ancienne_valeur: null },
    ]);
    await expect(base.query(`delete from reglages_journal`)).rejects.toThrow(/ne se modifient ni ne se suppriment/);
  });

  it('une absence modifiée sans changement n’écrit rien au journal ; une saisie SQL à la main y entre aussi', async () => {
    const id = await ajouter(A, '2026-12-14', '2026-12-18');
    await modifier(id, '2026-12-14', '2026-12-18');
    expect(await journal()).toHaveLength(1);
    await base.query(`update absences set au = '2026-12-19' where id = $1`, [id]);
    expect((await journal()).map((l) => [l.action, l.auteur.startsWith('SQL : ')])).toEqual([
      ['ajout', false],
      ['modification', true],
    ]);
  });

  it('au < du : refusé par la base ; un seul jour (du = au) : accepté', async () => {
    await expect(ajouter(A, '2026-12-18', '2026-12-14')).rejects.toThrow(/absences_dates_check/);
    await expect(ajouter(A, '2026-12-14', '2026-12-14')).resolves.toBeGreaterThan(0);
  });

  it('chevauchement pour un même commercial refusé (bornes incluses), à l’ajout comme à la modification ; deux commerciaux : libre', async () => {
    const id = await ajouter(A, '2026-12-14', '2026-12-18');
    await expect(ajouter(A, '2026-12-18', '2026-12-22')).rejects.toThrow(/absences_chevauchement/);
    await expect(ajouter(A, '2026-12-10', '2026-12-14')).rejects.toThrow(/absences_chevauchement/);
    await expect(ajouter(A, '2026-12-01', '2026-12-31')).rejects.toThrow(/absences_chevauchement/);
    await expect(ajouter(A, '2026-12-19', '2026-12-20')).resolves.toBeGreaterThan(0); // jour suivant : accepté
    await expect(ajouter(B, '2026-12-14', '2026-12-18')).resolves.toBeGreaterThan(0);
    const autre = await ajouter(A, '2027-01-04', '2027-01-08');
    await expect(modifier(autre, '2026-12-18', '2027-01-08')).rejects.toThrow(/absences_chevauchement/);
    await expect(modifier(id, '2026-12-13', '2026-12-18')).resolves.toBeDefined(); // se modifier soi-même : accepté
  });

  it('commercial actif hors « Hors dashboard » seulement : équipe, CA seulement et freelance acceptés ; hors dashboard, inactif ou inconnu refusés', async () => {
    for (const ok of [A, C, F]) await expect(ajouter(ok, '2026-12-14', '2026-12-14')).resolves.toBeGreaterThan(0);
    for (const ko of [H, ANCIEN, 'recINCONNU000001']) {
      await expect(ajouter(ko, '2026-12-14', '2026-12-14')).rejects.toThrow(/commercial non éligible/);
    }
  });

  it('auteur absent : refusé', async () => {
    await expect(ajouter(A, '2026-12-14', '2026-12-14', ' ')).rejects.toThrow(/auteur absent/);
  });

  it('l’API ne peut écrire qu’en passant par les fonctions ; anon et authenticated ne voient rien', async () => {
    await expect(sousRole(base, 'service_role', () => base.query(`insert into absences (commercial_record_id, du, au) values ($1, '2026-12-14', '2026-12-14')`, [A]))).rejects.toThrow(
      /permission denied/,
    );
    for (const role of ['anon', 'authenticated']) {
      await expect(sousRole(base, role, () => base.query('select * from absences'))).rejects.toThrow(/permission denied/);
      await expect(sousRole(base, role, () => base.query(`select ajouter_absence('x', $1, '2026-12-14', '2026-12-14')`, [A]))).rejects.toThrow(/permission denied/);
    }
  });

  it('liste des absences : nom, du, au et retour au jour ouvré suivant la fin (vendredi → lundi ; veille d’un férié → jour d’après)', async () => {
    await ajouter(A, '2026-12-14', '2026-12-18');
    await ajouter(B, '2026-11-09', '2026-11-10');
    const { rows } = await sousRole(base, 'service_role', () =>
      base.query<{ commercial_record_id: string; nom: string; du: string; au: string; retour: string }>(`select commercial_record_id, nom, du::text, au::text, retour::text from liste_absences()`),
    );
    expect(rows).toEqual([
      { commercial_record_id: A, nom: 'Commercial A', du: '2026-12-14', au: '2026-12-18', retour: '2026-12-21' },
      { commercial_record_id: B, nom: 'Commercial B', du: '2026-11-09', au: '2026-11-10', retour: '2026-11-12' },
    ]);
    const { rows: eligibles } = await sousRole(base, 'service_role', () => base.query<{ record_id: string }>(`select record_id from commerciaux_absences() order by record_id`));
    expect(eligibles.map((e) => e.record_id)).toEqual([A, B, C, F].sort());
  });

  it('journal des réglages affiché : les absences y figurent avec le nom du commercial, les réglages gardent leurs valeurs', async () => {
    await ajouter(A, '2026-12-14', '2026-12-18');
    await sousRole(base, 'service_role', () => base.query(`select * from modifier_reglages($1, '{"objectif_equipe_hebdo": 14000}'::jsonb)`, [AUTEUR]));
    const { rows } = await sousRole(base, 'service_role', () =>
      base.query<{ objet: string; action: string | null; libelle: string; ancienne_valeur: string | null; absence_apres: unknown }>(
        `select objet, action, libelle, ancienne_valeur::text, absence_apres from journal_reglages(10) order by id`,
      ),
    );
    expect(rows).toEqual([
      { objet: 'absence', action: 'ajout', libelle: 'Absence : Commercial A', ancienne_valeur: null, absence_apres: { du: '2026-12-14', au: '2026-12-18', commercial_record_id: A } },
      { objet: 'reglage', action: null, libelle: expect.stringMatching(/objectif/i), ancienne_valeur: '13000.00', absence_apres: null },
    ]);
    await sousRole(base, 'service_role', () => base.query(`select * from modifier_reglages($1, '{"objectif_equipe_hebdo": 13000}'::jsonb)`, [AUTEUR]));
  });
});

describe('effets d’une absence', () => {
  /** Moyennes de la semaine du 23/11/2026 au 29/11, vues le samedi 28/11 (5 jours ouvrés terminés). */
  async function moyennes() {
    const { rows } = await base.query<Record<string, unknown>>(
      `select commercial_record_id, jours_ouvres_termines, jours_retenus, jours_absence, appels_par_jour::text, duree_par_jour_secondes,
              heure_moyenne_premier_appel, jours_avec_appel
         from moyennes_activite_semaine('2026-11-28', '2026-11-28') where commercial_record_id = $1`,
      [A],
    );
    return rows[0];
  }

  it('vue semaine : le jour d’absence sort des appels par jour, du temps par jour et de l’heure moyenne du premier appel', async () => {
    await utilisateurFlunter(base, 'u-a', 'commercial.a.adresse-factice');
    // Lundi 23/11 : 4 appels dès 07:00 Paris ; mardi 24 au vendredi 27 : 1 appel à 10:00 Paris, 60 s.
    for (let i = 0; i < 4; i++) await appelFlunter(base, { utilisateur: 'u-a', debut: `2026-11-23T06:0${i}:00Z`, duree: 100, numero: `h-l${i}` });
    for (const j of ['24', '25', '26', '27']) await appelFlunter(base, { utilisateur: 'u-a', debut: `2026-11-${j}T09:00:00Z`, duree: 60, numero: `h-${j}` });
    expect(await moyennes()).toEqual({
      commercial_record_id: A, jours_ouvres_termines: 5, jours_retenus: 5, jours_absence: 0,
      appels_par_jour: '1.6', duree_par_jour_secondes: 128, heure_moyenne_premier_appel: '09:24', jours_avec_appel: 5,
    });
    await ajouter(A, '2026-11-23', '2026-11-23');
    expect(await moyennes()).toEqual({
      commercial_record_id: A, jours_ouvres_termines: 5, jours_retenus: 4, jours_absence: 1,
      appels_par_jour: '1.0', duree_par_jour_secondes: 60, heure_moyenne_premier_appel: '10:00', jours_avec_appel: 4,
    });
  });

  it('vue semaine : absent tous les jours ouvrés terminés → moyennes vides, pas de division par zéro', async () => {
    await ajouter(A, '2026-11-23', '2026-11-29');
    expect(await moyennes()).toMatchObject({ jours_retenus: 0, jours_absence: 5, appels_par_jour: null, duree_par_jour_secondes: null });
  });

  it('C18 (d) porte sur un commercial : ses jours d’absence ne comptent pas dans la série ; la vue détaillée ne change pas', async () => {
    await insererTransactions(base, [tx('2026-12-09', '100.00', 'Commercial A')]); // mercredi 09/12
    // Mardi 15/12 : jeudi 10, vendredi 11, lundi 14 sans vente = 3 jours.
    const serie = async (horsAbsences: boolean | null) => {
      const { rows } = await base.query<{ debut_serie: string; nb_jours: number }>(
        horsAbsences === null
          ? `select debut_serie::text, nb_jours from jours_sans_vente('2026-12-15') where commercial_record_id = $1`
          : `select debut_serie::text, nb_jours from jours_sans_vente('2026-12-15', $2) where commercial_record_id = $1`,
        horsAbsences === null ? [A] : [A, horsAbsences],
      );
      return rows[0];
    };
    expect(await serie(null)).toEqual({ debut_serie: '2026-12-10', nb_jours: 3 });
    await ajouter(A, '2026-12-10', '2026-12-11');
    expect(await serie(null)).toEqual({ debut_serie: '2026-12-10', nb_jours: 3 }); // vue détaillée inchangée
    expect(await serie(false)).toEqual({ debut_serie: '2026-12-10', nb_jours: 3 });
    expect(await serie(true)).toEqual({ debut_serie: '2026-12-14', nb_jours: 1 });
  });

  it('C18 (d) au brief : l’absence supprime l’alerte « 3 jours ouvrés sans vente » de la série', async () => {
    await insererTransactions(base, [tx('2026-12-09', '100.00', 'Commercial A'), tx('2026-12-14', '100.00', 'Commercial B')]);
    await base.query(`update airtable_transactions set cree_le = '2026-12-01T00:00:00Z'`);
    await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs;');
    const executer = async () => {
      const m = '2026-12-15T08:10:00Z';
      await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ('airtable', '2026-12-15T07:58:00Z', '2026-12-15T08:00:00Z', 'succes', 1, 'incrementale')`);
      const { rows: o } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, true) as id', [m]);
      await base.query('select * from evaluer_alertes($1, $2::timestamptz)', [o[0]!.id, m]);
      await base.query(`select terminer_alertes($1, 'succes', null, 0, $2::timestamptz)`, [o[0]!.id, m]);
    };
    await executer();
    const sansVente = async () => (await base.query<{ commercial_record_id: string }>(`select commercial_record_id from alertes where regle = 'jours_sans_vente'`)).rows.map((r) => r.commercial_record_id);
    expect(await sansVente()).toContain(A);

    await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs;');
    await ajouter(A, '2026-12-11', '2026-12-11');
    await executer();
    expect(await sansVente()).not.toContain(A);
  });
});
