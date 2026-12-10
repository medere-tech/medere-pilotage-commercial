import type { PGlite } from '@electric-sql/pglite';

/*
 * Jeu de données INVENTÉ pour les tests du CA. Aucun nom réel : les commerciaux
 * s'appellent « Commercial A », « Commercial B »… Les champs posés sont ceux que
 * la vraie collecte pose (src/lib/collecte/airtable/conversion.ts), rien de plus.
 */
export type CommercialFactice = {
  record_id: string;
  hubspot_name: string | null;
  perimetre: 'equipe' | 'equipe_ca_seulement' | 'freelance' | 'hors_dashboard' | null;
};

export type TransactionFactice = {
  record_id: string;
  date_ca: string | null;
  montant_final: string | null;
  type?: 'inscription' | 'desinscription' | 'devis' | null;
  deal_closer: string | null;
};

export const COMMERCIAUX: CommercialFactice[] = [
  { record_id: 'recCOMMERCIALA01', hubspot_name: 'Commercial A', perimetre: 'equipe' },
  { record_id: 'recCOMMERCIALB01', hubspot_name: 'Commercial B', perimetre: 'equipe' },
  { record_id: 'recCOMMERCIALC01', hubspot_name: 'Commercial C', perimetre: 'equipe_ca_seulement' },
  { record_id: 'recCOMMERCIALF01', hubspot_name: 'Freelance F', perimetre: 'freelance' },
  { record_id: 'recCOMMERCIALH01', hubspot_name: 'Hors H', perimetre: 'hors_dashboard' },
  { record_id: 'recCOMMERCIALV01', hubspot_name: 'Sans Perimetre V', perimetre: null },
];

export async function viderDonneesCa(base: PGlite): Promise<void> {
  await base.exec('delete from airtable_transactions; delete from airtable_commerciaux;');
}

export async function insererCommerciaux(base: PGlite, commerciaux: CommercialFactice[] = COMMERCIAUX): Promise<void> {
  for (const c of commerciaux) {
    await base.query(
      `insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre) values ($1, $2, 'actif', $3)`,
      [c.record_id, c.hubspot_name, c.perimetre],
    );
  }
}

export async function insererTransactions(base: PGlite, transactions: TransactionFactice[]): Promise<void> {
  for (const t of transactions) {
    await base.query(
      `insert into airtable_transactions (record_id, date_ca, montant_final, type, deal_closer) values ($1, $2, $3, $4, $5)`,
      [t.record_id, t.date_ca, t.montant_final, t.type ?? 'inscription', t.deal_closer],
    );
  }
}

let compteur = 0;
/** Une transaction factice ; l'identifiant est unique dans le processus de test. */
export function tx(date_ca: string | null, montant_final: string | null, deal_closer: string | null, type: TransactionFactice['type'] = 'inscription'): TransactionFactice {
  compteur++;
  return { record_id: `recTX${String(compteur).padStart(11, '0')}`, date_ca, montant_final, deal_closer, type };
}
