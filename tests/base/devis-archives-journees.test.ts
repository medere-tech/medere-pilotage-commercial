import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { appelAircall, insererCommerciauxAppels, insererUtilisateursAircall, viderAppels } from '../aide/donnees-appels';
import { insererTransactions, tx } from '../aide/donnees-ca';
import { devis, insererDevis } from '../aide/donnees-devis-clients';

/*
 * Lot 9.1a, corrections du 22/12/2026 : devis anciens archivés (C33) et journées spéciales de
 * l'équipe (C34). Horloge simulée, données inventées. Le jeudi 17/12/2026 est un jour ouvré
 * ordinaire du calendrier ; décembre : Paris = UTC + 1.
 */
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const F = 'recCOMMERCIALF01'; // freelance
const AUTEUR = 'auteur-factice';
const VENDREDI = '2026-12-18T08:10:00Z'; // brief du vendredi 18/12, 9 h 10

let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await base.exec(`alter table journees_speciales disable trigger user; delete from journees_speciales; alter table journees_speciales enable trigger user;
    alter table reglages_journal disable trigger user; delete from reglages_journal; alter table reglages_journal enable trigger user;
    delete from alertes; delete from alertes_executions; delete from collect_runs; delete from absences; delete from airtable_transactions;`);
  await viderAppels(base);
  await insererCommerciauxAppels(base);
  await insererUtilisateursAircall(base);
  await base.exec(`alter table reglages disable trigger user;
    update reglages set valeur = case cle when 'seuil_devis_jours' then 7 when 'seuil_devis_archive_jours' then 90 when 'jours_sans_vente' then 3
      when 'heure_brief_matin' then 900 when 'heure_fin_brief_matin' then 1200 when 'heure_limite_premier_appel' then 1100 when 'seuil_baisse_activite_pct' then 30
      when 'jours_min_moyenne_activite' then 5 when 'retard_collecte_heures' then 2 when 'objectif_equipe_hebdo' then 1000 else valeur end;
    alter table reglages enable trigger user;`);
});

type Ligne = Record<string, unknown>;
async function lire(appel: string, ...args: unknown[]): Promise<Ligne[]> {
  const { rows } = await base.query<{ r: Ligne[] }>(`select coalesce(json_agg(t), '[]'::json) as r from ${appel} t`, args);
  return rows[0]!.r;
}
async function executer(maintenant: string): Promise<{ motifs: string[]; brief: Ligne | null }> {
  const fin = new Date(Date.parse(maintenant) - 60_000).toISOString();
  for (const s of ['airtable', 'aircall', 'flunter'])
    await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '1 minute', $2, 'succes', 1, 'incrementale')`, [s, fin]);
  const { rows: o } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, true) as id', [maintenant]);
  const { rows } = await base.query<{ motifs: string[] }>('select motifs from evaluer_alertes($1, $2::timestamptz)', [o[0]!.id, maintenant]);
  await base.query(`select terminer_alertes($1, 'succes', null, 0, $2::timestamptz)`, [o[0]!.id, maintenant]);
  const { rows: b } = await base.query<{ valeurs: Ligne }>(`select valeurs from alertes where regle = 'brief_matin' order by id desc limit 1`);
  return { motifs: rows[0]!.motifs, brief: b[0]?.valeurs ?? null };
}
const ajouterJournee = (jour: string, libelle = 'Journée factice', auteur = AUTEUR) =>
  sousRole(base, 'service_role', async () => Number((await base.query<{ id: number }>('select ajouter_journee_speciale($1, $2::date, $3) as id', [auteur, jour, libelle])).rows[0]!.id));
/** nb appels de A le jour donné, à partir de 9 h. */
async function appels(jour: string, nb: number, utilisateur = '501') {
  for (let i = 0; i < nb; i++) await appelAircall(base, { utilisateur, debut: `${jour}T08:${String(i).padStart(2, '0')}:00Z`, numero: `h-${utilisateur}-${i}` });
}

describe('devis anciens archivés', () => {
  const M = '2026-12-22T10:00:00Z';
  // 90 jours pile avant M : 23/09/2026 10:00 UTC.
  const PILE = '2026-09-23T10:00:00Z';
  const APRES = '2026-09-23T09:59:59Z';

  it('90 jours pile : encore en attente ; une seconde de plus : archivé, jamais dans les deux listes', async () => {
    await insererDevis(base, [devis('envoye', PILE, '100.00', A), devis('envoye', APRES, '40.50', A), devis('envoye', '2026-01-10T10:00:00Z', '9.50', F), devis('envoye', '2026-12-20T10:00:00Z', '7.00', null)]);
    const attente = await lire('devis_en_attente_liste($1::timestamptz)', M);
    const archives = await lire('devis_archives_liste($1::timestamptz)', M);
    expect(attente.map((d) => d.montant)).toEqual([100, 7]);
    expect(archives.map((d) => [d.montant, d.bloc, d.anciennete_jours])).toEqual([[9.5, 'freelances', 346], [40.5, 'equipe', 90]]);
    const total = (l: Ligne[], bloc: string) => l.find((x) => x.bloc === bloc && x.ligne === 'total');
    expect(total(await lire('devis_en_attente($1::timestamptz)', M), 'equipe')).toMatchObject({ nb_devis: 1, montant: 100 });
    expect(total(await lire('devis_en_attente($1::timestamptz)', M), 'total')).toMatchObject({ nb_devis: 2, montant: 107 });
    expect(await lire('devis_archives($1::timestamptz)', M)).toEqual([
      { bloc: 'equipe', nb_devis: 1, montant: 40.5, seuil_jours: 90 }, { bloc: 'freelances', nb_devis: 1, montant: 9.5, seuil_jours: 90 },
      { bloc: 'non_attribue', nb_devis: 0, montant: 0, seuil_jours: 90 }, { bloc: 'total', nb_devis: 2, montant: 50, seuil_jours: 90 },
    ]);
  });

  it('un devis sans date de création reste en attente, jamais archivé au hasard', async () => {
    await insererDevis(base, [{ ...devis('envoye', PILE, '100.00', A), cree_le: null }]);
    expect(await lire('devis_en_attente_liste($1::timestamptz)', M)).toHaveLength(1);
    expect(await lire('devis_archives_liste($1::timestamptz)', M)).toEqual([]);
  });

  it('signé plus tard : il redevient signé de lui-même ; le taux de signature compte l’archivé comme non signé', async () => {
    const vieux = devis('envoye', '2026-06-10T10:00:00Z', '50.00', A);
    await insererDevis(base, [vieux, devis('signe', '2026-06-11T10:00:00Z', '60.00', A, '2026-06-12')]);
    const taux = async () => (await lire(`signature_devis('mois', '2026-06-15', '2026-12-22')`)).find((l) => l.bloc === 'equipe' && l.ligne === 'total');
    expect(await taux()).toMatchObject({ nb_crees: 2, nb_signes: 1, taux_pct: 50 });
    await base.query(`update airtable_devis set statut = 'signe', date_signature = '2026-12-21' where record_id = $1`, [vieux.record_id]);
    expect(await lire('devis_archives_liste($1::timestamptz)', M)).toEqual([]);
    expect(await taux()).toMatchObject({ nb_crees: 2, nb_signes: 2, taux_pct: 100 });
  });

  it('le délai est un réglage', async () => {
    await insererDevis(base, [devis('envoye', '2026-11-20T10:00:00Z', '50.00', A)]);
    expect(await lire('devis_archives_liste($1::timestamptz)', M)).toHaveLength(0);
    await base.exec(`update reglages set valeur = 30 where cle = 'seuil_devis_archive_jours'`);
    expect(await lire('devis_archives_liste($1::timestamptz)', M)).toHaveLength(1);
  });

  it('brief et « À traiter » : ni compté, ni alerté', async () => {
    await insererDevis(base, [devis('envoye', '2026-08-01T10:00:00Z', '900.00', A), devis('envoye', '2026-12-01T10:00:00Z', '30.00', A)]);
    const { brief } = await executer(VENDREDI);
    expect(brief!.devis_en_attente).toMatchObject({ nb_devis: 1, montant: 30 });
    const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from alertes where regle = 'devis_non_signe'`);
    expect(rows[0]!.n).toBe(1);
    const relance = (await lire('a_traiter($1::timestamptz)', VENDREDI)).find((l) => l.categorie === 'a_relancer')!;
    expect(relance.motifs).toMatchObject([{ valeurs: { nb: 1, montant: 30 } }]);
  });
});

describe('journées spéciales : saisie et journal', () => {
  const journal = async () => (await lire('journal_reglages(50)')).map((l) => [l.objet, l.action, l.libelle, l.journee_avant, l.journee_apres, l.auteur]);

  it('ajout, modification, suppression journalisés (qui, avant, après) ; rien sans changement', async () => {
    const id = await ajouterJournee('2026-12-17', '  Rencontres factices ');
    await sousRole(base, 'service_role', async () => {
      await base.query(`select modifier_journee_speciale('autre-auteur', $1, '2026-12-16', 'Rencontres factices')`, [id]);
      await base.query(`select modifier_journee_speciale('autre-auteur', $1, '2026-12-16', 'Rencontres factices')`, [id]);
    });
    expect(await lire('liste_journees_speciales()')).toMatchObject([{ id, jour: '2026-12-16', libelle: 'Rencontres factices' }]);
    await sousRole(base, 'service_role', () => base.query(`select supprimer_journee_speciale($1, $2)`, [AUTEUR, id]));
    const j17 = { jour: '2026-12-17', libelle: 'Rencontres factices' }, j16 = { ...j17, jour: '2026-12-16' };
    expect(await journal()).toEqual([
      ['journee', 'suppression', 'Journée spéciale', j16, null, AUTEUR],
      ['journee', 'modification', 'Journée spéciale', j17, j16, 'autre-auteur'],
      ['journee', 'ajout', 'Journée spéciale', null, j17, AUTEUR],
    ]);
  });

  it('refus : même jour deux fois, libellé vide ou trop long, auteur absent, journée introuvable', async () => {
    await ajouterJournee('2026-12-17');
    await expect(ajouterJournee('2026-12-17')).rejects.toThrow(/journees_speciales_jour_key/);
    await expect(ajouterJournee('2026-12-18', '   ')).rejects.toThrow(/journees_speciales_libelle_check/);
    await expect(ajouterJournee('2026-12-18', 'x'.repeat(101))).rejects.toThrow(/journees_speciales_libelle_check/);
    await expect(ajouterJournee('2026-12-18', 'Factice', ' ')).rejects.toThrow(/auteur absent/);
    await expect(sousRole(base, 'service_role', () => base.query(`select supprimer_journee_speciale('x', 999999)`))).rejects.toThrow(/introuvable/);
    await expect(sousRole(base, 'service_role', () => base.query(`select modifier_journee_speciale('x', 999999, '2026-12-18', 'a')`))).rejects.toThrow(/introuvable/);
  });

  it('le serveur n’écrit que par les fonctions ; l’API publique n’a rien', async () => {
    await expect(sousRole(base, 'service_role', () => base.query(`insert into journees_speciales (jour, libelle) values ('2026-12-17', 'x')`))).rejects.toThrow(/permission denied/);
    await expect(sousRole(base, 'anon', () => base.query('select * from journees_speciales'))).rejects.toThrow(/permission denied/);
    const { rows } = await base.query<{ nom: string; serveur: boolean; anonyme: boolean }>(
      `select p.proname as nom, has_function_privilege('service_role', p.oid, 'execute') as serveur, has_function_privilege('anon', p.oid, 'execute') as anonyme
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = any($1)`,
      [['ajouter_journee_speciale', 'modifier_journee_speciale', 'supprimer_journee_speciale', 'liste_journees_speciales', 'jours_ouvres_activite', 'devis_archives', 'devis_archives_liste', 'devis_envoyes', 'journal_reglages']],
    );
    expect(rows).toHaveLength(9);
    expect(rows.filter((r) => !r.serveur || r.anonyme)).toEqual([]);
  });
});

describe('journées spéciales : traitées comme un jour férié pour l’activité', () => {
  it('moyennes de la semaine : le jour sort du diviseur, ses appels restent comptés à part', async () => {
    await appels('2026-12-16', 10);
    await appels('2026-12-17', 2);
    const lireA = async () => (await lire(`moyennes_activite_semaine('2026-12-14', '2026-12-21')`)).find((l) => l.commercial_record_id === A)!;
    expect(await lireA()).toMatchObject({ jours_ouvres_termines: 5, appels_jours_ouvres: 12, appels_par_jour: 2.4, appels_hors_jours_ouvres: 0 });
    await ajouterJournee('2026-12-17');
    expect(await lireA()).toMatchObject({ jours_ouvres_termines: 4, appels_jours_ouvres: 10, appels_par_jour: 2.5, appels_hors_jours_ouvres: 2, jours_retenus: 4 });
  });

  it('activité en baisse : le jour sort de la moyenne des 28 jours', async () => {
    for (const j of ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14']) await appels(j, 10);
    await appels('2026-12-17', 1);
    const lireA = async () => (await lire(`alertes_activite('2026-12-18')`)).find((l) => l.commercial_record_id === A)!;
    expect(await lireA()).toMatchObject({ jours_retenus: 6, total_appels_retenus: 51 });
    await ajouterJournee('2026-12-17');
    expect(await lireA()).toMatchObject({ jours_retenus: 5, total_appels_retenus: 50 });
  });

  it('jours sans vente : le jour ne compte pas dans la série, au brief comme dans la vue détaillée', async () => {
    for (const n of ['Commercial A', 'Commercial C']) await insererTransactions(base, [tx('2026-12-17', '10.00', n)]);
    await insererTransactions(base, [tx('2026-12-14', '10.00', 'Commercial B')]);
    await ajouterJournee('2026-12-16');
    const lireB = async () => (await lire(`jours_sans_vente('2026-12-18')`)).find((l) => l.commercial_record_id === B)!;
    expect(await lireB()).toMatchObject({ nb_jours: 2 });
    await executer(VENDREDI);
    expect(await lire(`(select * from alertes where regle = 'jours_sans_vente')`)).toEqual([]);
    // Le lundi suivant, la série atteint 3 jours : la journée spéciale n'est pas citée.
    await executer('2026-12-21T08:10:00Z');
    const alerte = (await lire(`(select * from alertes where regle = 'jours_sans_vente' and commercial_record_id = '${B}')`))[0]!;
    expect((alerte.valeurs as Ligne).jours).toEqual(['2026-12-15', '2026-12-17', '2026-12-18']);
  });

  it('brief du lendemain : aucune alerte d’appels, le motif le dit ; CA du dernier jour ouvré inchangé', async () => {
    await appels('2026-12-17', 1);
    await insererTransactions(base, [tx('2026-12-17', '123.45', 'Commercial A')]);
    await ajouterJournee('2026-12-17', 'Rencontres factices');
    await base.query(`select ajouter_absence('x', $1, '2026-12-17', '2026-12-18')`, [B]);
    const { brief, motifs } = await executer(VENDREDI);
    expect(brief).toMatchObject({
      dernier_jour_ouvre: '2026-12-17', ca_dernier_jour_ouvre: 123.45,
      activite: { evaluee: false, motif: 'journée spéciale (Rencontres factices)', sans_appel: [], en_conge: [{ commercial_record_id: B, retour: '2026-12-21' }] },
    });
    expect(motifs).toContain('alertes d’appels non évaluées : journée spéciale (Rencontres factices)');
    expect(await lire(`(select * from alertes where regle in ('premier_appel_tardif', 'activite_en_baisse'))`)).toEqual([]);
    const regles = (await lire('a_traiter($1::timestamptz)', VENDREDI)).flatMap((l) => (l.motifs as Ligne[]).map((m) => m.regle));
    expect(regles).not.toContain('appels_non_verifies');
  });

  it('journée saisie après le brief : « À traiter » ne montre plus les alertes d’appels de ce jour', async () => {
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-17T11:00:00Z' }); // 12 h : tardif
    await executer(VENDREDI);
    const tardifs = async () => (await lire('a_traiter($1::timestamptz)', VENDREDI)).filter((l) => (l.motifs as Ligne[]).some((m) => m.regle === 'premier_appel_tardif')).length;
    expect(await tardifs()).toBe(1);
    await ajouterJournee('2026-12-17');
    expect(await tardifs()).toBe(0);
  });

  it('projection, prorata, CA du jour et appels du jour : inchangés', async () => {
    await appels('2026-12-17', 3);
    await insererTransactions(base, [tx('2026-12-17', '100.00', 'Commercial A'), tx('2026-12-14', '50.00', 'Commercial A')]);
    const photo = async () => JSON.stringify([
      await lire(`avancement_equipe('semaine', '2026-12-18', '2026-12-18')`), await lire(`synthese_mois('2026-12-18', '2026-12-18')`),
      await lire(`ca_jour('2026-12-17', '2026-12-18')`), await lire(`activite_jour('2026-12-17')`), await lire(`comparaison_ca('semaine_precedente', '2026-12-18', '2026-12-18')`),
    ]);
    const avant = await photo();
    await ajouterJournee('2026-12-17');
    expect(await photo()).toBe(avant);
  });
});
