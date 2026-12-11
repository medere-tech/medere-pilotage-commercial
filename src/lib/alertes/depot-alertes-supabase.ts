import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import type { AlerteAEnvoyer, DepotAlertes } from './depot-alertes';

/** Accès du moteur d'alertes aux fonctions SQL du lot 5, avec la clé secrète du serveur. */
export function creerDepotAlertesSupabase(): DepotAlertes {
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));

  async function rpc<T>(fonction: string, parametres: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(fonction, parametres);
    if (error) throw new Error(`${fonction} : ${error.message}`);
    return data as T;
  }

  return {
    async ouvrir(maintenant, slackConfigure) {
      const id = await rpc<number>('ouvrir_alertes', { p_maintenant: maintenant.toISOString(), p_slack_configure: slackConfigure });
      if (typeof id !== 'number') throw new Error('ouvrir_alertes : identifiant d’exécution absent');
      return id;
    },
    async evaluer(execution, maintenant) {
      const lignes = await rpc<{ bloquee: boolean; nb_creees: number; motifs: string[] }[]>('evaluer_alertes', {
        p_execution: execution,
        p_maintenant: maintenant.toISOString(),
      });
      const ligne = Array.isArray(lignes) ? lignes[0] : undefined;
      if (!ligne) throw new Error(`evaluer_alertes(${execution}) : réponse vide`);
      return { bloquee: ligne.bloquee, nbCreees: ligne.nb_creees, motifs: ligne.motifs ?? [] };
    },
    async aEnvoyer(maintenant) {
      const lignes = await rpc<AlerteAEnvoyer[]>('alertes_a_envoyer', { p_maintenant: maintenant.toISOString() });
      return (lignes ?? []).map((l) => ({ id: Number(l.id), regle: l.regle, cle: l.cle, commercial_record_id: l.commercial_record_id, valeurs: l.valeurs }));
    },
    async marquer(id, statut, erreur, maintenant) {
      await rpc('marquer_envoi', { p_id: id, p_statut: statut, p_erreur: erreur, p_maintenant: maintenant.toISOString() });
    },
    async terminer(execution, statut, message, nbEnvoyees, maintenant) {
      await rpc('terminer_alertes', {
        p_id: execution,
        p_statut: statut,
        p_message: message,
        p_nb_envoyees: nbEnvoyees,
        p_maintenant: maintenant.toISOString(),
      });
    },
  };
}
