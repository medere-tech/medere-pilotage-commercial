/** Tables brutes alimentées par la collecte Airtable du lot 2. */
export type TableBrute = 'airtable_commerciaux' | 'airtable_transactions' | 'airtable_devis';

/**
 * Écritures de la collecte Airtable dans la base du projet (seule base qui reçoit
 * des écritures, CLAUDE.md). Implémentation réelle : `depot-airtable-supabase.ts`.
 */
export interface DepotAirtable {
  /** Vrai si la reprise complète de la nuit n'a pas encore réussi (fonction SQL `reprise_complete_due`). */
  repriseCompleteDue(): Promise<boolean>;
  /** Plus récente « Dernière modification » collectée (ISO), ou null. */
  filigrane(): Promise<string | null>;
  /** Upsert par identifiant d'enregistrement (idempotent). */
  enregistrer(table: TableBrute, lignes: readonly object[]): Promise<void>;
  /** Supprime ce que la lecture complète n'a pas rendu ; la base refuse une suppression massive. */
  rapprocher(table: TableBrute, ids: readonly string[]): Promise<number>;
}
