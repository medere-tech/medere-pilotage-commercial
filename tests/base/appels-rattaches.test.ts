import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { appliquerMigration, creerBaseMigree, fichiersMigrations } from '../aide/base-test';
import {
  appelAircall,
  appelFlunter,
  insererCommerciauxAppels,
  insererUtilisateursAircall,
  utilisateurAircall,
  utilisateurFlunter,
  viderAppels,
} from '../aide/donnees-appels';
import { reglerRegleReinscription } from '../aide/donnees-devis-clients';
import { client, viderKpi } from '../aide/donnees-kpi';

/*
 * C25 (décision de Déthié du 16/12/2026, ADR-006 au titre de la minimisation) : les
 * appels d'un utilisateur Aircall ou Flunter qui ne correspond à aucun commercial actif
 * de la table Commerciaux — et les appels sans utilisateur — sont ignorés partout : pas
 * stockés à la collecte, absents de tous les indicateurs (C23 compris), supprimés de la
 * base par la migration. Même règle pour l'historique Aircall repris de HubSpot, par
 * hubspot_id. Rapprochement : ADR-005 (email sans casse ni espaces, unique parmi les actifs).
 * Données inventées : adresses « …adresse-factice », hachés « h-… ».
 */

const MIGRATION = fichiersMigrations().find((f) => f.endsWith('_appels_rattaches.sql'));

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderAppels(base);
  await insererCommerciauxAppels(base);
});

async function rattachables(utilisateurs: { cle: string; email: string | null }[]): Promise<string[]> {
  const { rows } = await base.query<{ cle: string }>('select cle from utilisateurs_rattachables($1::jsonb) order by cle', [JSON.stringify(utilisateurs)]);
  return rows.map((r) => r.cle);
}

describe('C25 : utilisateurs_rattachables, la seule règle de tri des utilisateurs à la collecte', () => {
  it('garde un utilisateur dont l’email est celui d’un commercial actif, sans tenir compte de la casse ni des espaces', async () => {
    expect(await rattachables([{ cle: 'u-1', email: '  Commercial.A.Adresse-Factice ' }, { cle: 'u-2', email: 'freelance.f.adresse-factice' }])).toEqual(['u-1', 'u-2']);
  });

  it('écarte un email inconnu, un email vide, un ancien commercial et un email partagé par deux actifs', async () => {
    await base.query(`update airtable_commerciaux set email = 'commercial.a.adresse-factice' where record_id = 'recCOMMERCIALB01'`);
    expect(
      await rattachables([
        { cle: 'u-inconnu', email: 'inconnu.adresse-factice' },
        { cle: 'u-vide', email: null },
        { cle: 'u-blanc', email: '  ' },
        { cle: 'u-ancien', email: 'ancien.z.adresse-factice' },
        { cle: 'u-partage', email: 'commercial.a.adresse-factice' },
        { cle: 'u-c', email: 'commercial.c.adresse-factice' },
      ]),
    ).toEqual(['u-c']);
  });

  it('un commercial « Hors dashboard » ou « CA seulement » reste un commercial actif : ses appels sont gardés', async () => {
    expect(await rattachables([{ cle: 'u-h', email: 'hors.h.adresse-factice' }, { cle: 'u-c', email: 'commercial.c.adresse-factice' }])).toEqual(['u-c', 'u-h']);
  });

  it('historique HubSpot : proprietaires_rattachables garde un hubspot_id unique parmi les actifs (espaces autour ignorés), rien d’autre', async () => {
    const { rows } = await base.query<{ p: string }>(
      `select p from proprietaires_rattachables(array['9000001', ' 9000002 ', '9000009', '8888888', '']) p order by p`,
    );
    expect(rows.map((r) => r.p)).toEqual([' 9000002 ', '9000001']); // espaces autour ignorés au rapprochement
  });
});

describe('C25 : C23 ne voit jamais l’appel d’un utilisateur sans commercial', () => {
  beforeEach(async () => {
    await viderKpi(base);
    await insererCommerciauxAppels(base);
    await reglerRegleReinscription(base, 'ok', 2025);
    await insererUtilisateursAircall(base);
    await utilisateurFlunter(base, 'fu-A', 'commercial.a.adresse-factice');
    await utilisateurFlunter(base, 'fu-X', 'inconnu.x.adresse-factice');
    // Couverture : les deux sources en base depuis 200 jours, par un commercial actif.
    await appelAircall(base, { utilisateur: '501', debut: '2026-05-01T09:00:00Z', numero: 'h-couverture-1' });
    await appelFlunter(base, { utilisateur: 'fu-A', debut: '2026-05-01T09:00:00Z', duree: 10, numero: 'h-couverture-2' });
  });

  it('client appelé seulement par un utilisateur sans commercial (Flunter, Aircall, sans utilisateur) : « jamais appelé »', async () => {
    await client(base, { id: 'recCLIENTC25001', total2025: '100.00', proprietaire: 'Commercial A', telephone: 'h-1' });
    await client(base, { id: 'recCLIENTC25002', total2025: '100.00', proprietaire: 'Commercial A', telephone: 'h-2' });
    await appelFlunter(base, { utilisateur: 'fu-X', debut: '2026-12-10T09:00:00Z', duree: 40, numero: 'h-1' });
    await utilisateurAircall(base, '999', 'inconnu.adresse-factice');
    await appelAircall(base, { utilisateur: '999', debut: '2026-12-11T09:00:00Z', numero: 'h-1' });
    await appelAircall(base, { utilisateur: null, debut: '2026-12-12T09:00:00Z', numero: 'h-1' });
    await appelAircall(base, { utilisateur: '501', debut: '2026-12-12T09:00:00Z', numero: 'h-2' });
    const { rows } = await base.query<{ nb_appeles: number; nb_jamais_appeles: number }>(
      `select nb_appeles, nb_jamais_appeles from clients_non_appeles('2026-12-15T10:00:00Z') where bloc = 'equipe' and ligne = 'commercial' and commercial_record_id = 'recCOMMERCIALA01'`,
    );
    expect(rows).toEqual([{ nb_appeles: 1, nb_jamais_appeles: 1 }]);
  });
});

describe('C25 : la migration supprime les appels déjà en base sans commercial actif', () => {
  async function baseAvant(): Promise<PGlite> {
    if (!MIGRATION) throw new Error('migration C25 (_appels_rattaches.sql) absente');
    return creerBaseMigree({ avant: MIGRATION });
  }

  async function compte(b: PGlite, table: string): Promise<number> {
    const { rows } = await b.query<{ n: number }>(`select count(*)::int n from ${table}`);
    return rows[0]!.n;
  }

  it('supprime appels et utilisateurs sans correspondance, appels sans utilisateur, historique HubSpot sans propriétaire actif ; garde le reste', async () => {
    const ancienne = await baseAvant();
    try {
      await insererCommerciauxAppels(ancienne);
      await ancienne.exec(`
        insert into aircall_utilisateurs (aircall_user_id, email) values
          ('501', 'Commercial.A.Adresse-Factice'), ('505', 'hors.h.adresse-factice'), ('509', 'ancien.z.adresse-factice'), ('999', 'inconnu.adresse-factice'), ('998', null);
        insert into aircall_calls (call_id, aircall_user_id, direction, started_at) values
          ('a1', '501', 'outbound', '2026-12-08T09:00:00Z'), ('a2', '501', 'inbound', '2026-12-08T09:01:00Z'),
          ('a3', '505', 'outbound', '2026-12-08T09:02:00Z'), ('a4', '509', 'outbound', '2026-12-08T09:03:00Z'),
          ('a5', '999', 'outbound', '2026-12-08T09:04:00Z'), ('a6', '998', 'outbound', '2026-12-08T09:05:00Z'),
          ('a7', null, 'outbound', '2026-12-08T09:06:00Z'), ('a8', '777', 'outbound', '2026-12-08T09:07:00Z');
        insert into flunter_utilisateurs (uuid, email) values ('fu-A', 'commercial.a.adresse-factice'), ('fu-X', 'inconnu.x.adresse-factice');
        insert into flunter_calls (uuid, flunter_user_uuid, est_entrant, statut_appel, duree_secondes, debut) values
          ('f1', 'fu-A', false, 7, 10, '2026-12-08T09:00:00Z'), ('f2', 'fu-X', false, 7, 10, '2026-12-08T09:01:00Z'),
          ('f3', 'fu-X', true, 7, 10, '2026-12-08T09:02:00Z'), ('f4', 'fu-inconnu', false, 7, 10, '2026-12-08T09:03:00Z');
        insert into hubspot_aircall_calls (hubspot_call_id, hubspot_owner_id, direction, started_at) values
          ('h1', '9000001', 'OUTBOUND', '2026-06-01T09:00:00Z'), ('h2', '9000009', 'OUTBOUND', '2026-06-01T09:01:00Z'),
          ('h3', null, 'OUTBOUND', '2026-06-01T09:02:00Z'), ('h4', ' 9000005 ', 'OUTBOUND', '2026-06-01T09:03:00Z');`);
      await appliquerMigration(ancienne, MIGRATION!);
      const ids = async (sql: string) => (await ancienne.query<{ id: string }>(sql)).rows.map((r) => r.id);
      expect(await ids('select call_id id from aircall_calls order by 1')).toEqual(['a1', 'a2', 'a3']);
      expect(await ids('select aircall_user_id id from aircall_utilisateurs order by 1')).toEqual(['501', '505']);
      expect(await ids('select uuid id from flunter_calls order by 1')).toEqual(['f1']);
      expect(await ids('select uuid id from flunter_utilisateurs order by 1')).toEqual(['fu-A']);
      expect(await ids('select hubspot_call_id id from hubspot_aircall_calls order by 1')).toEqual(['h1', 'h4']);
    } finally {
      await ancienne.close();
    }
  });

  it('garde-fou : sans aucun commercial actif en base (table jamais collectée), la migration ne supprime rien', async () => {
    const ancienne = await baseAvant();
    try {
      await ancienne.exec(`
        insert into aircall_calls (call_id, aircall_user_id, direction, started_at) values ('a1', '999', 'outbound', '2026-12-08T09:00:00Z');
        insert into flunter_calls (uuid, flunter_user_uuid, est_entrant, statut_appel, duree_secondes, debut) values ('f1', 'fu-X', false, 7, 10, '2026-12-08T09:00:00Z');`);
      await appliquerMigration(ancienne, MIGRATION!);
      expect([await compte(ancienne, 'aircall_calls'), await compte(ancienne, 'flunter_calls')]).toEqual([1, 1]);
    } finally {
      await ancienne.close();
    }
  });
});
