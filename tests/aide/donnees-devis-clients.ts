import type { PGlite } from '@electric-sql/pglite';

/*
 * Jeu de données INVENTÉ pour les devis, les clients et les inscriptions (lot 5).
 * Aucun nom ni numéro réel : des identifiants techniques factices. Les colonnes
 * posées sont celles que la vraie collecte pose (src/lib/collecte/airtable/conversion.ts).
 */

export type DevisFactice = {
  record_id: string;
  statut: 'envoye' | 'signe' | null;
  cree_le: string | null;
  date_signature?: string | null;
  montant_final: string | null;
  commercial_record_id: string | null;
};

export async function insererDevis(base: PGlite, devis: DevisFactice[]): Promise<void> {
  for (const d of devis) {
    await base.query(
      `insert into airtable_devis (record_id, statut, cree_le, date_signature, montant_final, commercial_record_id)
       values ($1, $2, $3, $4, $5, $6)`,
      [d.record_id, d.statut, d.cree_le, d.date_signature ?? null, d.montant_final, d.commercial_record_id],
    );
  }
}

let compteurDevis = 0;
export function devis(statut: DevisFactice['statut'], cree_le: string, montant: string, commercial: string | null, date_signature: string | null = null): DevisFactice {
  compteurDevis++;
  return { record_id: `recDV${String(compteurDevis).padStart(11, '0')}`, statut, cree_le, date_signature, montant_final: montant, commercial_record_id: commercial };
}

export type ClientFactice = { record_id: string; total_inscriptions_2025: string | null; proprietaire_contact: string | null };
export type InscriptionFactice = { record_id: string; date_inscription: string | null; client_record_id: string | null; desinscrite: boolean };

export async function insererClients(base: PGlite, clients: ClientFactice[]): Promise<void> {
  for (const c of clients) {
    await base.query('insert into airtable_clients (record_id, total_inscriptions_2025, proprietaire_contact) values ($1, $2, $3)', [
      c.record_id,
      c.total_inscriptions_2025,
      c.proprietaire_contact,
    ]);
  }
}

export async function insererInscriptions(base: PGlite, inscriptions: InscriptionFactice[]): Promise<void> {
  for (const i of inscriptions) {
    await base.query('insert into airtable_inscriptions (record_id, date_inscription, client_record_id, desinscrite) values ($1, $2, $3, $4)', [
      i.record_id,
      i.date_inscription,
      i.client_record_id,
      i.desinscrite,
    ]);
  }
}

/** État de la règle de réinscription tel que la collecte l'écrit après lecture du schéma. */
export async function reglerRegleReinscription(base: PGlite, etat: 'ok' | 'en_attente', anneeReference: number | null, motif: string | null = null): Promise<void> {
  await base.query(
    `insert into regle_reinscription (id, etat, motif, annee_reference, lue_le) values (1, $1, $2, $3, '2026-12-11T08:00:00Z')
       on conflict (id) do update set etat = excluded.etat, motif = excluded.motif, annee_reference = excluded.annee_reference`,
    [etat, motif, anneeReference],
  );
}

export async function viderDevisClients(base: PGlite): Promise<void> {
  await base.exec('delete from airtable_devis; delete from airtable_inscriptions; delete from airtable_clients; delete from regle_reinscription;');
}
