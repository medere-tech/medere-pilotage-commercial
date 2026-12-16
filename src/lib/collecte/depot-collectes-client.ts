import type { SupabaseClient } from '@supabase/supabase-js';

import type { DepotCollectes, DerniereReussite, IssueCollecte, ModeCollecte, OuvertureCollecte, TypeExecution } from './depot.ts';
import type { SourceJournal } from './sources.ts';

/**
 * `collect_runs` via les fonctions SQL `ouvrir_collecte` et `terminer_collecte`
 * (heures prises par la base), par un client Supabase injecté. Sans `server-only` :
 * utilisable par les scripts manuels ; la route passe par depot-supabase.ts.
 */
export function creerDepotCollectesDepuisClient(client: SupabaseClient): DepotCollectes {

  return {
    async ouvrirExecution(source: SourceJournal, mode?: ModeCollecte): Promise<number> {
      const { data, error } = await client.rpc('ouvrir_collecte', { p_source: source, p_mode: mode ?? null });
      if (error) throw new Error(`ouvrir_collecte(${source}) : ${error.message}`);
      if (typeof data !== 'number') throw new Error(`ouvrir_collecte(${source}) : identifiant d’exécution absent`);
      return data;
    },

    async ouvrirOuReporter(source: SourceJournal, mode: ModeCollecte, type: TypeExecution): Promise<OuvertureCollecte> {
      const { data, error } = await client.rpc('ouvrir_ou_reporter_collecte', { p_source: source, p_mode: mode, p_type: type });
      if (error) throw new Error(`ouvrir_ou_reporter_collecte(${source}, ${type}) : ${error.message}`);
      return lireOuverture(data, source);
    },

    async battre(id: number): Promise<void> {
      const { error } = await client.rpc('battre_collecte', { p_id: id });
      if (error) throw new Error(`battre_collecte(${id}) : ${error.message}`);
    },

    async terminerExecution(id: number, issue: IssueCollecte): Promise<void> {
      const { error } = await client.rpc('terminer_collecte', {
        p_id: id,
        p_statut: issue.statut,
        p_lignes: issue.statut === 'succes' ? issue.lignes : null,
        p_message: issue.statut === 'succes' ? null : issue.message,
        p_avertissement: issue.statut === 'succes' ? (issue.avertissement ?? null) : null,
      });
      if (error) throw new Error(`terminer_collecte(${id}) : ${error.message}`);
    },

    async dernieresReussites(): Promise<DerniereReussite[]> {
      const { data, error } = await client.from('derniere_collecte_reussie').select('source, finished_at');
      if (error) throw new Error(`lecture de derniere_collecte_reussie : ${error.message}`);
      return (data ?? []).map((ligne: { source: string; finished_at: string }) => ({
        source: ligne.source,
        termineeLe: new Date(ligne.finished_at),
      }));
    },
  };
}

/** Ligne rendue par `ouvrir_ou_reporter_collecte` (table d'une ligne), validée. */
export function lireOuverture(data: unknown, source: string): OuvertureCollecte {
  const ligne = (Array.isArray(data) ? data[0] : data) as { execution_id?: unknown; reportee?: unknown; motif?: unknown } | undefined;
  const id = typeof ligne?.execution_id === 'string' ? Number(ligne.execution_id) : ligne?.execution_id;
  if (typeof id !== 'number' || !Number.isInteger(id) || typeof ligne?.reportee !== 'boolean') {
    throw new Error(`ouvrir_ou_reporter_collecte(${source}) : réponse inattendue`);
  }
  if (!ligne.reportee) return { statut: 'ouverte', id };
  if (typeof ligne.motif !== 'string') throw new Error(`ouvrir_ou_reporter_collecte(${source}) : collecte reportée sans motif`);
  return { statut: 'reportee', id, motif: ligne.motif };
}
