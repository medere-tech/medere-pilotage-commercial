import type { Source } from './sources';

export type IssueCollecte = { statut: 'succes'; lignes: number } | { statut: 'echec'; message: string };

export type DerniereReussite = { source: string; termineeLe: Date };

/** Accès à `collect_runs`. L'implémentation réelle est `depot-supabase.ts`. */
export interface DepotCollectes {
  ouvrirExecution(source: Source): Promise<number>;
  terminerExecution(id: number, issue: IssueCollecte): Promise<void>;
  dernieresReussites(): Promise<DerniereReussite[]>;
}
