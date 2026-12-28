import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import { lireControle, type DepotControleBrief } from './controle-brief';

/** Accès du contrôle du brief à ses fonctions SQL (lot 9.5). L'heure est celle de la base, comme pour pg_cron. */
export function creerDepotControleBriefSupabase(): DepotControleBrief {
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));

  async function rpc(fonction: string, parametres: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await client.rpc(fonction, parametres);
    if (error) throw new Error(`${fonction} : ${error.message}`);
    return data;
  }

  return {
    async controler(configure) {
      return lireControle(await rpc('controler_brief', { p_configure: configure }));
    },
    async marquer(id, statut, erreur) {
      await rpc('marquer_controle_brief', { p_id: id, p_statut: statut, p_erreur: erreur });
    },
  };
}
