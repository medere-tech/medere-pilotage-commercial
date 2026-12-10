import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import type { DepotCollectes, DerniereReussite, IssueCollecte, ModeCollecte } from './depot';
import type { Source } from './sources';

/** `collect_runs` via les fonctions SQL `ouvrir_collecte` et `terminer_collecte` (heures prises par la base). */
export function creerDepotSupabase(): DepotCollectes {
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));

  return {
    async ouvrirExecution(source: Source, mode?: ModeCollecte): Promise<number> {
      const { data, error } = await client.rpc('ouvrir_collecte', { p_source: source, p_mode: mode ?? null });
      if (error) throw new Error(`ouvrir_collecte(${source}) : ${error.message}`);
      if (typeof data !== 'number') throw new Error(`ouvrir_collecte(${source}) : identifiant d’exécution absent`);
      return data;
    },

    async terminerExecution(id: number, issue: IssueCollecte): Promise<void> {
      const { error } = await client.rpc('terminer_collecte', {
        p_id: id,
        p_statut: issue.statut,
        p_lignes: issue.statut === 'succes' ? issue.lignes : null,
        p_message: issue.statut === 'echec' ? issue.message : null,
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
