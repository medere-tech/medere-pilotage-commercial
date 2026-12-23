import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AIRTABLE } from '@/lib/airtable/ids';
import type { SchemaTable } from '@/lib/airtable/schema';
import { creerHacheurNumeros } from '@/lib/appels/hachage';
import { executerCollecteAirtable, hacheurClientsDepuisEnv } from '@/lib/collecte/airtable/collecte-airtable';

import { AirtableBaseFactice, type CellulesFactices } from '../aide/airtable-base-factice';
import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../aide/depots-pglite';
import { schemaModifie } from '../aide/schema-airtable';

/*
 * Lot 6 : la collecte Airtable lit en plus
 *  - pour chaque transaction : le format (par ID d'option), la spécialité et le lien
 *    vers son inscription ou sa désinscription d'origine ;
 *  - TOUS les clients (le type « Nouveau » / « Existant » sert au CA par type), avec le
 *    numéro haché (ADR-006) des seuls clients 2025 (C23) et « Last Aircall call timestamp » ;
 *  - les désinscriptions (lien vers l'inscription annulée) ;
 *  - les inscriptions de l'année suivante ET celles liées à une transaction ou à une
 *    désinscription ;
 *  - et vérifie dans le schéma les liens transaction → client (sinon KPI en attente).
 * Données inventées ; numéros fictifs.
 */

const C = AIRTABLE.tables.commerciaux;
const D = AIRTABLE.tables.devis;
const T = AIRTABLE.tables.transactions;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;
const MAINTENANT = '2026-12-15T10:00:30Z';
const SECRET = 'secret-de-test-pour-le-hachage-0123456789';
const hacher = creerHacheurNumeros(SECRET);

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec(`
    delete from collect_runs; delete from airtable_transactions; delete from airtable_devis; delete from airtable_commerciaux;
    delete from airtable_clients; delete from airtable_inscriptions; delete from airtable_desinscriptions;
    delete from regle_reinscription; delete from regle_liens_clients;
  `);
});

function tx(id: string, cellules: CellulesFactices): { id: string; cellules: CellulesFactices } {
  return {
    id,
    cellules: { [T.champs.dateCa.id]: '2026-12-01', [T.champs.montantFinal.id]: 10, [T.champs.derniereModification.id]: '2026-12-01T10:00:00.000Z', ...cellules },
  };
}

function source(schema?: SchemaTable[]): AirtableBaseFactice {
  const airtable = new AirtableBaseFactice(AIRTABLE.base.id, 5, schema);
  airtable.definir(C, [
    {
      id: 'recCOMMERCIALA01',
      cellules: { [C.champs.hubspotName.id]: 'Commercial A', [C.champs.statut.id]: C.champs.statut.options.actif.id, [C.champs.perimetre.id]: C.champs.perimetre.options.equipe.id },
    },
  ]);
  airtable.definir(D, [{ id: 'recDEVIS00000001', cellules: { [D.champs.createdAt.id]: '2026-11-20T09:15:00.000Z' } }]);
  airtable.definir(T, [
    tx('recTX00000000001', {
      [T.champs.type.id]: T.champs.type.options.inscription.id,
      [T.champs.format.id]: T.champs.format.options.eLearning.id,
      [T.champs.specialite.id]: 'Spécialité X',
      [T.champs.inscriptions.id]: ['recINSCR00000009'],
    }),
    tx('recTX00000000002', {
      [T.champs.type.id]: T.champs.type.options.desinscription.id,
      [T.champs.format.id]: T.champs.format.options.classeVirtuelleEnDouble.id,
      [T.champs.desinscriptions.id]: ['recDESINSCR00001'],
    }),
    tx('recTX00000000003', { [T.champs.inscriptions.id]: ['recINSCR00000001', 'recINSCR00000002'] }), // deux liens : aucun
    tx('recTX00000000004', { [T.champs.format.id]: 'selOPTIONINCONNUE' }),
  ]);
  airtable.definir(CL, [
    {
      id: 'recCLIENT0000001',
      cellules: {
        [CL.champs.proprietaireContact.id]: 'Commercial A',
        [CL.champs.typeClient2026.id]: 'Existant',
        [CL.champs.numeroTelephone.id]: '+33 6 00 00 00 01',
        [CL.champs.dernierAppelAircall.id]: '2026-11-02T09:30:00.000Z',
        [CL.champs.specialite.id]: [' Spécialité X '],
      },
    },
    {
      id: 'recCLIENT0000002',
      cellules: { [CL.champs.typeClient2026.id]: 'Nouveau', [CL.champs.numeroTelephone.id]: '+33 6 00 00 00 02' },
    },
    { id: 'recCLIENT0000003', cellules: { [CL.champs.numeroTelephone.id]: '06 00 00 00 03' } },
  ]);
  airtable.definir(I, [
    { id: 'recINSCR00000001', cellules: { [I.champs.dateEmail.id]: '2026-02-03', [I.champs.rpps.id]: ['recCLIENT0000001'], [I.champs.frais.id]: 200 } },
    // 2025 (N-1) : lue ; le client 1 est client de 2025 (300 €).
    { id: 'recINSCR00000006', cellules: { [I.champs.dateEmail.id]: '2025-03-03', [I.champs.rpps.id]: ['recCLIENT0000001'], [I.champs.frais.id]: 300 } },
    // 2025, liée à une transaction : lue (rattachement transaction → client) ; frais nuls.
    { id: 'recINSCR00000009', cellules: { [I.champs.dateEmail.id]: '2025-04-01', [I.champs.rpps.id]: ['recCLIENT0000002'], [I.champs.transactions.id]: ['recTX00000000001'], [I.champs.frais.id]: 0 } },
    // 2025, liée à une désinscription : lue ; désinscrite, mais comptée par le rollup (le client 2 est client de 2025).
    { id: 'recINSCR00000008', cellules: { [I.champs.dateEmail.id]: '2025-05-01', [I.champs.rpps.id]: ['recCLIENT0000002'], [I.champs.desinscriptions.id]: ['recDESINSCR00001'], [I.champs.frais.id]: 80 } },
    // 2024 (N-2), sans transaction ni désinscription : filtrée.
    { id: 'recINSCR00000007', cellules: { [I.champs.dateEmail.id]: '2024-05-01', [I.champs.rpps.id]: ['recCLIENT0000003'], [I.champs.frais.id]: 50 } },
  ]);
  airtable.definir(DS, [
    { id: 'recDESINSCR00001', cellules: { [DS.champs.lienInscriptions.id]: ['recINSCR00000008'], [DS.champs.transactions.id]: ['recTX00000000002'] } },
    { id: 'recDESINSCR00002', cellules: {} },
  ]);
  return airtable;
}

function collecter(airtable: AirtableBaseFactice, hacherNumero: ((n: unknown) => string | null) | null = hacher) {
  const instant = () => new Date(MAINTENANT);
  return executerCollecteAirtable({
    depotCollectes: creerDepotCollectesPglite(base, instant),
    creerDepot: () => creerDepotAirtablePglite(base, instant),
    lireJeton: () => 'jeton-airtable-factice',
    hacherNumero,
    fetch: airtable.fetch,
    attendre: async () => {},
    maintenant: instant,
  });
}

describe('collecte Airtable du lot 6', () => {
  it('transactions : format par ID d’option, spécialité telle quelle, lien d’origine seulement s’il est unique ; option inconnue signalée', async () => {
    const resultat = await collecter(source());
    const { rows } = await base.query(
      'select record_id, format, specialite, inscription_record_id, desinscription_record_id from airtable_transactions order by record_id',
    );
    expect(rows).toEqual([
      { record_id: 'recTX00000000001', format: 'e_learning', specialite: 'Spécialité X', inscription_record_id: 'recINSCR00000009', desinscription_record_id: null },
      { record_id: 'recTX00000000002', format: 'classe_virtuelle_en_double', specialite: null, inscription_record_id: null, desinscription_record_id: 'recDESINSCR00001' },
      { record_id: 'recTX00000000003', format: null, specialite: null, inscription_record_id: null, desinscription_record_id: null },
      { record_id: 'recTX00000000004', format: 'inconnu', specialite: null, inscription_record_id: null, desinscription_record_id: null },
    ]);
    expect(resultat.avertissement).toContain('1 vente au format inconnu');
  });

  it('clients : tous lus, numéro haché pour TOUS les clients (lot 8, ADR-006 amendée), jamais en clair ; numéro national : non haché', async () => {
    const airtable = source();
    await collecter(airtable);
    const { rows } = await base.query(
      `select record_id, type_client_2026, telephone_hache, to_char(dernier_appel_aircall at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') as dernier from airtable_clients order by record_id`,
    );
    expect(rows).toEqual([
      { record_id: 'recCLIENT0000001', type_client_2026: 'Existant', telephone_hache: hacher('+33600000001'), dernier: '2026-11-02 09:30:00' },
      { record_id: 'recCLIENT0000002', type_client_2026: 'Nouveau', telephone_hache: hacher('+33600000002'), dernier: null },
      { record_id: 'recCLIENT0000003', type_client_2026: null, telephone_hache: null, dernier: null },
    ]);
    const lectureClients = airtable.requetes.filter((u) => u.pathname.endsWith(`/${CL.id}`));
    expect(lectureClients.every((u) => u.searchParams.get('filterByFormula') === null)).toBe(true);
    const { rows: brut } = await base.query<{ t: string }>(`select row_to_json(c)::text as t from airtable_clients c`);
    for (const r of brut) expect(r.t).not.toMatch(/00 00 00|\+336/);
  });

  it('spécialité du client (lot 9.3.1a) : une seule valeur gardée telle quelle, espaces retirés ; vide ou plusieurs valeurs différentes : aucune, jamais devinée', async () => {
    const airtable = source();
    airtable.definir(CL, [
      { id: 'recCLIENT0000001', cellules: { [CL.champs.specialite.id]: [' Spécialité X '] } },
      { id: 'recCLIENT0000002', cellules: { [CL.champs.specialite.id]: ['Spécialité X', 'Spécialité Y'] } },
      { id: 'recCLIENT0000003', cellules: {} },
      { id: 'recCLIENT0000004', cellules: { [CL.champs.specialite.id]: ['  ', null] } },
      { id: 'recCLIENT0000005', cellules: { [CL.champs.specialite.id]: ['Spécialité Y', 'Spécialité Y'] } },
    ]);
    await collecter(airtable);
    const { rows } = await base.query<{ specialite: string | null }>('select specialite from airtable_clients order by record_id');
    expect(rows.map((r) => r.specialite)).toEqual(['Spécialité X', null, null, null, 'Spécialité Y']);
  });

  it('désinscriptions lues en entier avec l’inscription annulée ; inscriptions : années N-1 et N, ou liées à une transaction ou une désinscription', async () => {
    const airtable = source();
    await collecter(airtable);
    const { rows: des } = await base.query('select record_id, inscription_record_id from airtable_desinscriptions order by record_id');
    expect(des).toEqual([
      { record_id: 'recDESINSCR00001', inscription_record_id: 'recINSCR00000008' },
      { record_id: 'recDESINSCR00002', inscription_record_id: null },
    ]);
    const { rows: ins } = await base.query<{ record_id: string }>('select record_id from airtable_inscriptions order by record_id');
    expect(ins.map((r) => r.record_id)).toEqual(['recINSCR00000001', 'recINSCR00000006', 'recINSCR00000008', 'recINSCR00000009']);
    const formules = airtable.requetes.filter((u) => u.pathname.endsWith(`/${I.id}`)).map((u) => u.searchParams.get('filterByFormula'));
    expect(formules[0]).toBe(
      `OR(YEAR({${I.champs.dateEmail.id}}) = 2025, YEAR({${I.champs.dateEmail.id}}) = 2026, LEN(ARRAYJOIN({${I.champs.transactions.id}})) > 0, LEN(ARRAYJOIN({${I.champs.desinscriptions.id}})) > 0)`,
    );
    const { rows: regle } = await base.query('select etat, motif from regle_liens_clients');
    expect(regle).toEqual([{ etat: 'ok', motif: null }]);
  });

  it('C17 amendée : clients de 2025 recalculés depuis les inscriptions lues (désinscrite comprise) ; une inscription 2025 ne réinscrit personne', async () => {
    await collecter(source());
    const { rows } = await base.query<{ client_record_id: string; montant: string; reinscrit: boolean }>(
      `select client_record_id, montant_reference::text as montant, reinscrit from clients_reference('2026-12-11') order by 1`,
    );
    expect(rows).toEqual([
      { client_record_id: 'recCLIENT0000001', montant: '300.00', reinscrit: true },
      { client_record_id: 'recCLIENT0000002', montant: '80.00', reinscrit: false },
    ]);
  });

  it('lien « Transactions › Inscriptions » non vérifié dans le schéma : liens transaction non lus, règle des liens « en attente » avec le motif, le reste collecté', async () => {
    const airtable = source(schemaModifie(T.champs.inscriptions.id, (o) => ({ ...o, inverseLinkFieldId: 'fldAUTREINVERSE1' })));
    const resultat = await collecter(airtable);
    const { rows } = await base.query('select etat, motif from regle_liens_clients');
    expect(rows).toEqual([{ etat: 'en_attente', motif: 'lien « Transactions › Inscriptions » : inverse attendu absent ou différent' }]);
    const champs = new Set(airtable.requetes.filter((u) => u.pathname.endsWith(`/${T.id}`)).flatMap((u) => u.searchParams.getAll('fields[]')));
    expect(champs.has(T.champs.inscriptions.id)).toBe(false);
    expect(champs.has(T.champs.desinscriptions.id)).toBe(false);
    const { rows: tx } = await base.query<{ n: number }>('select count(*)::int as n from airtable_transactions where inscription_record_id is not null or desinscription_record_id is not null');
    expect(tx[0]!.n).toBe(0);
    expect(resultat.avertissement).toContain('lien entre les ventes et les clients n’a pas pu être vérifié');
  });

  it('secret de hachage absent : aucun numéro stocké, avertissement explicite, le reste collecté', async () => {
    const resultat = await collecter(source(), null);
    const { rows } = await base.query<{ n: number; c: number }>(
      'select count(*) filter (where telephone_hache is not null)::int as n, count(*)::int as c from airtable_clients',
    );
    expect(rows[0]).toEqual({ n: 0, c: 3 });
    expect(resultat.avertissement).toContain('les numéros des clients ne sont pas exploitables');
  });

  it('relancée : aucun doublon (upsert par identifiant)', async () => {
    const airtable = source();
    await collecter(airtable);
    await collecter(airtable);
    const { rows } = await base.query<{ c: number; d: number; i: number }>(
      'select (select count(*)::int from airtable_clients) as c, (select count(*)::int from airtable_desinscriptions) as d, (select count(*)::int from airtable_inscriptions) as i',
    );
    expect(rows[0]).toEqual({ c: 3, d: 2, i: 4 });
  });
});

describe('hacheur des numéros des clients, lu dans l’environnement', () => {
  it('absent ou vide : null (collecte sans numéro, avertie) ; présent : même hachage que les appels ; trop court : refus sans recopier la valeur', () => {
    expect(hacheurClientsDepuisEnv({})).toBeNull();
    expect(hacheurClientsDepuisEnv({ PHONE_HASH_SECRET: '   ' })).toBeNull();
    expect(hacheurClientsDepuisEnv({ PHONE_HASH_SECRET: SECRET })!('+33 6 00 00 00 01')).toBe(hacher('+33600000001'));
    expect(() => hacheurClientsDepuisEnv({ PHONE_HASH_SECRET: 'court' })).toThrow(/PHONE_HASH_SECRET : au moins/);
    try {
      hacheurClientsDepuisEnv({ PHONE_HASH_SECRET: 'court' });
    } catch (e) {
      expect(String(e)).not.toContain('court»');
      expect((e as Error).message).not.toMatch(/« ?court/);
    }
  });
});
