import type { RegleLiensClients } from './regle-liens-clients.ts';
import type { RegleReinscription } from './regle-reinscription.ts';

/** Tables brutes alimentées par la collecte Airtable (lot 2 ; clients et inscriptions au lot 5 ; désinscriptions au lot 6). */
export type TableBrute =
  | 'airtable_commerciaux'
  | 'airtable_transactions'
  | 'airtable_devis'
  | 'airtable_clients'
  | 'airtable_inscriptions'
  | 'airtable_desinscriptions';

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
  /**
   * Lot 8 : supprime les inscriptions non relues, dans la seule fenêtre lue (date nulle ou
   * année ≥ anneeMin) ; même refus d'une suppression massive (fonction SQL `rapprocher_inscriptions`).
   */
  rapprocherInscriptions(ids: readonly string[], anneeMin: number): Promise<number>;
  /** Inscrit la règle C17 telle que lue dans le schéma (table singleton regle_reinscription). */
  enregistrerRegleReinscription(regle: RegleReinscription, lueLe: Date): Promise<void>;
  /** Inscrit les liens transaction → client tels que vérifiés dans le schéma (table singleton regle_liens_clients, lot 6). */
  enregistrerRegleLiensClients(regle: RegleLiensClients, lueLe: Date): Promise<void>;
}
