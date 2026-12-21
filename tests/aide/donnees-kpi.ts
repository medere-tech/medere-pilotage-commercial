import type { PGlite } from '@electric-sql/pglite';

/*
 * Jeu de données INVENTÉ pour les KPI du lot 6. Aucun nom ni numéro réel : des
 * identifiants techniques factices et des hachés factices (« h-… »). Les colonnes
 * posées sont celles que la vraie collecte pose (src/lib/collecte/airtable/conversion.ts).
 */

export type TransactionKpi = {
  date_ca: string;
  montant: string;
  deal_closer: string | null;
  type?: 'inscription' | 'desinscription' | 'devis';
  format?: string | null;
  specialite?: string | null;
  inscription?: string | null;
  desinscription?: string | null;
  cree_le?: string;
};

let compteur = 0;

/** Insère une transaction et rend son identifiant d'enregistrement. */
export async function transaction(base: PGlite, t: TransactionKpi): Promise<string> {
  compteur++;
  const id = `recKPI${String(compteur).padStart(11, '0')}`;
  await base.query(
    `insert into airtable_transactions (record_id, date_ca, montant_final, type, deal_closer, format, specialite,
                                        inscription_record_id, desinscription_record_id, cree_le)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      t.date_ca,
      t.montant,
      t.type ?? 'inscription',
      t.deal_closer,
      t.format ?? null,
      t.specialite ?? null,
      t.inscription ?? null,
      t.desinscription ?? null,
      t.cree_le ?? `${t.date_ca}T10:00:00Z`,
    ],
  );
  return id;
}

export async function inscription(base: PGlite, id: string, client: string | null, date = '2026-11-02', frais = '100.00'): Promise<void> {
  await base.query('insert into airtable_inscriptions (record_id, date_inscription, client_record_id, desinscrite, frais) values ($1, $2, $3, false, $4)', [
    id,
    date,
    client,
    frais,
  ]);
}

export async function desinscription(base: PGlite, id: string, inscriptionId: string | null): Promise<void> {
  await base.query('insert into airtable_desinscriptions (record_id, inscription_record_id) values ($1, $2)', [id, inscriptionId]);
}

/**
 * Lot 8 : `montantN1` (s'il est donné) pose une inscription datée de N-1 (15/06/2025 par
 * défaut), liée au client, avec ce montant en « Frais » : ce que pose la vraie collecte.
 */
export type ClientKpi = {
  id: string;
  montantN1?: string | null;
  dateN1?: string;
  proprietaire?: string | null;
  type?: string | null;
  telephone?: string | null;
  aircallAirtable?: string | null;
};

export async function client(base: PGlite, c: ClientKpi): Promise<void> {
  await base.query(
    `insert into airtable_clients (record_id, proprietaire_contact, type_client_2026, telephone_hache, dernier_appel_aircall)
     values ($1, $2, $3, $4, $5)`,
    [c.id, c.proprietaire ?? null, c.type ?? null, c.telephone ?? null, c.aircallAirtable ?? null],
  );
  if (c.montantN1 !== undefined && c.montantN1 !== null) await inscription(base, `recN1${c.id.slice(3)}`, c.id, c.dateN1 ?? '2025-06-15', c.montantN1);
}

export async function regleLiensClients(base: PGlite, etat: 'ok' | 'en_attente', motif: string | null = null): Promise<void> {
  await base.query(
    `insert into regle_liens_clients (id, etat, motif, lue_le) values (1, $1, $2, '2026-12-15T08:00:00Z')
       on conflict (id) do update set etat = excluded.etat, motif = excluded.motif`,
    [etat, motif],
  );
}

export async function viderKpi(base: PGlite): Promise<void> {
  await base.exec(`
    delete from airtable_transactions; delete from airtable_commerciaux; delete from airtable_inscriptions;
    delete from airtable_desinscriptions; delete from airtable_clients; delete from regle_reinscription;
    delete from regle_liens_clients; delete from flunter_calls; delete from flunter_utilisateurs;
    delete from aircall_calls; delete from aircall_utilisateurs; delete from hubspot_aircall_calls;
  `);
}
