import type { DepotCollectes, IssueCollecte } from '@/lib/collecte/depot';
import type { Source } from '@/lib/collecte/sources';

/** Dépôt en mémoire qui enregistre chaque appel, pour les tests. */
export class DepotMemoire implements DepotCollectes {
  readonly ouvertures: Source[] = [];
  readonly terminaisons: { id: number; issue: IssueCollecte }[] = [];
  echecOuverture: Error | null = null;
  echecTerminaison: Error | null = null;
  private prochainId = 1;

  async ouvrirExecution(source: Source): Promise<number> {
    if (this.echecOuverture) throw this.echecOuverture;
    this.ouvertures.push(source);
    return this.prochainId++;
  }

  async terminerExecution(id: number, issue: IssueCollecte): Promise<void> {
    if (this.echecTerminaison) throw this.echecTerminaison;
    this.terminaisons.push({ id, issue });
  }

  async dernieresReussites() {
    return [];
  }
}
