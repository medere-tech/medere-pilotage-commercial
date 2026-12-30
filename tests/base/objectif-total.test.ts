import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { semerActiviteDense } from '../aide/activite-dense';
import { appliquerMigration, creerBaseMigree, sousRole } from '../aide/base-test';
import { transaction } from '../aide/donnees-kpi';

/*
 * Lot 9.9 : objectif mensuel total. Données inventées.
 * 1. Le brief, les alertes et tout ce qui est calculé sur l'équipe ne changent pas : base comparée avant et après.
 * 2. Le total suit exactement les règles de l'équipe : avec des ventes d'équipe seules et le même objectif,
 *    les deux calculs donnent les mêmes chiffres, colonne par colonne.
 */
const MIGRATION = '20261231150000_objectif_total.sql';
const AJOUTEES = [
  'avancement_total', 'courbe_mois_avec_total', 'enregistrer_objectif_total', 'historique_hebdo_total', 'journaliser_objectif_total', 'liste_objectifs_totaux',
  'objectif_total_periode', 'supprimer_objectif_total',
];
/** Lues par l'écran, donc ouvertes au serveur ; les autres ne servent qu'à l'intérieur de la base. */
const OUVERTES = ['avancement_total', 'courbe_mois_avec_total', 'historique_hebdo_total', 'liste_objectifs_totaux', 'objectif_total_periode'];
/** Les deux seules fonctions existantes modifiées : écran Réglages et son historique. */
const MODIFIEES = ['enregistrer_reglages_ecran(p_auteur text, p_modifications jsonb)', 'journal_reglages(p_limite integer)'];
const AUJ = '2026-12-22';
const AUTEUR = 'auteur-factice';
const A = 'recCOMMERCIALA01';
type Ligne = Record<string, unknown>;

let base: PGlite;
let photo: { fonctions: Record<string, string>; reste: string[]; journal: Ligne[]; calculs: unknown };
const lire = async (sql: string) => (await base.query<{ l: Ligne }>(`select to_jsonb(x) l from ${sql} x`)).rows.map((r) => r.l);
const textes = async (sql: string) => (await base.query<{ l: string }>(sql)).rows.map((r) => r.l);

async function fonctions(): Promise<Record<string, string>> {
  const { rows } = await base.query<{ nom: string; def: string }>(
    `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as nom, pg_get_functiondef(p.oid) || coalesce(array_to_string(p.proacl, ','), '') as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`,
  );
  return Object.fromEntries(rows.map((r) => [r.nom, r.def]));
}
const reste = () =>
  textes(`select l from (
    select table_name || '.' || column_name || ' ' || data_type l from information_schema.columns where table_schema = 'public'
    union all select indexdef from pg_indexes where schemaname = 'public'
    union all select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
    union all select pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
    union all select jobname || ' ' || schedule || ' ' || command from cron.job
    union all select cle || ' ' || valeur from reglages) x order by 1`);
/** Ce que les écrans montrent déjà, l'équipe comprise. */
const calculs = async () =>
  Promise.all([
    ...['semaine', 'mois'].flatMap((p) => ['2026-12-22', '2026-12-28', '2026-11-15'].flatMap((j) => [`avancement_equipe('${p}', '${j}', '${AUJ}')`, `avancement_par_personne('${p}', '${j}', '${AUJ}')`])),
    `courbe_mois('${AUJ}', '${AUJ}')`, `historique_hebdo('${AUJ}')`, `historique_statistiques('${AUJ}')`, `liste_objectifs('${AUJ}')`,
  ].map((f) => lire(f)));

const enregistrer = (modifications: unknown, auteur = AUTEUR) =>
  sousRole(base, 'service_role', () => base.query('select enregistrer_reglages_ecran($1, $2::jsonb)', [auteur, JSON.stringify(modifications)]));
const saisir = (mois: string, montant: number | null) => enregistrer({ objectifs_totaux: [{ mois, montant }] });
/** Tout ce qui est écrit pendant `faire` est annulé ensuite. */
async function essai(faire: () => Promise<void>): Promise<void> {
  await base.exec('begin');
  try {
    await faire();
  } finally {
    await base.exec('rollback');
  }
}

beforeAll(async () => {
  base = await creerBaseMigree({ avant: MIGRATION });
  await semerActiviteDense(base);
  await base.exec(`update reglages set valeur = 20250101 where cle = 'debut_couverture_n1'`);
  for (const [date_ca, montant, deal_closer] of [
    ['2026-12-21', '110.10', 'Direct DPC'], ['2026-12-14', '70.05', 'Direct DPC'], ['2026-12-15', '33.33', 'Personne Inconnue'], ['2026-12-22', '55.00', ''],
    ['2026-12-19', '20.00', 'Direct DPC'], ['2026-12-21', '-10.01', 'Commercial A'], ['2026-12-01', '500.00', 'Direct DPC'], ['2026-11-03', '320.00', null],
    ['2026-12-05', '71.17', 'Commercial A'], ['2026-12-24', '15.00', 'Direct DPC'],
    ['2025-12-15', '210.00', 'Direct DPC'], ['2025-12-01', '90.00', 'Commercial A'], ['2025-12-22', '45.00', 'Freelance F'], ['2025-01-02', '1.00', 'Commercial A'],
  ] as const) await transaction(base, { date_ca, montant, deal_closer, type: montant.startsWith('-') ? 'desinscription' : 'inscription' });
  await base.exec(`update airtable_transactions set cree_le = '2025-01-01T09:00:00Z'`);
  await enregistrer({ reglages: { seuil_devis_jours: 9 }, objectifs: [{ commercial: A, mois: '2026-12-01', montant: 8000 }] });
  photo = { fonctions: await fonctions(), reste: await reste(), journal: await lire('journal_reglages(500)'), calculs: await calculs() };
  await appliquerMigration(base, MIGRATION);
}, 240_000);
afterAll(async () => {
  await base.close();
});

describe('le brief, les alertes et l’équipe ne changent pas', () => {
  it('toutes les fonctions d’avant : identiques, corps et droits, sauf l’écriture des Réglages et son historique', async () => {
    const apres = await fonctions();
    const nouvelles = Object.keys(apres).filter((n) => !(n in photo.fonctions));
    expect(nouvelles.map((n) => n.slice(0, n.indexOf('('))).sort()).toEqual(AJOUTEES);
    expect(Object.keys(photo.fonctions).filter((n) => /^(evaluer_alertes|alertes_activite|controler_brief|ca_jour|synthese_semaine|comparaison_ca|avancement_equipe|projection_equipe|a_traiter|statut_objectif)\(/.test(n))).toHaveLength(10);
    expect(Object.keys(photo.fonctions).filter((n) => apres[n] !== photo.fonctions[n]).sort()).toEqual(MODIFIEES);
  });

  it('aucune fonction du brief ni des alertes ne lit l’objectif total', async () => {
    const lit = Object.entries(await fonctions()).filter(([, def]) => /objectifs_totaux|objectif_total/.test(def)).map(([n]) => n.slice(0, n.indexOf('(')));
    expect(lit.sort()).toEqual([...AJOUTEES, 'enregistrer_reglages_ecran', 'journal_reglages'].sort());
  });

  it('tables, index, contraintes, déclencheurs, tâches et réglages : seuls la nouvelle table et le journal des réglages bougent', async () => {
    const apres = await reste();
    const retires = photo.reste.filter((l) => !apres.includes(l));
    const ajoutes = apres.filter((l) => !photo.reste.includes(l));
    expect(retires.map((l) => l.split(' ').slice(0, 2).join(' '))).toEqual(['reglages_journal reglages_journal_objet_check']);
    expect(ajoutes.filter((l) => !l.includes('objectifs_totaux')).map((l) => l.split(' ').slice(0, 2).join(' '))).toEqual(['reglages_journal reglages_journal_objet_check']);
    expect(ajoutes.length).toBeGreaterThan(5);
  });

  it('historique des modifications déjà écrit et chiffres de l’équipe : identiques', async () => {
    expect(photo.journal.length).toBeGreaterThanOrEqual(2);
    expect(await lire('journal_reglages(500)')).toEqual(photo.journal);
    expect(await calculs()).toEqual(photo.calculs);
  });

  it('évaluation des alertes et du brief : même résultat avec et sans objectif total', async () => {
    const evaluer = async () => {
      let lignes: Ligne[] = [];
      await essai(async () => {
        await base.query(`insert into collect_runs (source, started_at, finished_at, status, row_count, mode) select s, '2026-12-22T07:55:00Z', '2026-12-22T07:56:00Z', 'succes', 1, 'incrementale' from unnest(array['airtable', 'aircall', 'flunter']) s`);
        await base.query(`select * from evaluer_alertes(ouvrir_alertes('2026-12-22T08:10:00Z', true), '2026-12-22T08:10:00Z')`);
        lignes = await lire(`(select regle, cle, declenchee, valeurs #- '{alertes}' as valeurs from alertes order by regle, cle)`);
      });
      return lignes;
    };
    const sans = await evaluer();
    expect(sans.map((l) => l.regle)).toContain('brief_matin');
    await saisir('2026-12-01', 1);
    expect(await evaluer()).toEqual(sans);
    await saisir('2026-12-01', null);
  });

  it('droits : rien pour l’API publique ; le serveur lit la table et n’écrit que par l’écran Réglages', async () => {
    const { rows } = await base.query<{ proname: string }>(
      `select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as connecte, has_function_privilege('service_role', p.oid, 'execute') as serveur
         from pg_proc p where p.proname = any($1) order by 1`, [AJOUTEES]);
    expect(rows).toEqual(AJOUTEES.map((proname) => ({ proname, anon: false, connecte: false, serveur: OUVERTES.includes(proname) })));
    for (const role of ['anon', 'authenticated']) await expect(sousRole(base, role, () => base.query('select * from objectifs_totaux'))).rejects.toThrow(/permission denied/);
    await expect(sousRole(base, 'service_role', () => base.query(`insert into objectifs_totaux (mois, montant) values ('2027-01-01', 5)`))).rejects.toThrow(/permission denied/);
    expect(await textes(`select relrowsecurity::text l from pg_class where relname = 'objectifs_totaux'`)).toEqual(['true']);
  });
});

describe('saisie', () => {
  it('ajout, modification, même valeur, suppression : une ligne d’historique par modification réelle', async () => {
    const depart = (await lire('journal_reglages(500)')).length;
    await saisir('2027-01-01', 40000);
    await saisir('2027-01-01', 42000.5);
    await saisir('2027-01-01', 42000.5);
    expect(await lire(`liste_objectifs_totaux('2026-12-01')`)).toMatchObject([{ mois: '2027-01-01', montant: 42000.5 }]);
    expect(await lire(`liste_objectifs_totaux('2027-02-01')`)).toEqual([]);
    await saisir('2027-01-01', null);
    const lignes = (await lire('journal_reglages(500)')).slice(0, -depart);
    expect(lignes.map((l) => [l.objet, l.action, l.libelle, l.objectif_avant, l.objectif_apres, l.auteur])).toEqual([
      ['objectif_total', 'suppression', 'Objectif mensuel total', { mois: '2027-01-01', montant: 42000.5 }, null, AUTEUR],
      ['objectif_total', 'modification', 'Objectif mensuel total', { mois: '2027-01-01', montant: 40000 }, { mois: '2027-01-01', montant: 42000.5 }, AUTEUR],
      ['objectif_total', 'ajout', 'Objectif mensuel total', null, { mois: '2027-01-01', montant: 40000 }, AUTEUR],
    ]);
  });

  it('tout ou rien : un montant refusé par la base annule aussi le reste', async () => {
    const depart = (await lire('journal_reglages(500)')).length;
    await expect(enregistrer({ reglages: { seuil_devis_jours: 11 }, objectifs: [{ commercial: A, mois: '2027-02-01', montant: 5 }], objectifs_totaux: [{ mois: '2027-02-01', montant: 0 }] })).rejects.toThrow(/montant/);
    await expect(saisir('2027-02-15', 5)).rejects.toThrow(/mois/);
    await expect(enregistrer({ objectifs_totaux: [{ mois: '2027-02-01' }] })).rejects.toThrow(/montant attendu/);
    await expect(saisir('2027-02-01', null)).rejects.toThrow(/introuvable/);
    expect(await lire('journal_reglages(500)')).toHaveLength(depart);
    expect(await textes(`select valeur::text l from reglages where cle = 'seuil_devis_jours'`)).toEqual(['9.00']);
  });
});

describe('avancement_total : les règles de l’équipe, appliquées au total', () => {
  const JOURS = ['2026-12-22', '2026-12-14', '2026-12-28', '2026-11-30', '2026-11-09', '2027-01-05', '2026-05-13'];
  const AUJOURDHUIS = ['2026-12-22', '2026-12-21', '2026-12-20', '2026-12-31', '2026-12-01', '2027-01-04'];

  it.each(['semaine', 'mois'])('%s : ventes de l’équipe seules et même objectif, mêmes chiffres que l’équipe', async (p) => {
    await essai(async () => {
      await base.exec(`delete from airtable_transactions t where t.record_id not in (select a.record_id from ca_attribue('2024-01-01', '2028-01-01', '${AUJ}') a where a.bloc = 'equipe')`);
      const equipe = (await lire(`liste_objectifs('${AUJ}')`)).length;
      const mois = await textes(`select to_char(g, 'YYYY-MM-DD') l from generate_series(timestamp '2026-04-01', timestamp '2027-02-01', interval '1 month') g`);
      await base.exec('delete from objectifs_mensuels');
      // Semaine : objectif d'équipe 700, objectif mensuel total 4 fois plus grand. Mois : la même somme.
      await base.exec(`update reglages set valeur = 700 where cle = 'objectif_equipe_hebdo'`);
      for (const [i, m] of mois.entries()) {
        const chacun = [200, 900, 3000][i % 3]!;
        await base.query(`insert into objectifs_totaux (mois, montant) values ($1, $2)`, [m, p === 'semaine' ? 2800 : chacun * equipe]);
        await base.query(`insert into objectifs_mensuels (commercial_record_id, mois, montant) select o.commercial_record_id, $1, $2 from liste_objectifs($1) o`, [m, chacun]);
      }
      const statuts = new Set<unknown>();
      let projections = 0;
      for (const j of JOURS) {
        for (const auj of AUJOURDHUIS) {
          const [e] = await lire(`avancement_equipe('${p}', '${j}', '${auj}')`);
          const [t] = await lire(`avancement_total('${p}', '${j}', '${auj}')`);
          const [{ statut } = { statut: undefined }] = (await lire(`avancement_par_personne('${p}', '${j}', '${auj}')`)).filter((l) => l.bloc === 'equipe' && l.ligne === 'total');
          const { ca_equipe, ...regles } = e!;
          expect(t, `${j} vu du ${auj}`).toEqual({ ...regles, ca: ca_equipe, statut, mois_sans_objectif: null });
          statuts.add(statut);
          if (regles.projection !== null) projections++;
        }
      }
      // L'instrument compare des cas variés, pas du vide.
      expect(projections).toBeGreaterThan(20);
      expect(statuts.size).toBeGreaterThanOrEqual(4);
    });
  }, 120_000);

  it('le CA est la somme de toutes les ventes de la période, au centime', async () => {
    for (const [p, du, au] of [['semaine', '2026-12-21', '2026-12-27'], ['mois', '2026-12-01', '2026-12-31']] as const) {
      const [t] = await lire(`avancement_total('${p}', '${AUJ}', '${AUJ}')`);
      const [somme] = await textes(`select sum(montant_final)::text l from airtable_transactions where date_ca between '${du}' and '${au}'`);
      expect(Number(t!.ca)).toBe(Number(somme));
      const [e] = await lire(`avancement_equipe('${p}', '${AUJ}', '${AUJ}')`);
      expect(t!.ca).not.toBe(e!.ca_equipe);
    }
  });

  it('sans objectif saisi : le CA et la projection, rien d’autre, et le mois à saisir', async () => {
    const [t] = await lire(`avancement_total('mois', '${AUJ}', '${AUJ}')`);
    expect(t).toMatchObject({ objectif: null, atteint_pct: null, reste_a_faire: null, depassement: null, repere_montant: null, avance: null, manque_par_jour: null, statut: null, mois_sans_objectif: '2026-12-01' });
    expect(t!.projection).not.toBeNull();
    expect(t!.repere_pct).not.toBeNull();
  });

  it('période inconnue : refusée', async () => {
    await expect(lire(`avancement_total('jour')`)).rejects.toThrow(/période inconnue/);
  });
});

describe('objectif total d’une semaine : le quart de l’objectif du mois', () => {
  const objectif = async (p: string, du: string, au: string) => (await lire(`objectif_total_periode('${p}', '${du}', '${au}')`))[0];

  it('semaine dans un seul mois ; à cheval, au prorata des jours ouvrés ; mois sans jour ouvré ignoré ; mois utile manquant', async () => {
    await essai(async () => {
      await base.exec(`insert into objectifs_totaux (mois, montant) values ('2026-12-01', 40000), ('2026-10-01', 30000.01)`);
      expect(await objectif('semaine', '2026-12-14', '2026-12-20')).toEqual({ objectif: 10000, mois_sans_objectif: null });
      // Du 28/12 au 03/01 : quatre jours ouvrés en décembre, aucun en janvier (1er janvier férié).
      expect(await objectif('semaine', '2026-12-28', '2027-01-03')).toEqual({ objectif: 10000, mois_sans_objectif: null });
      // Du 30/11 au 06/12 : un jour en novembre, quatre en décembre.
      expect(await objectif('semaine', '2026-11-30', '2026-12-06')).toEqual({ objectif: null, mois_sans_objectif: '2026-11-01' });
      await base.exec(`insert into objectifs_totaux (mois, montant) values ('2026-11-01', 20000)`);
      expect(await objectif('semaine', '2026-11-30', '2026-12-06')).toEqual({ objectif: 9000, mois_sans_objectif: null }); // 5000 / 5 + 10000 × 4 / 5
      expect(await objectif('semaine', '2026-10-05', '2026-10-11')).toEqual({ objectif: 7500, mois_sans_objectif: null }); // un seul arrondi, au centime
      expect(await objectif('mois', '2026-10-01', '2026-10-31')).toEqual({ objectif: 30000.01, mois_sans_objectif: null });
    });
  });
});

describe('courbe_mois_avec_total', () => {
  it('lignes de courbe_mois inchangées ; en plus, le total, son rythme et son an dernier', async () => {
    await essai(async () => {
      await base.exec(`insert into objectifs_totaux (mois, montant) values ('2026-12-01', 40000)`);
      const avant = await lire(`courbe_mois('${AUJ}', '${AUJ}')`);
      const apres = await lire(`courbe_mois_avec_total('${AUJ}', '${AUJ}')`);
      expect(apres.map(({ ca_total, rythme_total, ca_n1_total, ...l }) => (void [ca_total, rythme_total, ca_n1_total], l))).toEqual(avant);
      expect(avant).toHaveLength(31);
      const jour = (j: string) => textes(`select coalesce(sum(montant_final), 0)::text l from airtable_transactions where date_ca = '${j}'`).then(([v]) => Number(v));
      for (const l of apres) {
        const futurVide = String(l.jour) > AUJ && (await textes(`select 1::text l from airtable_transactions where date_ca = '${String(l.jour)}'`)).length === 0;
        if (futurVide) expect(l.ca_total, String(l.jour)).toBeNull();
        else expect(Number(l.ca_total), String(l.jour)).toBe(await jour(String(l.jour)));
        if (l.jour_n1 === null) expect(l.ca_n1_total).toBeNull();
        else expect(Number(l.ca_n1_total)).toBe(await jour(String(l.jour_n1)));
      }
      expect(apres.some((l) => l.jour_n1 !== null)).toBe(true);
      const rythme = (j: string) => apres.find((l) => l.jour === j)!.rythme_total;
      expect(rythme('2026-12-15')).toBe(2000); // 40000 / 4 / 5 jours ouvrés
      expect(rythme('2026-12-29')).toBe(2500); // 40000 / 4 / 4 jours ouvrés
      expect(rythme('2026-12-19')).toBeNull(); // samedi
      expect(rythme('2026-12-02')).toBeNull(); // semaine à cheval sur novembre, pas saisi
    });
  });
});

describe('historique_hebdo_total', () => {
  it('les semaines de l’équipe, avec le CA de toutes les ventes, l’an dernier et l’objectif de chaque semaine', async () => {
    await essai(async () => {
      await base.exec(`insert into objectifs_totaux (mois, montant) values ('2026-12-01', 40000), ('2026-10-01', 20000)`);
      const equipe = (await lire(`historique_hebdo('${AUJ}')`)).filter((l) => l.bloc === 'equipe' && l.ligne === 'total');
      const total = await lire(`historique_hebdo_total('${AUJ}')`);
      const cles = ['lundi', 'en_cours', 'disponible', 'n1_disponible'];
      const garder = (l: Ligne) => Object.fromEntries(cles.map((c) => [c, l[c]]));
      expect(total.map(garder)).toEqual(equipe.map(garder));
      expect(total).toHaveLength(52);
      const semaine = (lundi: unknown) => textes(`select coalesce(sum(montant_final), 0)::text l from airtable_transactions where date_ca between '${String(lundi)}' and date '${String(lundi)}' + 6`).then(([v]) => Number(v));
      for (const [i, l] of total.entries()) {
        if (l.disponible) expect(Number(l.ca), String(l.lundi)).toBe(await semaine(l.lundi));
        else expect(l.ca).toBeNull();
        if (l.n1_disponible) expect(Number(l.ca_n1)).toBe(await semaine(equipe[i]!.lundi_n1));
        else expect(l.ca_n1).toBeNull();
      }
      const objectif = (lundi: string) => total.find((l) => l.lundi === lundi)!.objectif;
      expect([objectif('2026-12-14'), objectif('2026-10-12'), objectif('2026-11-09'), objectif('2026-11-30')]).toEqual([10000, 5000, null, null]);
      // Les chiffres clés du lot 9.8 sont ceux de cette série.
      const [cle] = await lire(`historique_total('${AUJ}')`);
      const derniere = total.find((l) => l.lundi === cle!.derniere_lundi)!;
      expect([derniere.ca, derniere.ca_n1]).toEqual([cle!.derniere_ca, cle!.derniere_ca_n1]);
    });
  });
});
