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
 * Lot 5 : la collecte Airtable lit aussi les clients de l'année de référence (rollup
 * « 2025 - Total inscriptions » strictement positif) et les inscriptions de l'année
 * suivante, avec le champ de date du filtre du rollup lu dans le schéma, le client lié
 * et l'état « désinscrite » (lien non vide). Rien de personnel n'est lu ni stocké :
 * ni nom, ni email, ni RPPS, ni numéro. Données inventées.
 */

const C = AIRTABLE.tables.commerciaux;
const D = AIRTABLE.tables.devis;
const T = AIRTABLE.tables.transactions;
const CL = AIRTABLE.tables.clients;
const I = AIRTABLE.tables.inscriptions;
const MAINTENANT = '2026-12-11T10:00:30Z';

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

function client(id: string, total: number | undefined, proprietaire: string | null): { id: string; cellules: CellulesFactices } {
  const cellules: CellulesFactices = {};
  if (total !== undefined) cellules[CL.champs.totalInscriptions2025.id] = total;
  if (proprietaire !== null) cellules[CL.champs.proprietaireContact.id] = proprietaire;
  return { id, cellules };
}

function inscription(id: string, date: string, clients: string[], desinscriptions: string[] = []): { id: string; cellules: CellulesFactices } {
  const cellules: CellulesFactices = { [I.champs.dateEmail.id]: date };
  if (clients.length > 0) cellules[I.champs.rpps.id] = clients;
  if (desinscriptions.length > 0) cellules[I.champs.desinscriptions.id] = desinscriptions;
  return { id, cellules };
}

function source(schema = schemaDepuisConfig()): AirtableBaseFactice {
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
    client('recCLIENT0000001', 300, 'Commercial A'),
    client('recCLIENT0000002', 0.1 + 0.2, 'Commercial A'),
    client('recCLIENT0000003', 0, 'Commercial A'), // pas client de l'année de référence : filtré par la formule
    client('recCLIENT0000004', undefined, null),
  ]);
  // Lot 6 : une désinscription (lue en entier à chaque exécution).
  airtable.definir(AIRTABLE.tables.desinscriptions, [{ id: 'recDESINSCR00001', cellules: {} }]);
  airtable.definir(I, [
    inscription('recINSCR00000001', '2026-02-03', ['recCLIENT0000001']),
    inscription('recINSCR00000002', '2026-03-04', ['recCLIENT0000002'], ['recDESINSCR00001']),
    inscription('recINSCR00000003', '2025-06-01', ['recCLIENT0000002']), // hors de l'année suivante : filtrée
    inscription('recINSCR00000004', '2026-05-05', []), // sans client
    inscription('recINSCR00000005', '2026-05-06', ['recCLIENT0000001', 'recCLIENT0000002']), // deux clients
  ]);
  return airtable;
}

function collecter(airtable: AirtableBaseFactice) {
  const instant = () => new Date(MAINTENANT);
  return executerCollecteAirtable({
    depotCollectes: creerDepotCollectesPglite(base, instant),
    creerDepot: () => creerDepotAirtablePglite(base, instant),
    lireJeton: () => 'jeton-airtable-factice',
    hacherNumero: creerHacheurNumeros('secret-de-test-pour-le-hachage-0123456789'),
    fetch: airtable.fetch,
    attendre: async () => {},
    maintenant: instant,
  });
}

describe('collecte des clients et des inscriptions (C17)', () => {
  it('lit tous les clients (lot 6) et les inscriptions de l’année suivante, par ID, sans aucun champ personnel en clair', async () => {
    const airtable = source();
    const resultat = await collecter(airtable);

    const { rows: clients } = await base.query('select record_id, total_inscriptions_2025::text as total, proprietaire_contact from airtable_clients order by record_id');
    expect(clients).toEqual([
      { record_id: 'recCLIENT0000001', total: '300.00', proprietaire_contact: 'Commercial A' },
      { record_id: 'recCLIENT0000002', total: '0.30', proprietaire_contact: 'Commercial A' },
      // Lot 6 : tous les clients sont lus (type de client) ; C17 les filtre en SQL (rollup > 0).
      { record_id: 'recCLIENT0000003', total: '0.00', proprietaire_contact: 'Commercial A' },
      { record_id: 'recCLIENT0000004', total: null, proprietaire_contact: null },
    ]);
    const { rows: reference } = await base.query<{ client_record_id: string }>('select client_record_id from clients_reference() order by 1');
    expect(reference.map((r) => r.client_record_id)).toEqual(['recCLIENT0000001', 'recCLIENT0000002']);
    const { rows: inscriptions } = await base.query(
      'select record_id, date_inscription::text as date, client_record_id, desinscrite from airtable_inscriptions order by record_id',
    );
    expect(inscriptions).toEqual([
      { record_id: 'recINSCR00000001', date: '2026-02-03', client_record_id: 'recCLIENT0000001', desinscrite: false },
      { record_id: 'recINSCR00000002', date: '2026-03-04', client_record_id: 'recCLIENT0000002', desinscrite: true },
      { record_id: 'recINSCR00000004', date: '2026-05-05', client_record_id: null, desinscrite: false },
      { record_id: 'recINSCR00000005', date: '2026-05-06', client_record_id: null, desinscrite: false },
    ]);
    const { rows: regle } = await base.query('select etat, annee_reference, motif from regle_reinscription');
    expect(regle).toEqual([{ etat: 'ok', annee_reference: 2025, motif: null }]);

    // Seuls les champs nécessaires sont demandés (ADR-006) ; formules par ID de champ.
    // Lot 6 : type de client, dernier appel Aircall et numéro (haché aussitôt, jamais stocké en clair).
    const lectures = airtable.requetes.filter((u) => u.pathname.endsWith(`/${CL.id}`) || u.pathname.endsWith(`/${I.id}`));
    const champs = new Set(lectures.flatMap((u) => u.searchParams.getAll('fields[]')));
    expect([...champs].sort()).toEqual(
      [
        CL.champs.totalInscriptions2025.id, CL.champs.proprietaireContact.id, CL.champs.typeClient2026.id, CL.champs.dernierAppelAircall.id,
        CL.champs.numeroTelephone.id, I.champs.dateEmail.id, I.champs.rpps.id, I.champs.desinscriptions.id,
      ].sort(),
    );
    expect(lectures.map((u) => u.searchParams.get('filterByFormula'))).toEqual(
      expect.arrayContaining([
        `OR(YEAR({${I.champs.dateEmail.id}}) = 2026, LEN(ARRAYJOIN({${I.champs.transactions.id}})) > 0, LEN(ARRAYJOIN({${I.champs.desinscriptions.id}})) > 0)`,
      ]),
    );
    expect(resultat.avertissement).toBe('1 inscription(s) sans client lié ; 1 inscription(s) liée(s) à plusieurs clients (rattachée(s) à aucun)');
  });

  it('relancée : aucun doublon (upsert par identifiant)', async () => {
    const airtable = source();
    await collecter(airtable);
    await collecter(airtable);
    const { rows } = await base.query<{ c: number; i: number }>('select (select count(*)::int from airtable_clients) as c, (select count(*)::int from airtable_inscriptions) as i');
    expect(rows[0]).toEqual({ c: 4, i: 4 });
  });

  it('règle non vérifiée dans le schéma : ni clients ni inscriptions lus, règle « en attente » avec le motif, le CA continue', async () => {
    const schema = schemaModifie(CL.champs.totalInscriptions2025.id, (o) => ({ ...o, filters: undefined }));
    const airtable = source(schema);
    const resultat = await collecter(airtable);
    expect(resultat.statut).toBe('succes');
    expect(airtable.requetes.some((u) => u.pathname.endsWith(`/${CL.id}`) || u.pathname.endsWith(`/${I.id}`))).toBe(false);
    const { rows } = await base.query<{ etat: string; motif: string }>('select etat, motif from regle_reinscription');
    expect(rows[0]!.etat).toBe('en_attente');
    expect(resultat.avertissement).toMatch(/^règle C17 en attente : /);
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
