import type { DepotCollectes, IssueCollecte, ModeCollecte, OuvertureCollecte, TypeExecution } from '@/lib/collecte/depot';
import type { SourceJournal } from '@/lib/collecte/sources';

/** Dépôt en mémoire qui enregistre chaque appel, pour les tests. */
export class DepotMemoire implements DepotCollectes {
  readonly ouvertures: SourceJournal[] = [];
  /** Type déclaré à chaque ouverture par ouvrirOuReporter (correctif 6 bis). */
  readonly typesOuverts: TypeExecution[] = [];
  readonly modes: (ModeCollecte | undefined)[] = [];
  readonly terminaisons: { id: number; issue: IssueCollecte }[] = [];
  echecOuverture: Error | null = null;
  echecTerminaison: Error | null = null;
  private prochainId = 1;

  async ouvrirExecution(source: SourceJournal, mode?: ModeCollecte): Promise<number> {
    if (this.echecOuverture) throw this.echecOuverture;
    this.ouvertures.push(source);
    this.modes.push(mode);
    return this.prochainId++;
  }

  async ouvrirOuReporter(source: SourceJournal, mode: ModeCollecte, type: TypeExecution): Promise<OuvertureCollecte> {
    this.typesOuverts.push(type);
    return { statut: 'ouverte', id: await this.ouvrirExecution(source, mode) };
  }

  readonly battements: number[] = [];
  async battre(id: number): Promise<void> {
    this.battements.push(id);
  }

  async terminerExecution(id: number, issue: IssueCollecte): Promise<void> {
    if (this.echecTerminaison) throw this.echecTerminaison;
    this.terminaisons.push({ id, issue });
  }

  async dernieresReussites() {
    return [];
  }
}
