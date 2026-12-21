import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciaux, viderDonneesCa } from '../aide/donnees-ca';
import {
  devis,
  insererClients,
  insererDevis,
  insererInscriptions,
  reglerRegleReinscription,
  viderDevisClients,
} from '../aide/donnees-devis-clients';

/*
 * Lot 5 : KPI de priorité 1 sur les devis et les clients, définis une fois en SQL.
 *   - devis en attente (statut Envoyé) : nombre, montant, ancienneté ;
 *   - C16 : taux de signature par cohorte de création et délai moyen ;
 *   - C17 (amendée au lot 8) : clients de N-1 pas encore réinscrits en N, N = année
 *     de la date du jour à Paris ; « client de N-1 » recalculé depuis les inscriptions.
 * Horloge simulée ; données inventées. Commerciaux : A, B (Équipe), C (Équipe - CA
 * seulement), F (Freelance), H (Hors dashboard), V (sans périmètre).
 */

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderDevisClients(base);
  await viderDonneesCa(base);
  await insererCommerciaux(base);
});

const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const C = 'recCOMMERCIALC01';
const F = 'recCOMMERCIALF01';
const H = 'recCOMMERCIALH01';

type LigneAttente = { bloc: string; ligne: string; commercial_record_id: string | null; nb_devis: number; montant: string; anciennete_moyenne_jours: string | null; anciennete_max_jours: number | null };

async function attente(maintenant: string): Promise<LigneAttente[]> {
  const { rows } = await base.query<LigneAttente>(
    `select bloc, ligne, commercial_record_id, nb_devis, montant::text, anciennete_moyenne_jours::text, anciennete_max_jours
       from devis_en_attente($1::timestamptz)`,
    [maintenant],
  );
  return rows;
}
const ligne = <T extends { bloc: string; ligne: string; commercial_record_id: string | null }>(lignes: T[], cle: string) =>
  lignes.find((l) => (l.ligne === 'commercial' ? l.commercial_record_id === cle : `${l.bloc}:total` === cle))!;

describe('devis en attente (statut Envoyé)', () => {
  it('compte nombre, montant et ancienneté par commercial et par bloc ; Équipe - CA seulement dans l’équipe', async () => {
    await insererDevis(base, [
      devis('envoye', '2026-12-01T09:00:00Z', '100.10', A),
      devis('envoye', '2026-12-08T09:00:00Z', '200.20', A),
      devis('signe', '2026-12-02T09:00:00Z', '999.00', A, '2026-12-03'),
      devis('envoye', '2026-12-10T09:00:00Z', '50.00', C),
      devis('envoye', '2026-12-05T09:00:00Z', '70.00', F),
      devis('envoye', '2026-12-05T09:00:00Z', '30.00', H),
      devis('envoye', '2026-12-05T09:00:00Z', '10.00', null),
    ]);
    const lignes = await attente('2026-12-11T09:30:00Z');
    expect(ligne(lignes, A)).toMatchObject({ nb_devis: 2, montant: '300.30', anciennete_moyenne_jours: '6.5', anciennete_max_jours: 10 });
    expect(ligne(lignes, C)).toMatchObject({ nb_devis: 1, montant: '50.00', anciennete_max_jours: 1 });
    expect(ligne(lignes, B)).toMatchObject({ nb_devis: 0, montant: '0.00', anciennete_moyenne_jours: null, anciennete_max_jours: null });
    expect(ligne(lignes, 'equipe:total')).toMatchObject({ nb_devis: 3, montant: '350.30' });
    expect(ligne(lignes, 'freelances:total')).toMatchObject({ nb_devis: 1, montant: '70.00' });
    // Hors dashboard et sans commercial : non attribué, jamais au hasard.
    expect(ligne(lignes, 'non_attribue:total')).toMatchObject({ nb_devis: 2, montant: '40.00' });
    expect(ligne(lignes, 'total:total')).toMatchObject({ nb_devis: 6, montant: '460.30' });
  });

  it('les devis sans statut ne sont comptés nulle part et vont dans les anomalies', async () => {
    await insererDevis(base, [devis(null, '2026-12-01T09:00:00Z', '500.00', A), devis('envoye', '2026-12-01T09:00:00Z', '1.00', A)]);
    const lignes = await attente('2026-12-11T09:30:00Z');
    expect(ligne(lignes, 'total:total')).toMatchObject({ nb_devis: 1, montant: '1.00' });
    const { rows } = await base.query<{ motif: string; nb: number }>('select motif, nb from anomalies_devis()');
    expect(rows).toContainEqual({ motif: 'sans_statut', nb: 1 });
  });

  it('ancienneté en jours entiers écoulés depuis la création (heure native, UTC)', async () => {
    await insererDevis(base, [devis('envoye', '2026-12-04T09:00:00Z', '1.00', A)]);
    expect(ligne(await attente('2026-12-11T08:59:00Z'), A).anciennete_max_jours).toBe(6);
    expect(ligne(await attente('2026-12-11T09:00:00Z'), A).anciennete_max_jours).toBe(7);
  });

  it('la liste détaillée ne rend que des identifiants techniques, montants et anciennetés, du plus ancien au plus récent', async () => {
    const vieux = devis('envoye', '2026-11-20T09:00:00Z', '10.00', A);
    const recent = devis('envoye', '2026-12-10T09:00:00Z', '20.00', B);
    await insererDevis(base, [recent, vieux]);
    const { rows } = await base.query<{ devis_record_id: string; anciennete_jours: number }>(
      `select devis_record_id, anciennete_jours from devis_en_attente_liste('2026-12-11T09:30:00Z'::timestamptz)`,
    );
    expect(rows.map((r) => r.devis_record_id)).toEqual([vieux.record_id, recent.record_id]);
    expect(rows[0]!.anciennete_jours).toBe(21);
  });
});

type LigneSignature = {
  bloc: string; ligne: string; commercial_record_id: string | null; debut: string; fin: string;
  nb_crees: number; nb_signes: number; taux_pct: string | null; delai_moyen_jours: string | null; nb_signes_sans_date: number;
};

async function signature(periode: string, jour: string, aujourdhui: string): Promise<LigneSignature[]> {
  const { rows } = await base.query<LigneSignature>(
    `select bloc, ligne, commercial_record_id, debut::text, fin::text, nb_crees, nb_signes, taux_pct::text,
            delai_moyen_jours::text, nb_signes_sans_date
       from signature_devis($1, $2::date, $3::date)`,
    [periode, jour, aujourdhui],
  );
  return rows;
}

describe('C16 : taux de signature par cohorte de création et délai moyen', () => {
  it('signés ÷ créés parmi les devis CRÉÉS dans la période (jour de Paris), délai en jours calendaires', async () => {
    await insererDevis(base, [
      // Créé le 01/11 à 00:30 à Paris (31/10 23:30 UTC) : dans la cohorte de novembre.
      devis('signe', '2026-10-31T23:30:00Z', '100.00', A, '2026-11-04'),
      devis('signe', '2026-11-10T10:00:00Z', '100.00', A, '2026-11-11'),
      devis('envoye', '2026-11-20T10:00:00Z', '100.00', A),
      // Créé le 30/11 à 23:30 UTC = 01/12 à Paris : hors de la cohorte de novembre.
      devis('signe', '2026-11-30T23:30:00Z', '100.00', A, '2026-12-01'),
      // Créé en octobre, signé en novembre : cohorte d'octobre, pas de novembre.
      devis('signe', '2026-10-15T10:00:00Z', '100.00', B, '2026-11-02'),
      // Sans statut : ni créé ni signé.
      devis(null, '2026-11-12T10:00:00Z', '100.00', B),
    ]);
    const lignes = await signature('mois', '2026-11-15', '2026-12-11');
    expect(ligne(lignes, A)).toMatchObject({ debut: '2026-11-01', fin: '2026-11-30', nb_crees: 3, nb_signes: 2, taux_pct: '66.7', delai_moyen_jours: '2.0' });
    expect(ligne(lignes, B)).toMatchObject({ nb_crees: 0, nb_signes: 0, taux_pct: null, delai_moyen_jours: null });
    expect(ligne(lignes, 'equipe:total')).toMatchObject({ nb_crees: 3, nb_signes: 2, taux_pct: '66.7' });
  });

  it('un signé sans date de signature compte dans le taux, pas dans le délai, et est compté à part', async () => {
    await insererDevis(base, [devis('signe', '2026-11-10T10:00:00Z', '1.00', A, null), devis('signe', '2026-11-10T10:00:00Z', '1.00', A, '2026-11-13')]);
    const lignes = await signature('mois', '2026-11-15', '2026-12-11');
    expect(ligne(lignes, A)).toMatchObject({ nb_crees: 2, nb_signes: 2, taux_pct: '100.0', delai_moyen_jours: '3.0', nb_signes_sans_date: 1 });
  });

  it('délai moyen arrondi à une décimale, demi vers le haut', async () => {
    // Délais 1, 1, 2, 2 → 1,5 ; et 1, 2 → 1,5 : on prend 1, 1, 1, 2 → 1,25 → 1,3.
    await insererDevis(base, [
      devis('signe', '2026-11-02T10:00:00Z', '1.00', A, '2026-11-03'),
      devis('signe', '2026-11-02T10:00:00Z', '1.00', A, '2026-11-03'),
      devis('signe', '2026-11-02T10:00:00Z', '1.00', A, '2026-11-03'),
      devis('signe', '2026-11-02T10:00:00Z', '1.00', A, '2026-11-04'),
    ]);
    expect(ligne(await signature('mois', '2026-11-15', '2026-12-11'), A).delai_moyen_jours).toBe('1.3');
  });

  it('semaine du lundi au dimanche, et 90 derniers jours aujourd’hui compris', async () => {
    await insererDevis(base, [
      devis('envoye', '2026-12-07T10:00:00Z', '1.00', A),
      devis('envoye', '2026-12-13T22:00:00Z', '1.00', A), // dimanche 23:00 à Paris : dans la semaine
      devis('envoye', '2026-09-13T10:00:00Z', '1.00', A), // 89 jours avant le 11/12 : dans les 90 jours
      devis('envoye', '2026-09-12T10:00:00Z', '1.00', A), // 90 jours avant : hors
    ]);
    expect(ligne(await signature('semaine', '2026-12-09', '2026-12-11'), A)).toMatchObject({ debut: '2026-12-07', fin: '2026-12-13', nb_crees: 2 });
    // Le 13/12 est après « aujourd'hui » : hors des 90 jours.
    expect(ligne(await signature('90_jours', '2026-12-11', '2026-12-11'), A)).toMatchObject({ debut: '2026-09-13', fin: '2026-12-11', nb_crees: 2 });
  });

  it('refuse une période inconnue', async () => {
    await expect(signature('annee', '2026-12-11', '2026-12-11')).rejects.toThrow(/période inconnue/);
  });
});

type LigneClients = {
  disponible: boolean; motif: string | null; annee_reference: number | null; bloc: string | null; ligne: string | null;
  commercial_record_id: string | null; nb_clients: number; nb_reinscrits: number; nb_a_reinscrire: number; montant_reference: string | null;
};

async function clients(aujourdhui = '2026-12-11'): Promise<LigneClients[]> {
  const { rows } = await base.query<LigneClients>(
    `select disponible, motif, annee_reference, bloc, ligne, commercial_record_id, nb_clients, nb_reinscrits, nb_a_reinscrire, montant_reference::text
       from clients_a_reinscrire($1::date)`,
    [aujourdhui],
  );
  return rows;
}

async function liste(aujourdhui = '2026-12-11'): Promise<{ client_record_id: string; montant_reference: string }[]> {
  const { rows } = await base.query<{ client_record_id: string; montant_reference: string }>(
    'select client_record_id, montant_reference::text from clients_a_reinscrire_liste($1::date) order by client_record_id',
    [aujourdhui],
  );
  return rows;
}

describe('C17 : clients de N-1 pas encore réinscrits en N', () => {
  beforeEach(async () => {
    await reglerRegleReinscription(base, 'ok');
  });

  it('réinscrit = au moins une inscription de l’année suivante non désinscrite ; commercial par « Propriétaire du contact »', async () => {
    await insererClients(base, [
      { record_id: 'recCLIENT0000001', montant_n1: '300.00', proprietaire_contact: '  commercial   a ' }, // réinscrit
      { record_id: 'recCLIENT0000002', montant_n1: '300.00', proprietaire_contact: 'Commercial A' }, // réinscription désinscrite
      { record_id: 'recCLIENT0000003', montant_n1: '300.00', proprietaire_contact: 'Commercial A' }, // inscription 2025 seulement
      { record_id: 'recCLIENT0000004', montant_n1: '0.00', proprietaire_contact: 'Commercial A' }, // pas client 2025
      { record_id: 'recCLIENT0000005', montant_n1: '150.00', proprietaire_contact: 'Inconnu Z' }, // non rattaché
      { record_id: 'recCLIENT0000006', montant_n1: '150.00', proprietaire_contact: 'Freelance F' },
      { record_id: 'recCLIENT0000007', montant_n1: '150.00', proprietaire_contact: 'Hors H' }, // hors dashboard : non rattaché
    ]);
    await insererInscriptions(base, [
      { record_id: 'recINSCR00000001', date_inscription: '2026-01-02', client_record_id: 'recCLIENT0000001', desinscrite: false },
      { record_id: 'recINSCR00000002', date_inscription: '2026-03-02', client_record_id: 'recCLIENT0000002', desinscrite: true },
      { record_id: 'recINSCR00000003', date_inscription: '2025-12-31', client_record_id: 'recCLIENT0000003', desinscrite: false, frais: '0.00' },
      { record_id: 'recINSCR00000004', date_inscription: '2027-01-01', client_record_id: 'recCLIENT0000003', desinscrite: false },
    ]);
    const lignes = await clients();
    expect(lignes.every((l) => l.disponible && l.annee_reference === 2025)).toBe(true);
    expect(ligne(lignes as never, A)).toMatchObject({ nb_clients: 3, nb_reinscrits: 1, nb_a_reinscrire: 2, montant_reference: '600.00' });
    expect(ligne(lignes as never, F)).toMatchObject({ nb_clients: 1, nb_a_reinscrire: 1 });
    expect(ligne(lignes as never, 'non_rattache:total')).toMatchObject({ nb_clients: 2, nb_a_reinscrire: 2 });
    expect(ligne(lignes as never, 'total:total')).toMatchObject({ nb_clients: 6, nb_reinscrits: 1, nb_a_reinscrire: 5 });

    expect((await liste()).map((r) => r.client_record_id)).toEqual(['recCLIENT0000002', 'recCLIENT0000003', 'recCLIENT0000005', 'recCLIENT0000006', 'recCLIENT0000007']);
  });

  it('lot 8 : client de N-1 = somme des « Frais » des inscriptions datées de N-1 strictement positive, comme le rollup (désinscrites comprises, aucune condition sur le montant)', async () => {
    await insererClients(base, [
      { record_id: 'recCLIENT0000001', montant_n1: null, proprietaire_contact: 'Commercial A' },
      { record_id: 'recCLIENT0000002', montant_n1: null, proprietaire_contact: 'Commercial A' },
      { record_id: 'recCLIENT0000003', montant_n1: null, proprietaire_contact: 'Commercial A' },
      { record_id: 'recCLIENT0000004', montant_n1: null, proprietaire_contact: 'Commercial A' },
    ]);
    await insererInscriptions(base, [
      // Client 1 : deux inscriptions de 2025 (bornes du 1er janvier et du 31 décembre), l'une désinscrite : 120 + 30.
      { record_id: 'recINSCR00000011', date_inscription: '2025-01-01', client_record_id: 'recCLIENT0000001', desinscrite: false, frais: '120.00' },
      { record_id: 'recINSCR00000012', date_inscription: '2025-12-31', client_record_id: 'recCLIENT0000001', desinscrite: true, frais: '30.00' },
      // Client 2 : seulement 0 € en 2025 : pas client de N-1.
      { record_id: 'recINSCR00000021', date_inscription: '2025-05-05', client_record_id: 'recCLIENT0000002', desinscrite: false, frais: '0.00' },
      // Client 3 : inscriptions hors de 2025 (31/12/2024, 01/01/2026) : pas client de N-1.
      { record_id: 'recINSCR00000031', date_inscription: '2024-12-31', client_record_id: 'recCLIENT0000003', desinscrite: false, frais: '90.00' },
      { record_id: 'recINSCR00000032', date_inscription: '2026-01-01', client_record_id: 'recCLIENT0000003', desinscrite: false, frais: '90.00' },
      // Client 4 : 0,01 € suffit (strictement positif).
      { record_id: 'recINSCR00000041', date_inscription: '2025-07-01', client_record_id: 'recCLIENT0000004', desinscrite: false, frais: '0.01' },
      // Inscription 2025 sans client (lien vide ou multiple) : comptée pour personne.
      { record_id: 'recINSCR00000051', date_inscription: '2025-07-01', client_record_id: null, desinscrite: false, frais: '500.00' },
    ]);
    expect(await liste()).toEqual([
      { client_record_id: 'recCLIENT0000001', montant_reference: '150.00' },
      { client_record_id: 'recCLIENT0000004', montant_reference: '0.01' },
    ]);
  });

  it('lot 8 : l’année vient de la date du jour à Paris ; au 01/01/2027, clients 2026 face à 2027 (aucune année en dur)', async () => {
    await insererClients(base, [
      { record_id: 'recCLIENT0000001', montant_n1: '100.00', proprietaire_contact: 'Commercial A' }, // client 2025, réinscrit en 2026
      { record_id: 'recCLIENT0000002', montant_n1: null, proprietaire_contact: 'Commercial A' }, // client 2026 seulement
    ]);
    await insererInscriptions(base, [
      { record_id: 'recINSCR00000001', date_inscription: '2026-02-02', client_record_id: 'recCLIENT0000001', desinscrite: false, frais: '80.00' },
      { record_id: 'recINSCR00000002', date_inscription: '2026-12-31', client_record_id: 'recCLIENT0000002', desinscrite: false, frais: '40.00' },
      { record_id: 'recINSCR00000003', date_inscription: '2027-01-01', client_record_id: 'recCLIENT0000002', desinscrite: false, frais: '40.00' },
    ]);
    const decembre = await clients('2026-12-31');
    expect(decembre[0]).toMatchObject({ annee_reference: 2025 });
    expect(ligne(decembre as never, A)).toMatchObject({ nb_clients: 1, nb_reinscrits: 1, nb_a_reinscrire: 0, montant_reference: '0.00' });

    const janvier = await clients('2027-01-01');
    expect(janvier.every((l) => l.annee_reference === 2026)).toBe(true);
    expect(ligne(janvier as never, A)).toMatchObject({ nb_clients: 2, nb_reinscrits: 1, nb_a_reinscrire: 1, montant_reference: '80.00' });
    expect(await liste('2027-01-01')).toEqual([{ client_record_id: 'recCLIENT0000001', montant_reference: '80.00' }]);
  });

  it('un nom de propriétaire partagé par deux actifs n’est rattaché à aucun (jamais au hasard)', async () => {
    await base.query(`insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre) values ('recCOMMERCIALA02', 'COMMERCIAL A', 'actif', 'equipe')`);
    await insererClients(base, [{ record_id: 'recCLIENT0000001', montant_n1: '1.00', proprietaire_contact: 'Commercial A' }]);
    expect(ligne((await clients()) as never, 'non_rattache:total')).toMatchObject({ nb_clients: 1 });
  });

  it('règle en attente (lien ou filtre du rollup non vérifié) : aucune liste, motif rendu', async () => {
    await reglerRegleReinscription(base, 'en_attente', 'lien inscription ↔ désinscription absent du schéma');
    await insererClients(base, [{ record_id: 'recCLIENT0000001', montant_n1: '1.00', proprietaire_contact: 'Commercial A' }]);
    const lignes = await clients();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ disponible: false, motif: 'lien inscription ↔ désinscription absent du schéma', nb_clients: 0 });
    expect(await liste()).toHaveLength(0);
  });

  it('règle jamais lue : non disponible (fail-closed)', async () => {
    await base.exec('delete from regle_reinscription');
    const lignes = await clients();
    expect(lignes[0]).toMatchObject({ disponible: false });
  });
});
