import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AIRTABLE } from '@/lib/airtable/ids';
import { creerHacheurNumeros } from '@/lib/appels/hachage';
import { executerCollecteAirtable } from '@/lib/collecte/airtable/collecte-airtable';

import { AirtableBaseFactice, type CellulesFactices } from '../aide/airtable-base-factice';
import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../aide/depots-pglite';
import { schemaDepuisConfig, schemaModifie } from '../aide/schema-airtable';

/*
 * Lot 5 : la collecte Airtable lit les clients et les inscriptions, avec le champ de date
 * du filtre du rollup lu dans le schéma, le client lié et l'état « désinscrite » (lien non
 * vide). Lot 8 : plus de rollup lu ; les inscriptions des années N-1 et N (N = année de la
 * date du jour à Paris) sont lues avec leurs « Frais » (champ agrégé du rollup, lu dans le
 * schéma) ; le numéro de TOUS les clients est haché (ADR-006 amendée). Rien de personnel
 * n'est stocké en clair : ni nom, ni email, ni RPPS, ni numéro. Données inventées.
 */

const C = AIRTABLE.tables.commerciaux;
const D = AIRTABLE.tables.devis;
const T = AIRTABLE.tables.transactions;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const MAINTENANT = '2026-12-11T10:00:30Z';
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
  await base.exec(
    'delete from collect_runs; delete from airtable_transactions; delete from airtable_devis; delete from airtable_commerciaux; delete from airtable_clients; delete from airtable_inscriptions; delete from regle_reinscription;',
  );
});

function client(id: string, proprietaire: string | null, numero?: string): { id: string; cellules: CellulesFactices } {
  const cellules: CellulesFactices = {};
  if (proprietaire !== null) cellules[CL.champs.proprietaireContact.id] = proprietaire;
  if (numero !== undefined) cellules[CL.champs.numeroTelephone.id] = numero;
  return { id, cellules };
}

function inscription(id: string, date: string, clients: string[], frais: number, desinscriptions: string[] = []): { id: string; cellules: CellulesFactices } {
  const cellules: CellulesFactices = { [I.champs.dateEmail.id]: date, [I.champs.frais.id]: frais };
  if (clients.length > 0) cellules[I.champs.rpps.id] = clients;
  if (desinscriptions.length > 0) cellules[I.champs.desinscriptions.id] = desinscriptions;
  return { id, cellules };
}

function source(schema = schemaDepuisConfig(), inscriptions?: { id: string; cellules: CellulesFactices }[]): AirtableBaseFactice {
  const airtable = new AirtableBaseFactice(AIRTABLE.base.id, 5, schema);
  airtable.definir(C, [
    {
      id: 'recCOMMERCIALA01',
      cellules: { [C.champs.hubspotName.id]: 'Commercial A', [C.champs.statut.id]: C.champs.statut.options.actif.id, [C.champs.perimetre.id]: C.champs.perimetre.options.equipe.id },
    },
  ]);
  // Un devis et une transaction : la base refuse un rapprochement sur une lecture vide (lot 2).
  airtable.definir(D, [{ id: 'recDEVIS00000001', cellules: { [D.champs.createdAt.id]: '2026-11-20T09:15:00.000Z' } }]);
  airtable.definir(T, [
    { id: 'recTX00000000001', cellules: { [T.champs.dateCa.id]: '2026-12-01', [T.champs.montantFinal.id]: 10, [T.champs.derniereModification.id]: '2026-12-01T10:00:00.000Z' } },
  ]);
  airtable.definir(CL, [
    client('recCLIENT0000001', 'Commercial A', '+33 6 00 00 00 01'),
    client('recCLIENT0000002', 'Commercial A', '06 00 00 00 02'), // format national : haché nul (on ne devine jamais l'indicatif)
    client('recCLIENT0000003', 'Commercial A', '+33600000003'), // client 2024 seulement : haché aussi (lot 8)
    client('recCLIENT0000004', null, '+33600000004'), // sans propriétaire ni achat : haché aussi (lot 8)
  ]);
  // Lot 6 : une désinscription (lue en entier à chaque exécution).
  airtable.definir(AIRTABLE.tables.desinscriptions, [{ id: 'recDESINSCR00001', cellules: {} }]);
  airtable.definir(
    I,
    inscriptions ?? [
      inscription('recINSCR00000001', '2026-02-03', ['recCLIENT0000001'], 100),
      inscription('recINSCR00000002', '2026-03-04', ['recCLIENT0000002'], 100, ['recDESINSCR00001']),
      inscription('recINSCR00000003', '2025-06-01', ['recCLIENT0000002'], 0.1 + 0.2), // N-1 : lue, montant exact au centime
      inscription('recINSCR00000006', '2025-03-03', ['recCLIENT0000001'], 300), // N-1
      inscription('recINSCR00000007', '2024-05-05', ['recCLIENT0000003'], 50), // N-2 : filtrée
      inscription('recINSCR00000004', '2026-05-05', [], 100), // sans client
      inscription('recINSCR00000005', '2026-05-06', ['recCLIENT0000001', 'recCLIENT0000002'], 100), // deux clients
    ],
  );
  return airtable;
}

function collecter(airtable: AirtableBaseFactice, maintenant = MAINTENANT) {
  const instant = () => new Date(maintenant);
  return executerCollecteAirtable({
    depotCollectes: creerDepotCollectesPglite(base, instant),
    creerDepot: () => creerDepotAirtablePglite(base, instant),
    lireJeton: () => 'jeton-airtable-factice',
    hacherNumero: hacher,
    fetch: airtable.fetch,
    attendre: async () => {},
    maintenant: instant,
  });
}

const formuleAttendue = (n1: number, n: number) =>
  `OR(YEAR({${I.champs.dateEmail.id}}) = ${n1}, YEAR({${I.champs.dateEmail.id}}) = ${n}, LEN(ARRAYJOIN({${I.champs.transactions.id}})) > 0, LEN(ARRAYJOIN({${I.champs.desinscriptions.id}})) > 0)`;

describe('collecte des clients et des inscriptions (C17 amendée, lot 8)', () => {
  it('lit tous les clients sans le rollup, les inscriptions de N-1 et N avec leurs « Frais », par ID, sans aucun champ personnel en clair', async () => {
    const airtable = source();
    const resultat = await collecter(airtable);

    const { rows: clients } = await base.query('select record_id, proprietaire_contact, telephone_hache from airtable_clients order by record_id');
    expect(clients).toEqual([
      { record_id: 'recCLIENT0000001', proprietaire_contact: 'Commercial A', telephone_hache: hacher('+33600000001') },
      { record_id: 'recCLIENT0000002', proprietaire_contact: 'Commercial A', telephone_hache: null },
      { record_id: 'recCLIENT0000003', proprietaire_contact: 'Commercial A', telephone_hache: hacher('+33600000003') },
      { record_id: 'recCLIENT0000004', proprietaire_contact: null, telephone_hache: hacher('+33600000004') },
    ]);
    const { rows: reference } = await base.query<{ client_record_id: string; montant_reference: string }>(
      `select client_record_id, montant_reference::text from clients_reference('2026-12-11') order by 1`,
    );
    expect(reference).toEqual([
      { client_record_id: 'recCLIENT0000001', montant_reference: '300.00' },
      { client_record_id: 'recCLIENT0000002', montant_reference: '0.30' },
    ]);
    const { rows: inscriptions } = await base.query(
      'select record_id, date_inscription::text as date, client_record_id, desinscrite, frais::text from airtable_inscriptions order by record_id',
    );
    expect(inscriptions).toEqual([
      { record_id: 'recINSCR00000001', date: '2026-02-03', client_record_id: 'recCLIENT0000001', desinscrite: false, frais: '100.00' },
      { record_id: 'recINSCR00000002', date: '2026-03-04', client_record_id: 'recCLIENT0000002', desinscrite: true, frais: '100.00' },
      { record_id: 'recINSCR00000003', date: '2025-06-01', client_record_id: 'recCLIENT0000002', desinscrite: false, frais: '0.30' },
      { record_id: 'recINSCR00000004', date: '2026-05-05', client_record_id: null, desinscrite: false, frais: '100.00' },
      { record_id: 'recINSCR00000005', date: '2026-05-06', client_record_id: null, desinscrite: false, frais: '100.00' },
      { record_id: 'recINSCR00000006', date: '2025-03-03', client_record_id: 'recCLIENT0000001', desinscrite: false, frais: '300.00' },
    ]);
    const { rows: regle } = await base.query('select etat, motif from regle_reinscription');
    expect(regle).toEqual([{ etat: 'ok', motif: null }]);

    // Seuls les champs nécessaires sont demandés (ADR-006) ; formules par ID de champ ; plus de rollup.
    const lectures = airtable.requetes.filter((u) => u.pathname.endsWith(`/${CL.id}`) || u.pathname.endsWith(`/${I.id}`));
    const champs = new Set(lectures.flatMap((u) => u.searchParams.getAll('fields[]')));
    expect([...champs].sort()).toEqual(
      [
        CL.champs.proprietaireContact.id, CL.champs.typeClient2026.id, CL.champs.dernierAppelAircall.id, CL.champs.numeroTelephone.id, CL.champs.specialite.id,
        I.champs.dateEmail.id, I.champs.frais.id, I.champs.rpps.id, I.champs.desinscriptions.id,
      ].sort(),
    );
    expect(lectures.map((u) => u.searchParams.get('filterByFormula'))).toEqual(expect.arrayContaining([formuleAttendue(2025, 2026)]));
    expect(resultat.avertissement).toBe('1 inscription sans client lié ; 1 inscription liée à plusieurs clients (rattachée à aucun)');
  });

  it('passage à 0 h, heure de Paris, le 01/01/2027 : lit 2026 et 2027 ; les inscriptions de 2025 restent en base (aucun rapprochement massif)', async () => {
    await collecter(source());
    // Le 31/12/2026 à 23:59:59 à Paris : encore 2025 et 2026.
    const veille = source();
    await collecter(veille, '2026-12-31T22:59:59Z');
    expect(veille.requetes.map((u) => u.searchParams.get('filterByFormula'))).toContain(formuleAttendue(2025, 2026));

    // 30 inscriptions de 2025 en base : au-delà du garde-fou (5 ou 1 %) si on les rapprochait toutes.
    for (let k = 0; k < 30; k++) {
      await base.query(`insert into airtable_inscriptions (record_id, date_inscription, client_record_id, desinscrite, frais) values ($1, '2025-09-09', 'recCLIENT0000003', false, 10)`, [
        `recINSN2${String(k).padStart(8, '0')}`,
      ]);
    }
    const janvier = source();
    const resultat = await collecter(janvier, '2026-12-31T23:00:00Z');
    expect(resultat.statut).toBe('succes');
    expect(janvier.requetes.map((u) => u.searchParams.get('filterByFormula'))).toContain(formuleAttendue(2026, 2027));
    const { rows } = await base.query<{ annee: number; n: number }>(
      'select extract(year from date_inscription)::int as annee, count(*)::int as n from airtable_inscriptions group by 1 order by 1',
    );
    // 2025 : les 2 lues avant + les 30 ajoutées, conservées hors de la fenêtre lue.
    expect(rows).toEqual([
      { annee: 2025, n: 32 },
      { annee: 2026, n: 4 },
    ]);
  });

  it('dans la fenêtre lue (N-1 et N), une inscription disparue de la source est supprimée ; une disparition massive est refusée', async () => {
    await collecter(source());
    const sansUne = source(undefined, [
      inscription('recINSCR00000001', '2026-02-03', ['recCLIENT0000001'], 100),
      inscription('recINSCR00000002', '2026-03-04', ['recCLIENT0000002'], 100, ['recDESINSCR00001']),
      inscription('recINSCR00000003', '2025-06-01', ['recCLIENT0000002'], 0.3),
      inscription('recINSCR00000004', '2026-05-05', [], 100),
      inscription('recINSCR00000005', '2026-05-06', ['recCLIENT0000001', 'recCLIENT0000002'], 100),
    ]);
    await collecter(sansUne);
    const { rows } = await base.query<{ record_id: string }>('select record_id from airtable_inscriptions order by 1');
    expect(rows.map((r) => r.record_id)).not.toContain('recINSCR00000006');

    for (let k = 0; k < 30; k++) {
      await base.query(`insert into airtable_inscriptions (record_id, date_inscription, client_record_id, desinscrite, frais) values ($1, '2026-09-09', null, false, 10)`, [
        `recINSDISP${String(k).padStart(6, '0')}`,
      ]);
    }
    await expect(collecter(sansUne)).rejects.toThrow(/rapprochement des inscriptions.*rapprocher_inscriptions/);
  });

  it('relancée : aucun doublon (upsert par identifiant)', async () => {
    const airtable = source();
    await collecter(airtable);
    await collecter(airtable);
    const { rows } = await base.query<{ c: number; i: number }>('select (select count(*)::int from airtable_clients) as c, (select count(*)::int from airtable_inscriptions) as i');
    expect(rows[0]).toEqual({ c: 4, i: 6 });
  });

  it('règle non vérifiée dans le schéma : ni clients ni inscriptions lus, règle « en attente » avec le motif, le CA continue', async () => {
    const schema = schemaModifie(CL.champs.totalInscriptions2025.id, (o) => ({ ...o, filters: undefined }));
    const airtable = source(schema);
    const resultat = await collecter(airtable);
    expect(resultat.statut).toBe('succes');
    expect(airtable.requetes.some((u) => u.pathname.endsWith(`/${CL.id}`) || u.pathname.endsWith(`/${I.id}`))).toBe(false);
    const { rows } = await base.query<{ etat: string; motif: string }>('select etat, motif from regle_reinscription');
    expect(rows[0]!.etat).toBe('en_attente');
    expect(resultat.avertissement).toMatch(/^la liste des clients et de leurs inscriptions n’a pas pu être vérifiée/);
  });

  it('lecture des clients en échec : la collecte échoue avec son contexte, rien n’est supprimé', async () => {
    await collecter(source());
    const airtable = source();
    airtable.pannes.set(CL.id, 503);
    await expect(collecter(airtable)).rejects.toThrow(/lecture des clients.*Clients.*503/);
    const { rows } = await base.query<{ n: number }>('select count(*)::int as n from airtable_clients');
    expect(rows[0]!.n).toBe(4);
  });
});
