import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciaux, insererTransactions, tx, viderDonneesCa, type TransactionFactice } from '../aide/donnees-ca';
import { devis, insererDevis, viderDevisClients } from '../aide/donnees-devis-clients';

/*
 * Lot 5 : alertes sur les seules données Airtable, journal et brief du matin, définis
 * en SQL (evaluer_alertes). Horloge simulée : « maintenant » est toujours passé en
 * argument. Décembre 2026 : Paris = UTC + 1. Le 09/12/2026 est un mercredi, le
 * 11/11/2026 un mercredi férié. Données inventées.
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';

beforeEach(async () => {
  await base.exec('delete from alertes; delete from alertes_executions; delete from collect_runs;');
  await viderDevisClients(base);
  await viderDonneesCa(base);
  await insererCommerciaux(base);
  await base.query(`update reglages set valeur = 20260201 where cle = 'debut_couverture_n1'`);
  // Valeurs de départ des réglages du lot 5 (un test peut les changer).
  await base.query(
    `update reglages set valeur = case cle when 'heure_brief_matin' then 900 when 'heure_fin_brief_matin' then 1200 when 'heure_alerte_mercredi' then 2000
       when 'seuil_alerte_mercredi_pct' then 50 when 'seuil_baisse_n1_pct' then 20 when 'seuil_devis_jours' then 7
       when 'jours_sans_vente' then 3 when 'delai_expiration_envoi_heures' then 24 else valeur end`,
  );
});

/** Collecte Airtable réussie, terminée `minutesAvant` minutes avant `maintenant`. */
async function collecteReussie(maintenant: string, minutesAvant = 10): Promise<void> {
  const fin = new Date(Date.parse(maintenant) - minutesAvant * 60_000).toISOString();
  const debut = new Date(Date.parse(fin) - 60_000).toISOString();
  await base.query(
    `insert into collect_runs (source, started_at, finished_at, status, row_count, mode) values ('airtable', $1, $2, 'succes', 1, 'incrementale')`,
    [debut, fin],
  );
}

async function transactions(liste: TransactionFactice[], creeLe = '2025-12-10T17:23:46Z'): Promise<void> {
  await insererTransactions(base, liste);
  await base.query('update airtable_transactions set cree_le = $1 where cree_le is null', [creeLe]);
}

type Evaluation = { execution: number; bloquee: boolean; nb_creees: number; motifs: string[] };

/**
 * Une exécution complète côté base : ouverture (verrou), évaluation, clôture.
 * `slack` : Slack était-il configuré au moment de l'évaluation (C19) ?
 */
async function executer(maintenant: string, avecCollecte = true, slack = true): Promise<Evaluation> {
  if (avecCollecte) await collecteReussie(maintenant);
  const { rows: o } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, $2) as id', [maintenant, slack]);
  const execution = o[0]!.id;
  const { rows } = await base.query<{ bloquee: boolean; nb_creees: number; motifs: string[] }>(
    'select bloquee, nb_creees, motifs from evaluer_alertes($1, $2::timestamptz)',
    [execution, maintenant],
  );
  await base.query(`select terminer_alertes($1, 'succes', null, 0, $2::timestamptz)`, [execution, maintenant]);
  return { execution, ...rows[0]! };
}

type Alerte = {
  id: number; regle: string; cle: string; periode_debut: string | null; periode_fin: string | null;
  commercial_record_id: string | null; devis_record_id: string | null; declenchee: boolean;
  valeurs: Record<string, unknown>; statut_envoi: string; brief_id: number | null;
};

async function alertes(regle?: string): Promise<Alerte[]> {
  const { rows } = await base.query<Alerte>(
    `select id, regle, cle, periode_debut::text, periode_fin::text, commercial_record_id, devis_record_id, declenchee,
            valeurs, statut_envoi, brief_id
       from alertes where $1::text is null or regle = $1 order by id`,
    [regle ?? null],
  );
  return rows;
}

describe('équipe sous le seuil le mercredi à l’heure du réglage', () => {
  beforeEach(async () => {
    // CA de la semaine du 07/12 : 6 000 € (< 50 % de 13 000 €), dont 1 000 € aujourd'hui.
    await transactions([tx('2026-12-07', '5000.00', 'Commercial A'), tx('2026-12-09', '1000.00', 'Commercial B')]);
  });

  it('19:59 à Paris : rien ; 20:00 : une alerte, avec les valeurs du moment', async () => {
    await executer('2026-12-09T18:59:00Z');
    expect(await alertes('equipe_mercredi')).toHaveLength(0);

    await executer('2026-12-09T19:00:00Z');
    const [alerte, ...reste] = await alertes('equipe_mercredi');
    expect(reste).toHaveLength(0);
    expect(alerte).toMatchObject({ declenchee: true, periode_debut: '2026-12-07', periode_fin: '2026-12-13', statut_envoi: 'a_envoyer', brief_id: null });
    expect(alerte!.valeurs).toMatchObject({ ca_equipe: 6000, objectif: 13000, seuil_pct: 50, seuil_montant: 6500, jour: '2026-12-09' });
  });

  it('au-dessus du seuil : évaluée une fois, non déclenchée, rien à envoyer', async () => {
    await transactions([tx('2026-12-08', '1000.00', 'Commercial A')]);
    await executer('2026-12-09T19:10:00Z');
    await executer('2026-12-09T20:10:00Z');
    const lignes = await alertes('equipe_mercredi');
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ declenchee: false, statut_envoi: 'sans_objet' });
  });

  it('un autre jour que mercredi : jamais', async () => {
    await executer('2026-12-10T19:10:00Z');
    expect(await alertes('equipe_mercredi')).toHaveLength(0);
  });

  it('mercredi férié (11/11/2026) : évaluée comme un autre mercredi (lecture du lot 5, à confirmer par la directrice commerciale)', async () => {
    await transactions([tx('2026-11-09', '100.00', 'Commercial A')]);
    await executer('2026-11-11T19:00:00Z');
    expect(await alertes('equipe_mercredi')).toMatchObject([{ declenchee: true, periode_debut: '2026-11-09' }]);
  });

  it('l’heure et le seuil sont des réglages en base', async () => {
    await base.query(`update reglages set valeur = 2130 where cle = 'heure_alerte_mercredi'`);
    await executer('2026-12-09T20:10:00Z'); // 21:10 à Paris
    expect(await alertes('equipe_mercredi')).toHaveLength(0);
    await base.query(`update reglages set valeur = 40 where cle = 'seuil_alerte_mercredi_pct'`);
    await executer('2026-12-09T20:30:00Z'); // 21:30 : 6 000 € ≥ 40 % de 13 000 € (5 200 €)
    expect(await alertes('equipe_mercredi')).toMatchObject([{ declenchee: false }]);
  });

  it('refuse une heure qui n’en est pas une', async () => {
    await expect(base.query(`update reglages set valeur = 2075 where cle = 'heure_alerte_mercredi'`)).rejects.toThrow(/reglages_heure_check/);
  });

  it('une désinscription datée après coup ne réécrit pas l’alerte déjà évaluée : le journal garde la valeur du moment', async () => {
    await executer('2026-12-09T19:10:00Z');
    // Créée le jeudi, datée au lundi : −665,00 €.
    await transactions([tx('2026-12-07', '-665.00', 'Commercial A', 'desinscription')], '2026-12-10T10:00:00Z');
    await executer('2026-12-09T22:10:00Z');
    await executer('2026-12-10T08:10:00Z');
    const lignes = await alertes('equipe_mercredi');
    expect(lignes).toHaveLength(1);
    expect(lignes[0]!.valeurs).toMatchObject({ ca_equipe: 6000 });
  });
});

describe('C20 : fenêtres du brief et de l’alerte du mercredi (début inclus, fin exclue)', () => {
  beforeEach(async () => {
    await transactions([tx('2026-12-07', '100.00', 'Commercial A')]);
  });
  const FENETRE = 'brief non produit : fenêtre dépassée';

  it('mardi 9:00 à Paris : brief produit', async () => {
    const r = await executer('2026-12-08T08:00:00Z');
    expect((await alertes('brief_matin')).map((b) => b.cle)).toEqual(['2026-12-08']);
    expect(r.motifs.join(' ')).not.toContain(FENETRE);
  });

  it('mardi 11:59 : brief produit', async () => {
    await executer('2026-12-08T10:59:00Z');
    expect((await alertes('brief_matin')).map((b) => b.cle)).toEqual(['2026-12-08']);
  });

  it('mardi 12:00 : aucun brief, motif « fenêtre dépassée » dans l’exécution', async () => {
    const r = await executer('2026-12-08T11:00:00Z');
    expect(await alertes('brief_matin')).toEqual([]);
    expect(r.motifs.join(' ')).toContain(FENETRE);
    const { rows } = await base.query<{ motifs: string[] }>('select motifs from alertes_executions where id = $1', [r.execution]);
    expect(rows[0]!.motifs.join(' ')).toContain(FENETRE);
  });

  it('collecte en retard à 9:10 (bloquée), rétablie à 13:10 : aucun brief ce jour-là', async () => {
    await collecteReussie('2026-12-08T08:10:00Z', 121);
    expect((await executer('2026-12-08T08:10:00Z', false)).bloquee).toBe(true);
    const r = await executer('2026-12-08T12:10:00Z');
    expect(r.bloquee).toBe(false);
    expect(r.motifs.join(' ')).toContain(FENETRE);
    expect(await alertes('brief_matin')).toEqual([]);
  });

  it('un brief déjà produit dans la fenêtre : pas de motif « fenêtre dépassée » l’après-midi', async () => {
    await executer('2026-12-08T08:10:00Z');
    const r = await executer('2026-12-08T13:10:00Z');
    expect(r.motifs.join(' ')).not.toContain(FENETRE);
    expect(await alertes('brief_matin')).toHaveLength(1);
  });

  it('mercredi 23:59 à Paris : alerte du mercredi évaluée', async () => {
    await executer('2026-12-09T22:59:00Z');
    expect((await alertes('equipe_mercredi')).map((a) => a.cle)).toEqual(['2026-12-07']);
  });

  it('jeudi 0:00 et 0:10 à Paris : alerte du mercredi non évaluée', async () => {
    await executer('2026-12-09T23:00:00Z');
    await executer('2026-12-09T23:10:00Z');
    expect(await alertes('equipe_mercredi')).toEqual([]);
  });

  it('la fin de la fenêtre est un réglage en base, postérieure au début (contrainte)', async () => {
    const { rows } = await base.query<{ cle: string; valeur: string; unite: string }>(`select cle, valeur, unite from reglages_alertes() where cle = 'heure_fin_brief_matin'`);
    expect(rows).toEqual([{ cle: 'heure_fin_brief_matin', valeur: '1200.00', unite: 'heure (HHMM)' }]);
    await expect(base.query(`update reglages set valeur = 900 where cle = 'heure_fin_brief_matin'`)).rejects.toThrow(/reglages_fenetre_brief_check/);
    await expect(base.query(`update reglages set valeur = 1300 where cle = 'heure_brief_matin'`)).rejects.toThrow(/reglages_fenetre_brief_check/);
    // Les deux heures changées ensemble, dans une transaction : la contrainte est vérifiée à la fin.
    await base.exec(`begin; update reglages set valeur = 1300 where cle = 'heure_brief_matin'; update reglages set valeur = 1400 where cle = 'heure_fin_brief_matin'; commit;`);
    await executer('2026-12-08T12:30:00Z'); // 13:30 à Paris : dans la nouvelle fenêtre
    expect(await alertes('brief_matin')).toHaveLength(1);
  });
});

describe('fail-closed, verrou et idempotence', () => {
  beforeEach(async () => {
    await transactions([tx('2026-12-07', '100.00', 'Commercial A')]);
    await insererDevis(base, [devis('envoye', '2026-11-20T09:00:00Z', '10.00', A)]);
  });

  it('collecte Airtable plus vieille que retard_collecte_heures : aucune alerte, aucun brief, le journal dit pourquoi', async () => {
    await collecteReussie('2026-12-09T19:10:00Z', 121);
    const r = await executer('2026-12-09T19:10:00Z', false);
    expect(r.bloquee).toBe(true);
    expect(r.motifs.join(' ')).toMatch(/collecte Airtable en retard/);
    expect(await alertes()).toHaveLength(0);
    const { rows } = await base.query<{ statut: string; motifs: string[] }>('select statut, motifs from alertes_executions where id = $1', [r.execution]);
    expect(rows[0]!.motifs.join(' ')).toMatch(/collecte Airtable en retard/);
  });

  it('aucune collecte Airtable réussie : bloquée', async () => {
    const r = await executer('2026-12-08T08:10:00Z', false);
    expect(r.bloquee).toBe(true);
    expect(await alertes()).toHaveLength(0);
  });

  it('collecte à l’heure (2 h pile) : évaluée', async () => {
    await collecteReussie('2026-12-08T08:10:00Z', 120);
    const r = await executer('2026-12-08T08:10:00Z', false);
    expect(r.bloquee).toBe(false);
  });

  it('double exécution : aucun doublon (brief, alertes)', async () => {
    await executer('2026-12-08T08:10:00Z');
    const avant = await alertes();
    await executer('2026-12-08T08:10:00Z');
    await executer('2026-12-08T09:10:00Z');
    expect(await alertes()).toEqual(avant);
    expect(avant.filter((a) => a.regle === 'brief_matin')).toHaveLength(1);
  });

  it('l’unicité est garantie par la base, pas seulement par le code', async () => {
    await executer('2026-12-08T08:10:00Z');
    await expect(
      base.query(
        `insert into alertes (regle, cle, valeurs, evaluee_le, declenchee, statut_envoi) values ('brief_matin', '2026-12-08', '{}', now(), true, 'a_envoyer')`,
      ),
    ).rejects.toThrow(/alertes_regle_cle_key|duplicate key/);
  });

  it('verrou : une seule exécution en cours', async () => {
    await base.query(`select ouvrir_alertes('2026-12-08T08:10:00Z'::timestamptz, true)`);
    await expect(base.query(`select ouvrir_alertes('2026-12-08T08:11:00Z'::timestamptz, true)`)).rejects.toThrow(/déjà en cours/);
    // Une exécution restée en cours plus de 15 minutes est close en échec, la suivante passe.
    await base.query(`select ouvrir_alertes('2026-12-08T08:26:00Z'::timestamptz, true)`);
    const { rows } = await base.query<{ statut: string }>('select statut from alertes_executions order by id');
    expect(rows.map((r) => r.statut)).toEqual(['echec', 'en_cours']);
  });
});

describe('brief du matin', () => {
  beforeEach(async () => {
    await transactions([
      tx('2026-12-07', '3000.00', 'Commercial A'),
      tx('2026-12-07', '1500.00', 'Freelance F'),
      tx('2026-12-01', '2000.00', 'Commercial B'),
      tx('2026-12-02', '2500.00', 'Commercial C'),
    ]);
    await insererDevis(base, [devis('envoye', '2026-12-04T09:00:00Z', '400.00', A), devis('envoye', '2026-12-04T09:00:00Z', '99.00', F)]);
  });

  it('08:59 : rien ; 09:00 : un brief composé des fonctions existantes (aucun second calcul)', async () => {
    await executer('2026-12-08T07:59:00Z');
    expect(await alertes('brief_matin')).toHaveLength(0);
    await executer('2026-12-08T08:00:00Z');
    const [brief] = await alertes('brief_matin');
    expect(brief).toMatchObject({ cle: '2026-12-08', declenchee: true, statut_envoi: 'a_envoyer' });

    const v = brief!.valeurs as Record<string, Record<string, unknown> & unknown>;
    const { rows: veille } = await base.query<{ ca: string }>(
      `select ca from ca_jour('2026-12-07', '2026-12-08') where bloc = 'equipe' and ligne = 'total'`,
    );
    const { rows: semaine } = await base.query<Record<string, unknown>>(`select * from synthese_semaine('2026-12-08', '2026-12-08')`);
    const { rows: comp } = await base.query<Record<string, unknown>>(
      `select * from comparaison_ca('semaine_precedente', '2026-12-08', '2026-12-08') where bloc = 'equipe' and ligne = 'total'`,
    );
    expect(v.jour).toBe('2026-12-08');
    expect(v.dernier_jour_ouvre).toBe('2026-12-07');
    expect(v.ca_dernier_jour_ouvre).toBe(Number(veille[0]!.ca));
    expect(v.ca_dernier_jour_ouvre).toBe(3000);
    expect(v).not.toHaveProperty('ca_veille');
    expect(v.semaine).toMatchObject({ ca_equipe: Number(semaine[0]!.ca_equipe), objectif: 13000, reste_a_faire: 10000, projection: Number(semaine[0]!.projection) });
    expect(v.comparaison_semaine_precedente).toMatchObject({ disponible: true, k: 1, ca: 3000, ca_reference: Number(comp[0]!.ca_reference) });
    expect(v.devis_en_attente).toMatchObject({ nb_devis: 1, montant: 400 });
  });

  it('un seul brief par jour, rattrapé dans la journée si 9 h a été manqué', async () => {
    await executer('2026-12-08T10:10:00Z');
    await executer('2026-12-08T11:10:00Z');
    expect(await alertes('brief_matin')).toHaveLength(1);
  });

  it('pas de brief un samedi, un dimanche ni un jour férié (jours ouvrés C6, lecture du lot 5)', async () => {
    await executer('2026-12-12T08:10:00Z');
    await executer('2026-12-13T08:10:00Z');
    await executer('2026-11-11T08:10:00Z');
    expect(await alertes('brief_matin')).toHaveLength(0);
  });

  it('les alertes du matin sont dans le brief et ne partent pas à part ; les devis y forment un seul bloc (C19)', async () => {
    await insererDevis(base, [devis('envoye', '2026-12-03T09:00:00Z', '5.00', B)]);
    await executer('2026-12-10T08:10:00Z'); // jeudi : le devis du 03/12 a 6 j 23 h 10, rien
    await executer('2026-12-11T08:10:00Z'); // vendredi : il a franchi les 7 jours depuis le brief de jeudi
    const brief = (await alertes('brief_matin')).find((b) => b.cle === '2026-12-11');
    const devisAlerte = await alertes('devis_non_signe');
    expect(devisAlerte).toHaveLength(1);
    expect(devisAlerte[0]).toMatchObject({ brief_id: brief!.id, statut_envoi: 'dans_le_brief' });
    expect(brief!.valeurs.devis_franchis).toEqual({ nb: 1, montant: 5, seuil_jours: 7 });
    // Le bloc remplace les lignes une à une : aucune alerte de devis dans la liste du brief.
    expect((brief!.valeurs.alertes as { regle: string }[]).filter((a) => a.regle === 'devis_non_signe')).toEqual([]);
  });
});

describe('C21 : CA du dernier jour ouvré strictement avant aujourd’hui', () => {
  /** Brief du jour à 9:10 à Paris (`utc` = 9:10 en UTC selon la saison). */
  async function brief(utc: string): Promise<Record<string, unknown>> {
    await executer(utc);
    const [b] = await alertes('brief_matin');
    expect(b).toBeDefined();
    return b!.valeurs;
  }

  /** CA de l'équipe du jour `jour` lu par la fonction existante (aucun second calcul). */
  async function caJour(jour: string, aujourdhui: string): Promise<number> {
    const { rows } = await base.query<{ ca: string }>(
      `select ca from ca_jour($1::date, $2::date) where bloc = 'equipe' and ligne = 'total'`,
      [jour, aujourdhui],
    );
    return Number(rows[0]!.ca);
  }

  it('lundi 14/12/2026 → vendredi 11/12 ; le CA du week-end n’apparaît pas', async () => {
    await transactions([
      tx('2026-12-11', '1100.00', 'Commercial A'),
      tx('2026-12-12', '700.00', 'Commercial A'),
      tx('2026-12-13', '300.00', 'Commercial B'),
    ]);
    const v = await brief('2026-12-14T08:10:00Z');
    expect(v.dernier_jour_ouvre).toBe('2026-12-11');
    expect(v.ca_dernier_jour_ouvre).toBe(await caJour('2026-12-11', '2026-12-14'));
    expect(v.ca_dernier_jour_ouvre).toBe(1100);
  });

  it('mardi 07/04/2026 après le lundi de Pâques férié → vendredi 03/04', async () => {
    await transactions([tx('2026-04-03', '900.00', 'Commercial A'), tx('2026-04-06', '400.00', 'Commercial B')]);
    const v = await brief('2026-04-07T07:10:00Z');
    expect(v.dernier_jour_ouvre).toBe('2026-04-03');
    expect(v.ca_dernier_jour_ouvre).toBe(900);
  });

  it('mercredi 16/12/2026 → mardi 15/12 (la veille)', async () => {
    await transactions([tx('2026-12-15', '1234.56', 'Commercial A'), tx('2026-12-14', '50.00', 'Commercial B')]);
    const v = await brief('2026-12-16T08:10:00Z');
    expect(v.dernier_jour_ouvre).toBe('2026-12-15');
    expect(v.ca_dernier_jour_ouvre).toBe(1234.56);
  });

  it('lundi 04/01/2027 → jeudi 31/12/2026 (vendredi 1er janvier férié, changement d’année)', async () => {
    await transactions([
      tx('2026-12-31', '2500.00', 'Commercial A'),
      tx('2027-01-01', '800.00', 'Commercial B'),
      tx('2027-01-02', '60.00', 'Commercial C'),
    ]);
    const v = await brief('2027-01-04T08:10:00Z');
    expect(v.dernier_jour_ouvre).toBe('2026-12-31');
    expect(v.ca_dernier_jour_ouvre).toBe(await caJour('2026-12-31', '2027-01-04'));
    expect(v.ca_dernier_jour_ouvre).toBe(2500);
  });

  it('le CA du week-end reste compté dans sa semaine (synthese_semaine inchangée)', async () => {
    await transactions([tx('2026-12-11', '1100.00', 'Commercial A'), tx('2026-12-12', '700.00', 'Commercial A')]);
    const { rows } = await base.query<{ ca_equipe: string }>(`select ca_equipe from synthese_semaine('2026-12-12', '2026-12-14')`);
    expect(Number(rows[0]!.ca_equipe)).toBe(1800);
  });
});

describe('devis non signé depuis plus de 7 jours', () => {
  it('7 jours pile : non ; 7 jours et 1 minute : oui ; une seule alerte par devis ; freelances exclus', async () => {
    const pile = devis('envoye', '2026-12-01T08:10:00Z', '10.00', A);
    const plus = devis('envoye', '2026-12-01T08:09:00Z', '20.00', B);
    const freelance = devis('envoye', '2026-11-01T08:09:00Z', '30.00', F);
    const signe = devis('signe', '2026-11-01T08:09:00Z', '40.00', A, '2026-11-02');
    await insererDevis(base, [pile, plus, freelance, signe]);
    await executer('2026-12-07T08:10:00Z'); // brief précédent : aucun des deux n'a encore 7 jours
    await executer('2026-12-08T08:10:00Z');
    const premiere = await alertes('devis_non_signe');
    expect(premiere.map((a) => a.devis_record_id)).toEqual([plus.record_id]);
    expect(premiere[0]!.valeurs).toMatchObject({ montant: 20, seuil_jours: 7, cree_le: '2026-12-01T08:09:00Z' });

    await executer('2026-12-09T08:10:00Z');
    // « 7 jours pile » au brief du 08/12 : il n'avait pas franchi ; il est pris au brief suivant, une seule fois.
    expect((await alertes('devis_non_signe')).map((a) => [a.devis_record_id, a.statut_envoi]).sort()).toEqual(
      [[pile.record_id, 'dans_le_brief'], [plus.record_id, 'dans_le_brief']].sort(),
    );
  });
});

describe('C19 : devis groupés dans le brief, état initial jamais envoyé', () => {
  it('premier passage avec 290 devis anciens : 290 lignes « état initial », aucune envoyée, bloc du brief à 0', async () => {
    const anciens = Array.from({ length: 290 }, (_, i) => devis('envoye', new Date(Date.parse('2026-01-05T09:00:00Z') + i * 3_600_000).toISOString(), '10.00', A));
    await insererDevis(base, anciens);
    await executer('2026-12-08T08:10:00Z');
    const lignes = await alertes('devis_non_signe');
    expect(lignes).toHaveLength(290);
    expect(new Set(lignes.map((l) => l.statut_envoi))).toEqual(new Set(['etat_initial']));
    expect(lignes.every((l) => l.brief_id === null)).toBe(true);
    const [brief] = await alertes('brief_matin');
    expect(brief!.valeurs.devis_franchis).toEqual({ nb: 0, montant: 0, seuil_jours: 7 });
    const { rows } = await base.query<{ regle: string }>(`select regle from alertes_a_envoyer('2026-12-08T08:10:30Z'::timestamptz)`);
    expect(rows.map((r) => r.regle)).toEqual(['brief_matin']); // le brief seul, aucun message de devis
  });

  it('brief suivant avec 3 devis qui franchissent les 7 jours : un seul bloc de 3, aucun message séparé', async () => {
    await insererDevis(base, [devis('envoye', '2026-11-01T09:00:00Z', '99.00', A)]); // stock initial
    await executer('2026-12-08T08:10:00Z');
    await insererDevis(base, [
      devis('envoye', '2026-12-01T10:00:00Z', '10.00', A),
      devis('envoye', '2026-12-01T11:00:00Z', '20.50', B),
      devis('envoye', '2026-12-01T12:00:00Z', '30.25', C),
    ]);
    await executer('2026-12-09T08:10:00Z');
    const brief = (await alertes('brief_matin')).find((b) => b.cle === '2026-12-09');
    expect(brief!.valeurs.devis_franchis).toEqual({ nb: 3, montant: 60.75, seuil_jours: 7 });
    const lignes = await alertes('devis_non_signe');
    expect(lignes.map((l) => l.statut_envoi).sort()).toEqual(['dans_le_brief', 'dans_le_brief', 'dans_le_brief', 'etat_initial']);
    const { rows } = await base.query<{ regle: string }>(`select regle from alertes_a_envoyer('2026-12-09T08:10:30Z'::timestamptz)`);
    // Le brief du 09 seul : celui du 08, jamais pris en charge, a plus de 24 h et a expiré (C19).
    expect(rows.map((r) => r.regle)).toEqual(['brief_matin']);
  });

  it('devis vu pour la première fois après la mise en service mais déjà au-delà des 7 jours au brief précédent : pas dans le bloc (lecture C19, à confirmer)', async () => {
    await executer('2026-12-08T08:10:00Z'); // mise en service : aucun devis
    await insererDevis(base, [devis('envoye', '2026-11-20T09:00:00Z', '42.00', A)]); // collecté en retard
    await executer('2026-12-09T08:10:00Z');
    const [ligne] = await alertes('devis_non_signe');
    expect(ligne).toMatchObject({ statut_envoi: 'etat_initial', brief_id: null });
    const brief = (await alertes('brief_matin')).find((b) => b.cle === '2026-12-09');
    expect(brief!.valeurs.devis_franchis).toEqual({ nb: 0, montant: 0, seuil_jours: 7 });
  });
});

describe('C19 : envoyable seulement si Slack était configuré, expirée après le délai', () => {
  beforeEach(async () => {
    await transactions([tx('2026-12-07', '100.00', 'Commercial A')]);
  });

  it('Slack configuré après 10 jours d’alertes accumulées : 0 envoi', async () => {
    for (let jour = 1; jour <= 10; jour++) {
      const d = String(jour).padStart(2, '0');
      await executer(`2026-12-${d}T08:10:00Z`, true, false); // brief (jours ouvrés), dans la fenêtre C20
      await executer(`2026-12-${d}T19:10:00Z`, true, false); // alerte du mercredi soir
    }
    const accumulees = (await alertes()).filter((a) => a.declenchee);
    expect(accumulees.length).toBeGreaterThan(5);
    expect(accumulees.filter((a) => a.brief_id === null).every((a) => ['non_configure', 'etat_initial'].includes(a.statut_envoi))).toBe(true);
    // Slack branché le samedi 12/12 : rien de neuf à évaluer, rien d'ancien ne part.
    await executer('2026-12-12T08:10:00Z', true, true);
    const { rows } = await base.query(`select id from alertes_a_envoyer('2026-12-12T08:10:30Z'::timestamptz)`);
    expect(rows).toEqual([]);
  });

  it('23 h 59 après l’évaluation : encore prise en charge pour l’envoi', async () => {
    await executer('2026-12-09T08:10:00Z'); // brief du mercredi, Slack configuré
    await executer('2026-12-09T19:10:00Z'); // alerte du soir
    // Le brief a 23 h 59 ; l'alerte du soir, 12 h 59.
    const { rows: avant } = await base.query<{ regle: string }>(`select regle from alertes_a_envoyer('2026-12-10T08:09:00Z'::timestamptz)`);
    expect(avant.map((r) => r.regle).sort()).toEqual(['brief_matin', 'equipe_mercredi']);
  });

  it('24 h 01 après l’évaluation : « expiree », jamais prise en charge ; le délai est un réglage', async () => {
    await executer('2026-12-09T08:10:00Z');
    await executer('2026-12-09T19:10:00Z');
    const { rows } = await base.query(`select id from alertes_a_envoyer('2026-12-10T19:11:00Z'::timestamptz)`);
    expect(rows).toEqual([]);
    expect(new Set((await alertes()).filter((a) => a.brief_id === null && a.declenchee).map((a) => a.statut_envoi))).toEqual(new Set(['expiree']));
    // Le délai vient de la table reglages.
    await base.exec(`delete from alertes; delete from alertes_executions; delete from collect_runs;`);
    await base.query(`update reglages set valeur = 48 where cle = 'delai_expiration_envoi_heures'`);
    await executer('2026-12-09T08:10:00Z');
    await executer('2026-12-09T19:10:00Z');
    const { rows: encore } = await base.query(`select id from alertes_a_envoyer('2026-12-10T19:11:00Z'::timestamptz)`);
    expect(encore).toHaveLength(2);
  });
});

describe('3 jours ouvrés consécutifs sans vente (C13), par commercial de l’équipe des 8', () => {
  it('série coupée par un week-end ; vente à 0 € qui ne compte pas ; une seule alerte par série ; freelances exclus', async () => {
    await transactions([
      tx('2026-12-02', '100.00', 'Commercial A'), // dernière vente de A : mercredi 02/12
      tx('2026-12-07', '100.00', 'Commercial B'), // B a vendu lundi
      tx('2026-12-01', '100.00', 'Commercial C'), // dernière vraie vente de C : mardi 01/12
      tx('2026-12-04', '0.00', 'Commercial C'), // vente à 0 € : ne compte pas
      tx('2026-12-05', '100.00', 'Commercial A'), // samedi : pas un jour ouvré
    ]);
    // Mardi 08/12 : les 3 derniers jours ouvrés terminés sont jeudi 03, vendredi 04, lundi 07.
    await executer('2026-12-08T08:10:00Z');
    const lignes = await alertes('jours_sans_vente');
    expect(lignes.map((l) => [l.commercial_record_id, l.periode_debut])).toEqual(
      expect.arrayContaining([
        [A, '2026-12-03'],
        [C, '2026-12-02'],
      ]),
    );
    expect(lignes.map((l) => l.commercial_record_id)).not.toContain(B);
    expect(lignes.map((l) => l.commercial_record_id)).not.toContain(F);
    expect(lignes.find((l) => l.commercial_record_id === A)!.valeurs).toMatchObject({ jours: ['2026-12-03', '2026-12-04', '2026-12-07'] });

    // Mercredi : même série, aucune nouvelle alerte.
    await executer('2026-12-09T08:10:00Z');
    expect((await alertes('jours_sans_vente')).filter((l) => l.commercial_record_id === A)).toHaveLength(1);
  });

  it('série coupée par un férié (mercredi 11/11/2026)', async () => {
    await transactions([
      tx('2026-11-09', '100.00', 'Commercial A'),
      tx('2026-11-12', '100.00', 'Commercial B'),
      tx('2026-11-13', '100.00', 'Commercial C'),
    ]);
    // Vendredi 13/11 : jeudi 12, mardi 10 (le 11 est férié), lundi 09 (vente) : pas de série pour A.
    await executer('2026-11-13T08:10:00Z');
    expect((await alertes('jours_sans_vente')).filter((l) => l.commercial_record_id === A)).toHaveLength(0);
    // Lundi 16/11 : vendredi 13, jeudi 12, mardi 10 : série depuis le 10.
    await executer('2026-11-16T08:10:00Z');
    expect((await alertes('jours_sans_vente')).filter((l) => l.commercial_record_id === A).map((l) => l.periode_debut)).toEqual(['2026-11-10']);
  });
});

describe('CA de la semaine inférieur de 20 % à la même semaine N-1 (au brief, C15)', () => {
  it('N-1 non disponible : aucune alerte, motif écrit au journal', async () => {
    await transactions([tx('2026-12-07', '1.00', 'Commercial A')]);
    const r = await executer('2026-12-10T08:10:00Z');
    expect(await alertes('baisse_n1')).toHaveLength(0);
    expect(r.motifs.join(' ')).toMatch(/N-1 non disponible.*reference_non_couverte/);
  });

  it('couverte : alerte à 20 % ou plus de baisse, au plus une par semaine', async () => {
    await base.query(`update reglages set valeur = 20250101 where cle = 'debut_couverture_n1'`);
    await transactions(
      [
        // Semaine ISO 50 de 2026 (07/12 au 13/12) face à la semaine 50 de 2025 (08/12 au 14/12).
        tx('2025-12-08', '1000.00', 'Commercial A'),
        tx('2025-12-10', '5000.00', 'Commercial A'), // 3e jour ouvré de la référence : compris (k = 3)
        tx('2026-12-07', '800.00', 'Commercial A'),
        tx('2026-12-09', '4000.00', 'Commercial A'),
      ],
      '2025-01-01T00:00:00Z',
    );
    // Jeudi 10/12/2026 : k = 3 (lundi, mardi, mercredi) ; 4 800 € face à 6 000 € : −20 % pile → alerte.
    await executer('2026-12-10T08:10:00Z');
    const [alerte, ...reste] = await alertes('baisse_n1');
    expect(reste).toHaveLength(0);
    expect(alerte).toMatchObject({ cle: '2026-12-07', declenchee: true, statut_envoi: 'dans_le_brief' });
    expect(alerte!.valeurs).toMatchObject({ ca: 4800, ca_reference: 6000, seuil_pct: 20, k: 3 });

    await executer('2026-12-11T08:10:00Z');
    expect(await alertes('baisse_n1')).toHaveLength(1);
  });

  it('baisse de 19,9 % : pas d’alerte', async () => {
    await base.query(`update reglages set valeur = 20250101 where cle = 'debut_couverture_n1'`);
    await transactions([tx('2025-12-08', '1000.00', 'Commercial A'), tx('2026-12-07', '801.00', 'Commercial A')], '2025-01-01T00:00:00Z');
    await executer('2026-12-08T08:10:00Z');
    expect(await alertes('baisse_n1')).toHaveLength(0);
  });
});

describe('envoi : prise en charge unique', () => {
  it('rend une fois les lignes à envoyer (brief et alertes hors brief), jamais deux fois', async () => {
    await transactions([tx('2026-12-07', '100.00', 'Commercial A')]);
    await executer('2026-12-09T08:10:00Z'); // brief du mercredi
    await executer('2026-12-09T19:10:00Z'); // alerte du soir
    const { rows: une } = await base.query<{ id: number; regle: string }>(`select id, regle from alertes_a_envoyer('2026-12-09T19:10:00Z'::timestamptz)`);
    expect(une.map((l) => l.regle).sort()).toEqual(['brief_matin', 'equipe_mercredi']);
    const { rows: deux } = await base.query(`select id from alertes_a_envoyer('2026-12-09T19:10:00Z'::timestamptz)`);
    expect(deux).toHaveLength(0);

    await base.query(`select marquer_envoi($1, 'envoye', null, '2026-12-09T19:10:05Z'::timestamptz)`, [une[0]!.id]);
    await base.query(`select marquer_envoi($1, 'echec', 'slack : erreur « ratelimited »', '2026-12-09T19:10:05Z'::timestamptz)`, [une[1]!.id]);
    // Un échec est repris à l'exécution suivante ; un envoi réussi, jamais.
    const { rows: reprise } = await base.query<{ id: number }>(`select id from alertes_a_envoyer('2026-12-09T20:10:00Z'::timestamptz)`);
    expect(reprise.map((l) => l.id)).toEqual([une[1]!.id]);
  });

  it('refuse un statut de fin inconnu', async () => {
    await expect(base.query(`select marquer_envoi(1, 'perdu', null, now())`)).rejects.toThrow(/statut/);
  });
});

describe('droits', () => {
  it('aucun droit pour l’API publique sur le journal', async () => {
    for (const role of ['anon', 'authenticated']) {
      await base.exec(`set role ${role}`);
      try {
        await expect(base.query('select * from alertes')).rejects.toThrow(/permission denied/);
        await expect(base.query('select * from alertes_executions')).rejects.toThrow(/permission denied/);
      } finally {
        await base.exec('reset role');
      }
    }
  });
});

void C;
