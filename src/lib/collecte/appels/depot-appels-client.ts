import type { SupabaseClient } from '@supabase/supabase-js';

import type { AnomalieAppels, DepotAppels, SourceAppels } from './depot-appels.ts';

/** Taille des lots d'upsert : une reprise de 7 jours Flunter (~3 500 appels au plus relevés) tient en quelques requêtes. */
const TAILLE_LOT = 500;

/**
 * Écritures de la collecte des appels par un client Supabase (clé secrète du
 * serveur) ; heures prises par la base. Sans `server-only` : les scripts manuels
 * (reprises) l'utilisent aussi ; la route passe par depot-appels-supabase.ts.
 */
export function creerDepotAppelsDepuisClient(client: SupabaseClient): DepotAppels {

  async function upsert(table: string, cle: string, lignes: readonly object[]): Promise<void> {
    const collected_at = new Date().toISOString();
    for (let debut = 0; debut < lignes.length; debut += TAILLE_LOT) {
      const lot = lignes.slice(debut, debut + TAILLE_LOT).map((ligne) => ({ ...ligne, collected_at }));
      const { error } = await client.from(table).upsert(lot, { onConflict: cle });
      if (error) throw new Error(`upsert ${table}, lignes ${debut + 1} à ${debut + lot.length} : ${error.message}`);
    }
  }

  return {
    async repriseCompleteDue(source: SourceAppels) {
      const { data, error } = await client.rpc('reprise_complete_due', { p_source: source });
      if (error) throw new Error(`reprise_complete_due(${source}) : ${error.message}`);
      if (typeof data !== 'boolean') throw new Error(`reprise_complete_due(${source}) : réponse non booléenne`);
      return data;
    },
    async debutDerniereReussite(source: SourceAppels) {
      const { data, error } = await client.rpc('debut_derniere_reussite', { p_source: source });
      if (error) throw new Error(`debut_derniere_reussite(${source}) : ${error.message}`);
      return typeof data === 'string' ? new Date(data) : null;
    },
    async controleVolume(source: SourceAppels, debut: Date, fin: Date, rendus: number) {
      const { data, error } = await client.rpc('controle_volume_appels', {
        p_source: source,
        p_debut: debut.toISOString(),
        p_fin: fin.toISOString(),
        p_rendus: rendus,
      });
      if (error) throw new Error(`controle_volume_appels(${source}) : ${error.message}`);
      return typeof data === 'string' ? data : null;
    },
    async enregistrerFlunter(utilisateurs, appels) {
      await upsert('flunter_utilisateurs', 'uuid', utilisateurs);
      await upsert('flunter_calls', 'uuid', appels);
    },
    async enregistrerAircall(utilisateurs, appels) {
      await upsert('aircall_utilisateurs', 'aircall_user_id', utilisateurs);
      await upsert('aircall_calls', 'call_id', appels);
    },
    async basculeAircall() {
      const { data, error } = await client.rpc('bascule_aircall');
      if (error) throw new Error(`bascule_aircall : ${error.message}`);
      return typeof data === 'string' ? new Date(data) : null;
    },
    async enregistrerHubspotAircall(appels) {
      await upsert('hubspot_aircall_calls', 'hubspot_call_id', appels);
    },
    async anomalies() {
      const { data, error } = await client.rpc('anomalies_appels');
      if (error) throw new Error(`anomalies_appels : ${error.message}`);
      return (data ?? []) as AnomalieAppels[];
    },
  };
}
