import type { Source } from './sources';

/** Collecte incrémentale (horaire) ou reprise complète (nocturne), ADR-003. */
export type ModeCollecte = 'incrementale' | 'complete';

export type IssueCollecte =
  | { statut: 'succes'; lignes: number; avertissement?: string | null }
  | { statut: 'echec'; message: string };

export type DerniereReussite = { source: string; termineeLe: Date };

/** Accès à `collect_runs`. L'implémentation réelle est `depot-supabase.ts`. */
export interface DepotCollectes {
  ouvrirExecution(source: Source, mode?: ModeCollecte): Promise<number>;
  terminerExecution(id: number, issue: IssueCollecte): Promise<void>;
  dernieresReussites(): Promise<DerniereReussite[]>;
}
