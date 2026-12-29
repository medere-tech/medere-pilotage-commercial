import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { semerActiviteDense } from '../aide/activite-dense';
import { appliquerMigration, creerBaseMigree } from '../aide/base-test';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { transaction } from '../aide/donnees-kpi';

/*
 * Lot 9.7a : la fiche d'un commercial ne lit que ce qu'elle affiche. Données inventées.
 * 1. Chaque chiffre de la fiche est égal à celui de l'ancien calcul, fait pour toute l'équipe.
 * 2. Aucune fonction lue par le brief ou les alertes ne change : la base est comparée avant et après.
 * 3. Le travail ne se répète plus : compté par la base elle-même, jamais chronométré.
 */
const MIGRATION = '20261230100000_fiche_lecture_ciblee.sql';
const MAINTENANT = '2026-12-22T15:00:00Z';
const JOUR = '2026-12-22';
const PERSONNES = ['recCOMMERCIALA01', 'recCOMMERCIALB01', 'recCOMMERCIALC01', 'recCOMMERCIALF01'];
const PERIODES = [
  ['90_jours', '2026-12-22', null],
  ['mois', '2026-12-22', null],
  ['mois', '2026-11-15', null],
  ['semaine', '2026-12-22', null],
  ['semaine', '2026-12-16', null],
  ['personnalisee', '2026-12-22', '2026-12-22'], // un seul jour
  ['personnalisee', '2026-10-31', '2026-01-05'], // appels incomplets
  ['personnalisee', '2026-08-15', '2026-08-01'], // aucune vente
  ['personnalisee', '2026-03-31', '2025-12-15'], // type de client inconnu avant 2026
] as const;
type Ligne = Record<string, unknown>;

// Les seules fonctions touchées : aucune n'est lue par le brief ni par les alertes.
const TOUCHEES = ['client_de_transaction', 'clients_a_reinscrire_page', 'clients_non_appeles', 'conversion_appels', 'fiche_commercial', 'fiche_etapes', 'historique_hebdo', 'taux_desinscription'];
const AJOUTEES = ['appels_fiche', 'ca_attribue_rapide', 'clients_reference_de', 'fiche_detail', 'jours_sans_vente_de', 'mois_commercial'];

let base: PGlite;
const lire = async (sql: string) => (await base.query<{ l: Ligne }>(sql)).rows.map((r) => r.l);
const args = ([p, jour, du]: (typeof PERIODES)[number]) => `'${p}', '${jour}', '${MAINTENANT}', ${du === null ? 'null' : `'${du}'`}`;
const argsJour = ([p, jour, du]: (typeof PERIODES)[number]) => `'${p}', '${jour}', '${JOUR}', ${du === null ? 'null' : `'${du}'`}`;

/** Fonctions de la base : corps et droits. */
async function fonctions(): Promise<Record<string, string>> {
  const { rows } = await base.query<{ nom: string; def: string }>(
    `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as nom, pg_get_functiondef(p.oid) || coalesce(array_to_string(p.proacl, ','), '') as def
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'`,
  );
  return Object.fromEntries(rows.map((r) => [r.nom, r.def]));
}
/** Tout le reste : tables, index, tâches planifiées, réglages. */
const reste = () =>
  lire(`select to_jsonb(x) l from (
    select table_name || '.' || column_name || ' ' || data_type t from information_schema.columns where table_schema = 'public'
    union all select indexdef from pg_indexes where schemaname = 'public'
    union all select conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
    union all select pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
    union all select jobname || ' ' || schedule || ' ' || command from cron.job
    union all select cle || ' ' || valeur from reglages) x order by 1`);

type Ancien = { decroche: Ligne[]; types: Ligne[]; taux: Ligne[]; fiches: Ligne[]; mois: Ligne[]; clients: Ligne[] };
/** Les lectures de la fiche avant ce lot, pour toute l'équipe. */
async function ancien(p: (typeof PERIODES)[number]): Promise<Ancien> {
  const fiches = [];
  for (const q of PERSONNES) fiches.push(...(await lire(`select jsonb_build_object('qui', '${q}', 'etapes', x.etapes, 'constat', x.constat, 'sujets', x.sujets) l from fiche_commercial('${q}', ${args(p)}) x`)));
  return {
    decroche: await lire(`select to_jsonb(x) l from ou_ca_decroche(${args(p)}) x order by x.rang, x.ordre`),
    types: await lire(`select to_jsonb(x) l from parts_type_client(${argsJour(p)}) x order by x.ordre, x.nom, x.client_rattache desc, x.type_client`),
    taux: await lire(`select to_jsonb(x) l from taux_desinscription(${argsJour(p)}) x order by x.ordre, x.nom`),
    fiches,
    mois: await lire(`select to_jsonb(x) l from avancement_par_personne('mois', '${JOUR}', '${JOUR}') x`),
    clients: await lire(`select to_jsonb(x) l from clients_a_reinscrire('${JOUR}') x`),
  };
}

/** Ce que la fiche garde du mois : tout ce qu'elle affiche ou utilise dans ses phrases. */
const CHAMPS_MOIS = ['ca', 'objectif', 'atteint_pct', 'reste_a_faire', 'manque_par_jour', 'repere_pct', 'statut', 'conge_jusquau'];
const avant: Ancien[] = [];
const HEBDO = `select to_jsonb(x) l from historique_hebdo('${JOUR}') x order by x.lundi, x.ordre, x.nom`;
const STATS = `select to_jsonb(x) l from historique_statistiques('${JOUR}') x`;
const NON_APPELES = `select to_jsonb(x) l from clients_non_appeles('${MAINTENANT}') x order by x.ordre, x.nom`;
const avantDirect: Record<string, Ligne[]> = {};
/** Fonctions réécrites que d'autres écrans lisent aussi. */
const PARTAGEES = [
  ...PERIODES.flatMap((p) => ['conversion_appels', 'taux_desinscription', 'parts_type_client'].map((f) => `select to_jsonb(x) l from ${f}(${argsJour(p)}) x order by to_jsonb(x)::text`)).filter((_, i) => i < 12),
  `select to_jsonb(x) l from client_de_transaction('2025-01-01', '${JOUR}', '${JOUR}') x order by to_jsonb(x)::text`,
  ...[null, ...PERSONNES].map((q) => `select to_jsonb(x) l from clients_a_reinscrire_page('${MAINTENANT}', ${q === null ? 'null' : `'${q}'`}, 10, 0) x`),
];
const partageesAvant: Ligne[][] = [];
let photo: { fonctions: Record<string, string>; reste: Ligne[] };

beforeAll(async () => {
  base = await creerBaseMigree({ avant: MIGRATION });
  await semerActiviteDense(base);
  await base.exec(`insert into absences (commercial_record_id, du, au) values ('recCOMMERCIALB01', '2026-11-16', '2026-11-20'), ('recCOMMERCIALF01', '2026-12-21', '2026-12-23');
                   insert into journees_speciales (jour, libelle) values ('2026-12-10', 'Séminaire')`);
  // Ventes sans client connu, désinscription, vente un an plus tôt, vente seule dans sa période.
  await transaction(base, { date_ca: '2026-12-03', montant: '410.00', deal_closer: 'Commercial A' });
  await transaction(base, { date_ca: '2026-12-15', montant: '250.00', deal_closer: 'Commercial C' });
  await transaction(base, { date_ca: '2026-11-05', montant: '-60.00', deal_closer: 'Commercial B', type: 'desinscription' });
  await transaction(base, { date_ca: '2025-12-16', montant: '75.00', deal_closer: 'Commercial A' });
  for (const p of PERIODES) avant.push(await ancien(p));
  for (const sql of [HEBDO, STATS, NON_APPELES]) avantDirect[sql] = await lire(sql);
  for (const sql of PARTAGEES) partageesAvant.push(await lire(sql));
  photo = { fonctions: await fonctions(), reste: await reste() };
  await appliquerMigration(base, MIGRATION);
}, 240_000);
afterAll(async () => {
  await base.close();
});

describe('le brief et les alertes ne changent pas', () => {
  const nomSeul = (f: string) => f.slice(0, f.indexOf('('));

  it('toutes les autres fonctions sont identiques, corps et droits', async () => {
    const sans = (f: Record<string, string>) => Object.fromEntries(Object.entries(f).filter(([n]) => ![...TOUCHEES, ...AJOUTEES].includes(nomSeul(n))));
    const apres = await fonctions();
    expect(sans(apres)).toEqual(sans(photo.fonctions));
    expect(Object.keys(sans(apres)).length).toBeGreaterThan(100);
    expect(Object.keys(apres).length).toBe(Object.keys(photo.fonctions).length + AJOUTEES.length);
    for (const f of TOUCHEES) expect(Object.keys(apres).filter((n) => nomSeul(n) === f), f).toHaveLength(1);
  });

  it('rien de ce que lisent le moteur des alertes et le brief n’est touché, même indirectement', () => {
    const corps = new Map(Object.entries(photo.fonctions).map(([n, d]) => [nomSeul(n), d]));
    const lues = new Set<string>();
    // Entrées du moteur, du brief, de son contrôle et du journal (src/lib/alertes).
    const aVoir = [...corps.keys()].filter((n) => /alerte|brief|envoi|devis_archives|devis_en_attente|clients_a_reinscrire(_liste)?$|anomalies_devis|signature_devis|^jours_ouvres$/.test(n));
    expect(aVoir).toEqual(expect.arrayContaining(['evaluer_alertes', 'alertes_activite', 'reglages_alertes', 'controler_brief', 'marquer_envoi']));
    while (aVoir.length > 0) {
      const f = aVoir.pop()!;
      if (lues.has(f)) continue;
      lues.add(f);
      for (const autre of corps.keys()) if (new RegExp(`\\b${autre}\\s*\\(`).test(corps.get(f)!)) aVoir.push(autre);
    }
    // L'instrument suit bien les appels en cascade.
    expect([...lues]).toEqual(expect.arrayContaining(['jours_sans_vente', 'appels_sortants', 'ventes_attribuees', 'ca_attribue']));
    expect(TOUCHEES.filter((f) => lues.has(f))).toEqual([]);
  });

  it('tables, index, contraintes, déclencheurs, tâches planifiées et réglages : identiques', async () => {
    expect(photo.reste.length).toBeGreaterThan(100);
    expect(await reste()).toEqual(photo.reste);
  });
});

describe('mêmes résultats que l’ancien calcul', () => {
  const cas = PERIODES.flatMap((p, i) => PERSONNES.map((q) => [`${q.slice(-3)} ${p.join(' ')}`, p, i, q] as const));

  it.each(cas)('fiche_detail %s', async (_nom, p, i, q) => {
    const [d, ...autres] = await lire(`select to_jsonb(x) l from fiche_detail('${q}', ${args(p)}) x`);
    expect(autres).toEqual([]);
    const a = avant[i]!;
    const m = (indicateur: string) => a.decroche.find((l) => l.commercial_record_id === q && l.indicateur === indicateur)!;
    const siens = a.types.filter((l) => l.commercial_record_id === q);
    const inconnus = siens.filter((l) => l.client_rattache === false);
    expect(inconnus.length).toBeLessThanOrEqual(1);
    const appeles = m('clients_non_appeles').motif !== 'indisponible';
    expect(d).toEqual({
      clients_non_appeles_connus: appeles,
      clients_non_appeles: appeles ? (m('clients_non_appeles').nb ?? 0) : null,
      devis_en_attente: m('devis_en_attente').nb,
      devis_montant: m('devis_en_attente').montant,
      delai_signature_jours: m('delai_signature').valeur,
      desinscriptions_montant_pct: m('desinscriptions_montant').valeur,
      desinscriptions_nombre_pct: m('desinscriptions_nombre').valeur,
      desinscriptions_jours_recents: a.taux[0]!.jours_recents,
      desinscriptions_delai_jours: a.taux[0]!.delai_jours,
      types_connus: a.types[0]?.disponible !== false,
      ventes: siens.reduce((s, l) => s + Number(l.nb_transactions), 0),
      ventes_sans_client: inconnus.length === 0 ? 0 : inconnus[0]!.nb_transactions,
      ca_sans_client: inconnus[0]?.ca ?? null,
      part_sans_client_pct: inconnus[0]?.part_pct ?? null,
    });
  });

  it.each(cas)('fiche_commercial %s', async (_nom, p, i, q) => {
    const a = avant[i]!;
    const { rows: [f] } = await base.query<{ etapes: Ligne[]; constat: Ligne; sujets: Ligne[]; suivi: Ligne }>(`select * from fiche_commercial('${q}', ${args(p)})`);
    expect({ qui: q, etapes: f!.etapes, constat: f!.constat, sujets: f!.sujets }).toEqual(a.fiches.find((x) => x.qui === q));
    // Ce que la fiche calculait déjà, et que la page relisait à part.
    const clients = a.clients.find((l) => l.commercial_record_id === q)!;
    expect(f!.suivi).toEqual({
      mois: Object.fromEntries(CHAMPS_MOIS.map((c) => [c, a.mois.find((l) => l.commercial_record_id === q)![c]])),
      jours_sans_vente: a.decroche.find((l) => l.commercial_record_id === q && l.indicateur === 'jours_sans_vente')!.nb,
      clients: { disponible: true, annee_reference: clients.annee_reference, montant_reference: clients.montant_reference },
    });
    // Contacts joints et convertis : mêmes nombres dans l'étape que dans l'ancien détail (absents en CA seulement).
    const ancienne = a.decroche.find((l) => l.commercial_record_id === q && l.indicateur === 'conversion')!;
    const etape = f!.etapes.find((e) => e.etape === 'conversion')!;
    if (ancienne.motif === 'sans_objet') return;
    expect(etape.motif === 'indisponible').toBe(ancienne.motif === 'indisponible');
    if (etape.motif !== 'indisponible') expect([etape.base, etape.nb ?? 0]).toEqual([ancienne.base ?? 0, ancienne.nb ?? 0]);
  });

  it('les données couvrent les cas qui comptent', () => {
    const d = avant.flatMap((a) => a.decroche);
    const valeurs = (i: string, c: string) => new Set(d.filter((l) => l.indicateur === i && PERSONNES.includes(String(l.commercial_record_id))).map((l) => l[c]));
    for (const i of ['conversion', 'delai_signature', 'devis_en_attente', 'clients_non_appeles', 'jours_sans_vente']) expect(valeurs(i, 'nb').size, i).toBeGreaterThan(1);
    expect(Math.max(...[...valeurs('desinscriptions_montant', 'valeur')].map(Number))).toBeGreaterThan(0);
    expect(valeurs('desinscriptions_montant', 'valeur').has(null)).toBe(true);
    expect(valeurs('conversion', 'motif')).toEqual(new Set([null, 'indisponible', 'sans_donnee', 'sans_objet', 'trop_peu']));
    expect(new Set(avant.map((a) => a.types[0]?.disponible))).toEqual(new Set([true, false, undefined]));
    expect(avant[0]!.types.some((l) => l.commercial_record_id === PERSONNES[0] && l.client_rattache === false)).toBe(true);
  });

  it('CA par semaine : mêmes lignes pour tous, et seulement les siennes pour une personne', async () => {
    const tous = avantDirect[HEBDO]!;
    expect(new Set(tous.map((l) => l.disponible))).toEqual(new Set([true, false]));
    expect(await lire(HEBDO)).toEqual(tous);
    expect(await lire(STATS)).toEqual(avantDirect[STATS]);
    for (const q of PERSONNES) {
      const siennes = await lire(`select to_jsonb(x) l from historique_hebdo('${JOUR}', '${q}') x order by x.lundi`);
      expect(siennes).toHaveLength(52);
      expect(siennes).toEqual(tous.filter((l) => l.commercial_record_id === q));
    }
  });

  it('clients non appelés : mêmes lignes pour tous, et seulement la sienne pour une personne', async () => {
    const tous = avantDirect[NON_APPELES]!;
    expect(await lire(NON_APPELES)).toEqual(tous);
    for (const q of PERSONNES) expect(await lire(`select to_jsonb(x) l from clients_non_appeles('${MAINTENANT}', '${q}') x`)).toEqual(tous.filter((l) => l.commercial_record_id === q));
  });

  /** Chaque lecture ciblée face à la fonction du brief dont elle reprend le calcul, laissée telle quelle. */
  const memesLignes = async (nouvelle: string, origine: string) => {
    const [n, o] = [await lire(nouvelle), await lire(origine)];
    expect(n).toEqual(o);
    return n.length;
  };
  const ligne = (sql: string) => `select to_jsonb(x) l from (${sql}) x order by to_jsonb(x)::text`;

  it('ventes attribuées : mêmes lignes que ca_attribue et ventes_attribuees, noms mal saisis compris', async () => {
    await base.exec('begin');
    try {
      // Même personne écrite autrement, nom vide aujourd'hui et hier, nom inconnu, montant nul.
      await transaction(base, { date_ca: '2026-12-21', montant: '11.00', deal_closer: '  commercial   a ' });
      await transaction(base, { date_ca: JOUR, montant: '12.00', deal_closer: '' });
      await transaction(base, { date_ca: '2026-12-21', montant: '13.00', deal_closer: null });
      await transaction(base, { date_ca: '2026-12-21', montant: '14.00', deal_closer: 'Personne Inconnue' });
      await transaction(base, { date_ca: '2026-12-21', montant: '0.00', deal_closer: 'Commercial A' });
      for (const [du, au] of [['2024-01-01', JOUR], ['2026-12-21', '2026-12-22'], ['2026-11-01', '2026-11-30']]) {
        const n = await memesLignes(
          ligne(`select record_id, date_ca, montant_final, commercial_record_id, bloc from ca_attribue_rapide('${du}', '${au}', '${JOUR}')`),
          ligne(`select record_id, date_ca, montant_final, commercial_record_id, bloc from ca_attribue('${du}', '${au}', '${JOUR}')`),
        );
        expect(n).toBeGreaterThan(3);
        await memesLignes(ligne(`select record_id from ca_attribue_rapide('${du}', '${au}', '${JOUR}') where vente`), ligne(`select record_id from ventes_attribuees('${du}', '${au}', '${JOUR}') where vente`));
      }
      const blocs = await lire(`select to_jsonb(x) l from (select distinct bloc from ca_attribue_rapide('2026-12-21', '${JOUR}', '${JOUR}')) x`);
      expect(blocs.map((b) => b.bloc)).toEqual(expect.arrayContaining(['equipe', 'en_attente', 'non_attribue']));
    } finally {
      await base.exec('rollback');
    }
  });

  it('appels : mêmes lignes qu’appels_sortants sans doublon, la période d’avant pour la personne seulement', async () => {
    const colonnes = 'commercial_record_id, numero_hache, debut, duree_conversation';
    const instant = (j: string, plus = 0) => `(date '${j}' + ${plus})::timestamp at time zone 'Europe/Paris'`;
    const gens = `array[${PERSONNES.map((q) => `'${q}'`).join(', ')}]`;
    for (const q of PERSONNES) {
      const n = await memesLignes(
        ligne(`select ${colonnes} from appels_fiche('${q}', ${gens}, '2026-06-27', '2026-09-24', '${JOUR}')`),
        ligne(`select ${colonnes} from appels_sortants(${instant('2026-06-27')}, ${instant(JOUR, 1)})
                where doublon_de is null and commercial_record_id = any (${gens}) and (debut >= ${instant('2026-09-24')} or commercial_record_id = '${q}')`),
      );
      expect(n).toBeGreaterThan(50);
    }
  });

  it('clients de référence : mêmes lignes que clients_reference, pour chaque personne', async () => {
    let total = 0;
    for (const q of PERSONNES) total += await memesLignes(ligne(`select * from clients_reference_de('${q}', '${JOUR}')`), ligne(`select * from clients_reference('${JOUR}') where commercial_record_id = '${q}'`));
    expect(total).toBeGreaterThan(5);
  });

  it('clients de référence : une inscription annulée cette année ne vaut pas réinscription, et rien sans règle vérifiée', async () => {
    const siens = `select * from clients_reference_de('${PERSONNES[0]}', '${JOUR}')`;
    await base.exec('begin');
    try {
      const { rows: [c] } = await base.query<{ id: string }>(`select client_record_id id from (${siens}) x where not reinscrit order by 1 limit 1`);
      await base.exec(`insert into airtable_inscriptions select (jsonb_populate_record(i, jsonb_build_object('record_id', 'recANNULEE000001', 'date_inscription', '2026-06-01', 'desinscrite', true))).*
                         from airtable_inscriptions i where i.client_record_id = '${c!.id}' limit 1`);
      expect((await lire(`select to_jsonb(x) l from (${siens}) x where client_record_id = '${c!.id}'`))[0]!.reinscrit).toBe(false);
      await memesLignes(ligne(siens), ligne(`select * from clients_reference('${JOUR}') where commercial_record_id = '${PERSONNES[0]}'`));
      await reglerRegleReinscription(base, 'en_attente', 'motif factice');
      expect(await memesLignes(ligne(siens), ligne(`select * from clients_reference('${JOUR}') where commercial_record_id = '${PERSONNES[0]}'`))).toBe(0);
    } finally {
      await base.exec('rollback');
    }
  });

  it('jours sans vente : une vente un jour spécial ne remet pas le compte à zéro, comme avant', async () => {
    await base.exec('begin');
    try {
      const { rows: [v] } = await base.query<{ d: string }>(`select derniere_vente::text d from jours_sans_vente_de('${PERSONNES[0]}', '${JOUR}')`);
      await base.exec(`insert into journees_speciales (jour, libelle) values ('${v!.d}', 'Journée factice')`);
      await memesLignes(ligne(`select derniere_vente, nb_jours from jours_sans_vente_de('${PERSONNES[0]}', '${JOUR}')`), ligne(`select derniere_vente, nb_jours from jours_sans_vente('${JOUR}', true) where commercial_record_id = '${PERSONNES[0]}'`));
      expect((await lire(`select to_jsonb(x) l from jours_sans_vente_de('${PERSONNES[0]}', '${JOUR}') x`))[0]!.derniere_vente).not.toBe(v!.d);
    } finally {
      await base.exec('rollback');
    }
  });

  it('mois et jours sans vente : mêmes valeurs que pour toute l’équipe, à plusieurs dates', async () => {
    const statuts = new Set<unknown>();
    await base.exec('begin');
    try {
      await base.exec(`insert into objectifs_mensuels (commercial_record_id, mois, montant) values ('${PERSONNES[0]}', '2026-12-01', 100), ('${PERSONNES[0]}', '2026-11-01', 90000), ('${PERSONNES[1]}', '2026-12-01', 90000), ('${PERSONNES[2]}', '2026-12-01', 3000)
                       on conflict (commercial_record_id, mois) do update set montant = excluded.montant`);
      for (const q of PERSONNES) {
        for (const [jour, auj] of [[JOUR, JOUR], ['2026-11-15', JOUR], ['2026-12-01', '2026-12-01'], ['2026-12-31', '2026-12-31'], ['2026-11-18', '2026-11-18']]) {
          await memesLignes(ligne(`select * from mois_commercial('${q}', '${jour}', '${auj}')`), ligne(`select ${CHAMPS_MOIS.join(', ')} from avancement_par_personne('mois', '${jour}', '${auj}') where commercial_record_id = '${q}'`));
          await memesLignes(ligne(`select derniere_vente, nb_jours from jours_sans_vente_de('${q}', '${auj}')`), ligne(`select derniere_vente, nb_jours from jours_sans_vente('${auj}', true) where commercial_record_id = '${q}'`));
          statuts.add((await lire(`select to_jsonb(x) l from mois_commercial('${q}', '${jour}', '${auj}') x`))[0]!.statut);
        }
      }
    } finally {
      await base.exec('rollback');
    }
    expect([...statuts]).toEqual(expect.arrayContaining([null, 'atteint', 'non_atteint', 'decroche']));
  });

  it('fonctions partagées avec les autres écrans : mêmes lignes qu’avant pour toute l’équipe', async () => {
    for (const [i, sql] of PARTAGEES.entries()) expect(await lire(sql), sql).toEqual(partageesAvant[i]);
    // Une seule lecture vide : une personne sans client à réinscrire.
    expect(partageesAvant.filter((l) => l.length === 0).length).toBeLessThanOrEqual(1);
  });

  it('règle de réinscription non vérifiée : dit partout, jamais un faux zéro', async () => {
    await reglerRegleReinscription(base, 'en_attente', 'motif factice');
    try {
      const [d] = await lire(`select to_jsonb(x) l from fiche_detail('${PERSONNES[0]}', ${args(PERIODES[0])}) x`);
      expect(d).toMatchObject({ clients_non_appeles_connus: false, clients_non_appeles: null, types_connus: false });
      const [f] = await lire(`select x.suivi l from fiche_commercial('${PERSONNES[0]}', ${args(PERIODES[0])}) x`);
      expect(f!.clients).toEqual({ disponible: false, annee_reference: null, montant_reference: null });
    } finally {
      await reglerRegleReinscription(base, 'ok');
    }
  });

  it('appels enregistrés depuis trop peu de temps : clients non appelés non disponibles, comme avant', async () => {
    const tot = `'mois', '2026-06-20', '2026-06-20T15:00:00Z'`;
    for (const q of PERSONNES) {
      const [ancienne] = await lire(`select to_jsonb(x) l from ou_ca_decroche(${tot}) x where commercial_record_id = '${q}' and indicateur = 'clients_non_appeles'`);
      expect(ancienne!.motif).toBe('indisponible');
      const [d] = await lire(`select to_jsonb(x) l from fiche_detail('${q}', ${tot}) x`);
      expect(d).toMatchObject({ clients_non_appeles_connus: false, clients_non_appeles: null });
    }
  });

  it('personne inconnue : aucune ligne', async () => {
    expect(await lire(`select to_jsonb(x) l from fiche_detail('recINCONNU000001', ${args(PERIODES[0])}) x`)).toEqual([]);
  });
});

describe('le travail ne se répète plus', () => {
  /** Nombre d'appels de chaque fonction pendant une lecture. */
  async function compter(sql: string): Promise<(f: string) => number> {
    await base.exec(`begin; set local track_functions = 'all'`);
    try {
      const compteurs = async () => new Map((await base.query<{ f: string; n: number }>(`select funcname f, calls::int n from pg_stat_xact_user_functions where schemaname = 'public'`)).rows.map((r) => [r.f, r.n]));
      const depart = await compteurs();
      await base.exec(sql);
      const fin = await compteurs();
      return (f) => (fin.get(f) ?? 0) - (depart.get(f) ?? 0);
    } finally {
      await base.exec('rollback');
    }
  }

  it('CA par semaine : la date de couverture est lue une fois, pas à chaque ligne', async () => {
    const n = await compter(`select * from historique_hebdo('${JOUR}')`);
    expect(n('couverture_ca')).toBe(1);
    expect(n('periode_couverte')).toBe(0);
  });

  it('le détail ne refait ni la conversion, ni les étapes, ni le calcul de toute l’équipe', async () => {
    const n = await compter(`select * from fiche_detail('${PERSONNES[0]}', ${args(PERIODES[0])})`);
    for (const f of ['ou_ca_decroche', 'conversion_appels', 'contacts_joints', 'fiche_etapes', 'jours_sans_vente', 'clients_a_reinscrire', 'variable_estime', 'avancement_par_personne']) expect(n(f), f).toBe(0);
    for (const f of ['clients_non_appeles', 'signature_devis', 'devis_envoyes', 'taux_desinscription', 'parts_type_client']) expect(n(f), f).toBe(1);
  });

  it('clients non appelés d’une personne : seuls les appels de ses clients sont cherchés', async () => {
    const { rows } = await base.query<{ src: string }>(`select prosrc src from pg_proc where proname = 'clients_non_appeles'`);
    expect(/with clients as materialized \(.*?\n {2}\),/s.exec(rows[0]!.src)![0]).toMatch(/x where p_commercial is null\s+union all\s+select y\.\* from public\.clients_reference_de\(p_commercial, v_aujourdhui\) y where p_commercial is not null/);
  });

  it('la fiche ne calcule le mois, les jours sans vente et les clients que pour elle, une fois', async () => {
    const n = await compter(`select * from fiche_commercial('${PERSONNES[0]}', ${args(PERIODES[0])})`);
    for (const f of ['mois_commercial', 'jours_sans_vente_de', 'clients_reference_de', 'fiche_etapes', 'appels_fiche']) expect(n(f), f).toBe(1);
    for (const f of ['avancement_par_personne', 'jours_sans_vente', 'clients_a_reinscrire', 'clients_reference', 'appels_sortants', 'ca_attribue', 'ventes_par_ligne']) expect(n(f), f).toBe(0);
  });
});

it('fonctions touchées : réservées au serveur', async () => {
  const { rows } = await base.query<{ nom: string; ok: boolean }>(
    `select proname nom, has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute') ok
       from pg_proc where pronamespace = 'public'::regnamespace and proname = any ($1) order by 1`,
    [[...TOUCHEES, ...AJOUTEES]],
  );
  expect(rows).toEqual([...TOUCHEES, ...AJOUTEES].sort().map((nom) => ({ nom, ok: true })));
});
