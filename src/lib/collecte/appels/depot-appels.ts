import type { LigneAircall, UtilisateurAircall } from './aircall';
import type { LigneFlunter, UtilisateurFlunter } from './flunter';
import type { LigneHubspotAircall } from './hubspot-aircall';

/** Sources d'appels collectées chaque heure (lot 3). */
export type SourceAppels = 'flunter' | 'aircall';

/** Utilisateur Aircall ou Flunter lu par la collecte : clé technique et email (jamais affiché). */
export type UtilisateurAppels = { cle: string; email: string | null };

/**
 * Lectures et écritures de la collecte des appels dans la base du projet (seule
 * base qui reçoit des écritures, CLAUDE.md). Implémentation réelle :
 * `depot-appels-supabase.ts` ; en test et en recette : `tests/aide/depots-pglite.ts`.
 */
export interface DepotAppels {
  /** Vrai si la reprise complète de la nuit n'a pas encore réussi (fonction SQL `reprise_complete_due`). */
  repriseCompleteDue(source: SourceAppels): Promise<boolean>;
  /** Début de la dernière exécution réussie (fonction SQL `debut_derniere_reussite`), ou null. */
  debutDerniereReussite(source: SourceAppels): Promise<Date | null>;
  /** Message d'avertissement si la source rend brutalement moins d'appels que la base n'en connaît (ADR-001). */
  controleVolume(source: SourceAppels, debut: Date, fin: Date, rendus: number): Promise<string | null>;
  /** Upsert par uuid (idempotent). */
  enregistrerFlunter(utilisateurs: readonly UtilisateurFlunter[], appels: readonly LigneFlunter[]): Promise<void>;
  /** Upsert des utilisateurs (identifiant → email) puis des appels, par identifiant Aircall (idempotent). */
  enregistrerAircall(utilisateurs: readonly UtilisateurAircall[], appels: readonly LigneAircall[]): Promise<void>;
  /** Premier appel collecté par l'API Aircall (fonction SQL `bascule_aircall`), ou null. */
  basculeAircall(): Promise<Date | null>;
  /** Upsert de l'historique Aircall repris de HubSpot (D2), par identifiant d'appel HubSpot. */
  enregistrerHubspotAircall(appels: readonly LigneHubspotAircall[]): Promise<void>;
  /**
   * C25 : clés des seuls utilisateurs rattachés à un commercial actif (fonction SQL
   * `utilisateurs_rattachables`, ADR-005). Les autres ne sont jamais stockés.
   */
  utilisateursRattachables(utilisateurs: readonly UtilisateurAppels[]): Promise<Set<string>>;
  /** C25, historique HubSpot : propriétaires rattachés à un commercial actif (fonction SQL `proprietaires_rattachables`). */
  proprietairesRattachables(proprietaires: readonly string[]): Promise<Set<string>>;
}
