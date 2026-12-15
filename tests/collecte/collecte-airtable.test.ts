import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AIRTABLE } from '@/lib/airtable/ids';
import { creerHacheurNumeros } from '@/lib/appels/hachage';
import { executerCollecteAirtable, formuleIncrementale } from '@/lib/collecte/airtable/collecte-airtable';

import { AirtableBaseFactice, type CellulesFactices } from '../aide/airtable-base-factice';
import { creerBaseMigree } from '../aide/base-test';
import { creerDepotAirtablePglite, creerDepotCollectesPglite } from '../aide/depots-pglite';

const C = AIRTABLE.tables.commerciaux;
const T = AIRTABLE.tables.transactions;
const D = AIRTABLE.tables.devis;
const JETON = 'jeton-airtable-factice';
/*
 * « La nuit suivante » : 03:00:30 à Paris le lendemain des exécutions du 09/12. Les
 * exécutions sont horodatées par l'horloge simulée (lot 3), plus par now() de la
 * base : aucune date lointaine n'est nécessaire.
 */
const NUIT_SUIVANTE = '2026-12-10T02:00:30Z';

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await base.exec('delete from collect_runs; delete from airtable_transactions; delete from airtable_devis; delete from airtable_commerciaux; delete from airtable_clients; delete from airtable_inscriptions; delete from regle_reinscription;');
});

function commercial(id: string, nom: string, statut: 'actif' | 'plusActif', perimetre?: keyof typeof C.champs.perimetre.options) {
  const cellules: CellulesFactices = { [C.champs.hubspotName.id]: nom, [C.champs.hubspotId.id]: `9${id.slice(-6)}`, [C.champs.statut.id]: C.champs.statut.options[statut].id };
  if (perimetre) cellules[C.champs.perimetre.id] = C.champs.perimetre.options[perimetre].id;
  return { id, cellules };
}

function transaction(id: string, dateCa: string, montant: number, dealCloser: string | null, modifieLe: string) {
  const cellules: CellulesFactices = {
    [T.champs.dateCa.id]: dateCa,
    [T.champs.montantFinal.id]: montant,
    [T.champs.type.id]: montant < 0 ? T.champs.type.options.desinscription.id : T.champs.type.options.inscription.id,
    [T.champs.derniereModification.id]: modifieLe,
  };
  if (dealCloser !== null) cellules[T.champs.dealCloser.id] = dealCloser;
  return { id, cellules };
}

function devis(id: string) {
  return { id, cellules: { [D.champs.statut.id]: D.champs.statut.options.signe.id, [D.champs.createdAt.id]: '2026-11-20T09:15:00.000Z', [D.champs.montantFinal.id]: 400 } };
}

/** Une base Airtable factice : 3 actifs (dont un sans périmètre), 1 inactif, 2 devis, 12 transactions. */
function source(nbTransactions = 12): AirtableBaseFactice {
  const airtable = new AirtableBaseFactice(AIRTABLE.base.id, 5);
  airtable.definir(C, [
    commercial('recCOMMERCIALA01', 'Commercial A', 'actif', 'equipe'),
    commercial('recCOMMERCIALF01', 'Freelance F', 'actif', 'freelance'),
    commercial('recCOMMERCIALV01', 'Sans Perimetre V', 'actif'),
    commercial('recANCIEN0000001', 'Ancien Z', 'plusActif'),
  ]);
  airtable.definir(D, [devis('recDEVIS00000001'), devis('recDEVIS00000002')]);
  // Lot 5 : un client de l'année de référence et une inscription de l'année suivante (C17).
  airtable.definir(AIRTABLE.tables.clients, [{ id: 'recCLIENT0000001', cellules: { [AIRTABLE.tables.clients.champs.totalInscriptions2025.id]: 100 } }]);
  airtable.definir(AIRTABLE.tables.inscriptions, [
    {
      id: 'recINSCR00000001',
      cellules: { [AIRTABLE.tables.inscriptions.champs.dateEmail.id]: '2026-02-03', [AIRTABLE.tables.inscriptions.champs.rpps.id]: ['recCLIENT0000001'] },
    },
  ]);
  // Lot 6 : une désinscription (lue en entier à chaque exécution).
  airtable.definir(AIRTABLE.tables.desinscriptions, [{ id: 'recDESINSCR00001', cellules: {} }]);
  airtable.definir(
    T,
    Array.from({ length: nbTransactions }, (_, i) =>
      transaction(`recTX${String(i).padStart(11, '0')}`, '2026-11-23', 100 + i, i % 2 ? 'Commercial A' : 'COMMERCIAL a', '2026-11-23T10:00:00.000Z'),
    ),
  );
  return airtable;
}

function collecter(airtable: AirtableBaseFactice, maintenant: string) {
  const instant = () => new Date(maintenant);
  return executerCollecteAirtable({
    depotCollectes: creerDepotCollectesPglite(base, instant),
    creerDepot: () => creerDepotAirtablePglite(base, instant),
    lireJeton: () => JETON,
    hacherNumero: creerHacheurNumeros('secret-de-test-pour-le-hachage-0123456789'),
    fetch: airtable.fetch,
    attendre: async () => {},
    maintenant: instant,
  });
}

async function compte(table: string): Promise<number> {
  const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from ${table}`);
  return rows[0]!.n;
}

async function executions() {
  const { rows } = await base.query<{ mode: string; status: string; row_count: number | null; error_message: string | null; avertissement: string | null }>(
    'select mode, status, row_count, error_message, avertissement from collect_runs order by id',
  );
  return rows;
}

describe('collecte Airtable : première exécution (reprise complète)', () => {
  it('enregistre les actifs seulement, les devis et toutes les transactions, et le journal en succès', async () => {
    const resultat = await collecter(source(), '2026-12-09T10:00:00Z');
    // 3 commerciaux actifs, 2 devis, 12 transactions, 1 client et 1 inscription (lot 5), 1 désinscription (lot 6).
    expect(resultat).toMatchObject({ mode: 'complete', lignes: 3 + 2 + 12 + 1 + 1 + 1 });
    expect(await compte('airtable_commerciaux')).toBe(3);
    expect(await compte('airtable_devis')).toBe(2);
    expect(await compte('airtable_transactions')).toBe(12);
    const { rows } = await base.query<{ statut: string }>(`select distinct statut from airtable_commerciaux`);
    expect(rows).toEqual([{ statut: 'actif' }]);
    expect((await executions())[0]).toMatchObject({ mode: 'complete', status: 'succes', row_count: 20 });
  });

  it('signale l’actif sans périmètre dans l’avertissement du journal (fail-closed visible)', async () => {
    await collecter(source(), '2026-12-09T10:00:00Z');
    expect((await executions())[0]?.avertissement).toBe('1 commercial(aux) actif(s) au périmètre vide (CA en non attribué)');
  });

  it('écrit le montant au centime près, sans erreur de flottant', async () => {
    const airtable = source(0);
    airtable.definir(T, [transaction('recTXCENTIMES001', '2026-11-23', 0.1 + 0.2, 'Commercial A', '2026-11-23T10:00:00.000Z')]);
    await collecter(airtable, '2026-12-09T10:00:00Z');
    const { rows } = await base.query<{ m: string }>(`select montant_final::text as m from airtable_transactions`);
    expect(rows).toEqual([{ m: '0.30' }]);
  });
});

describe('collecte Airtable : idempotence', () => {
  it('deux reprises complètes de la même source donnent les mêmes comptes', async () => {
    const airtable = source();
    await collecter(airtable, '2026-12-09T10:00:00Z');
    const avant = [await compte('airtable_commerciaux'), await compte('airtable_devis'), await compte('airtable_transactions')];
    const second = await collecter(airtable, NUIT_SUIVANTE);
    expect(second.mode).toBe('complete');
    expect([await compte('airtable_commerciaux'), await compte('airtable_devis'), await compte('airtable_transactions')]).toEqual(avant);
  });

  it('une collecte incrémentale qui relit les mêmes lignes ne crée aucun doublon', async () => {
    const airtable = source();
    await collecter(airtable, '2026-11-24T10:00:00Z');
    const second = await collecter(airtable, '2026-11-24T11:00:00Z');
    expect(second.mode).toBe('incrementale');
    expect(await compte('airtable_transactions')).toBe(12);
  });
});

describe('collecte Airtable : incrémentale entre deux reprises', () => {
  it('ne relit que les transactions modifiées depuis le filigrane (moins 1 h) ou datées des 7 derniers jours', () => {
    expect(formuleIncrementale('2026-12-09T09:30:00.000Z', new Date('2026-12-09T10:00:00Z'))).toBe(
      `OR(IS_AFTER({${T.champs.derniereModification.id}}, '2026-12-09T08:30:00.000Z'), NOT(IS_BEFORE({${T.champs.dateCa.id}}, '2026-12-02')))`,
    );
    // Jour de Paris : à 23 h 30 UTC le 08/12, on est déjà le 09/12 à Paris.
    expect(formuleIncrementale(null, new Date('2026-12-08T23:30:00Z'))).toBe(`NOT(IS_BEFORE({${T.champs.dateCa.id}}, '2026-12-02'))`);
  });

  it('prend une modification récente, rattrape un deal_closer changé par formule dans la fenêtre, et ignore l’ancien non modifié', async () => {
    const airtable = source(0);
    const ancienne = transaction('recTXANCIENNE001', '2026-10-01', 50, 'Commercial A', '2026-10-01T10:00:00.000Z');
    const modifiee = transaction('recTXMODIFIEE001', '2026-10-02', 60, 'Commercial A', '2026-10-02T10:00:00.000Z');
    const recente = transaction('recTXRECENTE0001', '2026-12-08', 70, null, '2026-12-08T09:00:00.000Z');
    airtable.definir(T, [ancienne, modifiee, recente]);
    await collecter(airtable, '2026-12-09T05:00:00Z'); // reprise complète de la nuit (06:00 à Paris)

    ancienne.cellules[T.champs.montantFinal.id] = 999; // changé sans que « Dernière modification » bouge (cas impossible, sert de témoin)
    modifiee.cellules[T.champs.montantFinal.id] = 61;
    modifiee.cellules[T.champs.derniereModification.id] = '2026-12-09T09:10:00.000Z';
    recente.cellules[T.champs.dealCloser.id] = 'Commercial A'; // formule : « Dernière modification » ne bouge pas
    const resultat = await collecter(airtable, '2026-12-09T10:00:00Z');

    expect(resultat.mode).toBe('incrementale');
    const { rows } = await base.query<{ record_id: string; montant_final: string; deal_closer: string | null }>(
      'select record_id, montant_final::text, deal_closer from airtable_transactions order by record_id',
    );
    expect(rows).toEqual([
      { record_id: 'recTXANCIENNE001', montant_final: '50.00', deal_closer: 'Commercial A' },
      { record_id: 'recTXMODIFIEE001', montant_final: '61.00', deal_closer: 'Commercial A' },
      { record_id: 'recTXRECENTE0001', montant_final: '70.00', deal_closer: 'Commercial A' },
    ]);
  });

  it('ne supprime aucune transaction en incrémentale, même absente de la lecture', async () => {
    const airtable = source();
    await collecter(airtable, '2026-12-09T05:00:00Z');
    airtable.definir(T, []);
    const resultat = await collecter(airtable, '2026-12-09T10:00:00Z');
    expect(resultat.mode).toBe('incrementale');
    expect(await compte('airtable_transactions')).toBe(12);
  });
});

describe('collecte Airtable : reprise nocturne et suppressions (fail-closed)', () => {
  it('supprime les transactions disparues de la source lors de la reprise complète', async () => {
    const airtable = source(600);
    await collecter(airtable, '2026-12-09T05:00:00Z');
    airtable.definir(T, airtable.tables.get(T.id)!.enregistrements.slice(2));
    await collecter(airtable, NUIT_SUIVANTE);
    expect(await compte('airtable_transactions')).toBe(598);
  });

  it('refuse une suppression massive : exécution en échec, aucune ligne supprimée', async () => {
    const airtable = source(600);
    await collecter(airtable, '2026-12-09T05:00:00Z');
    airtable.definir(T, airtable.tables.get(T.id)!.enregistrements.slice(0, 100)); // réponse partielle
    await expect(collecter(airtable, NUIT_SUIVANTE)).rejects.toThrow(
      /collecte airtable \(complete\), exécution \d+, rapprochement des transactions : .*500 suppressions sur 600 lignes refusées/,
    );
    expect(await compte('airtable_transactions')).toBe(600);
    expect((await executions()).at(-1)).toMatchObject({ mode: 'complete', status: 'echec' });
  });

  it('refuse une réponse sans aucun commercial actif : échec, rien n’est écrit ni supprimé', async () => {
    const airtable = source();
    await collecter(airtable, '2026-12-09T05:00:00Z');
    airtable.definir(C, []);
    await expect(collecter(airtable, '2026-12-09T10:00:00Z')).rejects.toThrow(/lecture des commerciaux : aucun commercial actif lu/);
    expect(await compte('airtable_commerciaux')).toBe(3);
  });

  it('retire un commercial devenu inactif à la collecte suivante', async () => {
    const airtable = source();
    await collecter(airtable, '2026-12-09T05:00:00Z');
    airtable.definir(C, [commercial('recCOMMERCIALA01', 'Commercial A', 'actif', 'equipe'), commercial('recCOMMERCIALF01', 'Freelance F', 'plusActif', 'freelance')]);
    await collecter(airtable, '2026-12-09T10:00:00Z');
    const { rows } = await base.query<{ record_id: string }>('select record_id from airtable_commerciaux');
    expect(rows).toEqual([{ record_id: 'recCOMMERCIALA01' }]);
  });
});

describe('collecte Airtable : échec de la source', () => {
  it('une réponse 503 termine l’exécution en échec avec la table et l’étape, n’écrase rien, ne recopie pas le jeton', async () => {
    const airtable = source();
    await collecter(airtable, '2026-12-09T05:00:00Z');
    airtable.tables.get(T.id)!.enregistrements[0]!.cellules[T.champs.montantFinal.id] = 1;
    airtable.pannes.set(T.id, 503);
    const echec = collecter(airtable, '2026-12-09T10:00:00Z');
    await expect(echec).rejects.toThrow(/lecture des transactions : Airtable, table « Transactions » : réponse 503/);
    await expect(echec).rejects.not.toThrow(JETON);
    const derniere = (await executions()).at(-1)!;
    expect(derniere.status).toBe('echec');
    expect(derniere.error_message).not.toContain(JETON);
    const { rows } = await base.query<{ m: string }>(`select montant_final::text as m from airtable_transactions where record_id = 'recTX00000000000'`);
    expect(rows[0]?.m).toBe('100.00');
  });

  it('sans jeton Airtable, l’exécution est ouverte puis terminée en échec, avec le nom de la variable', async () => {
    await expect(
      executerCollecteAirtable({
        depotCollectes: creerDepotCollectesPglite(base, () => new Date('2026-12-09T10:00:00Z')),
        creerDepot: () => creerDepotAirtablePglite(base, () => new Date('2026-12-09T10:00:00Z')),
        lireJeton: () => {
          throw new Error('variable d’environnement AIRTABLE_TOKEN absente ou vide');
        },
        fetch: source().fetch,
      }),
    ).rejects.toThrow(/lecture du jeton : variable d’environnement AIRTABLE_TOKEN absente/);
    expect((await executions())[0]).toMatchObject({ status: 'echec' });
  });
});
