import type { SourceJournal } from './sources';

/** Collecte incrémentale (horaire) ou reprise complète (nocturne), ADR-003. */
export type ModeCollecte = 'incrementale' | 'complete';

/**
 * Type d'exécution (correctif 6 bis) : « horaire » = route de collecte (Vercel coupe à
 * 300 s) ; « reprise » = script manuel, long, qui prolonge son verrou par un battement.
 */
export type TypeExecution = 'horaire' | 'reprise';

/** Ouverture d'une exécution, ou collecte horaire reportée pendant une reprise vivante (motif au journal). */
export type OuvertureCollecte = { statut: 'ouverte'; id: number } | { statut: 'reportee'; id: number; motif: string };

export type IssueCollecte =
  | { statut: 'succes'; lignes: number; avertissement?: string | null }
  | { statut: 'echec'; message: string }
  /** Source pas branchée (clé absente) : ce n'est PAS une collecte réussie (lot 3). */
  | { statut: 'non_configuree'; message: string };

export type DerniereReussite = { source: string; termineeLe: Date };

/** Accès à `collect_runs`. L'implémentation réelle est `depot-supabase.ts`. */
export interface DepotCollectes {
  ouvrirExecution(source: SourceJournal, mode?: ModeCollecte): Promise<number>;
  /** Fonction SQL `ouvrir_ou_reporter_collecte` : même verrou, report d'une collecte horaire pendant une reprise. */
  ouvrirOuReporter(source: SourceJournal, mode: ModeCollecte, type: TypeExecution): Promise<OuvertureCollecte>;
  /** Fonction SQL `battre_collecte` : signe de vie d'une exécution en cours ; échoue si elle est déjà terminée. */
  battre(id: number): Promise<void>;
  terminerExecution(id: number, issue: IssueCollecte): Promise<void>;
  dernieresReussites(): Promise<DerniereReussite[]>;
}
