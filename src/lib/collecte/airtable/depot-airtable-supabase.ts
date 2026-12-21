import 'server-only';

import { lireEnvironnementServeur } from '@/lib/env/serveur';
import { creerClientSupabaseServeur } from '@/lib/supabase/serveur';

import type { DepotAirtable, TableBrute } from './depot-airtable';
import type { RegleLiensClients } from './regle-liens-clients';
import type { RegleReinscription } from './regle-reinscription';

/** Taille des lots d'upsert : une reprise complète (~8 000 transactions) tient en une vingtaine de requêtes. */
const TAILLE_LOT = 500;

/** Écritures de la collecte Airtable par l'API Supabase, avec la clé secrète du serveur. */
export function creerDepotAirtableSupabase(): DepotAirtable {
  const client = creerClientSupabaseServeur(lireEnvironnementServeur(process.env));

  return {
    async repriseCompleteDue() {
      const { data, error } = await client.rpc('reprise_complete_due', { p_source: 'airtable' });
      if (error) throw new Error(`reprise_complete_due(airtable) : ${error.message}`);
      if (typeof data !== 'boolean') throw new Error('reprise_complete_due(airtable) : réponse non booléenne');
      return data;
    },

    async filigrane() {
      const { data, error } = await client.rpc('filigrane_transactions');
      if (error) throw new Error(`filigrane_transactions : ${error.message}`);
      return typeof data === 'string' ? new Date(data).toISOString() : null;
    },

    async enregistrer(table: TableBrute, lignes: readonly object[]) {
      const collected_at = new Date().toISOString();
      for (let debut = 0; debut < lignes.length; debut += TAILLE_LOT) {
        const lot = lignes.slice(debut, debut + TAILLE_LOT).map((ligne) => ({ ...ligne, collected_at }));
        const { error } = await client.from(table).upsert(lot, { onConflict: 'record_id' });
        if (error) throw new Error(`upsert ${table}, lignes ${debut + 1} à ${debut + lot.length} : ${error.message}`);
      }
    },

    async rapprocher(table: TableBrute, ids: readonly string[]) {
      const { data, error } = await client.rpc('rapprocher_ids', { p_table: table, p_ids: [...ids] });
      if (error) throw new Error(error.message);
      if (typeof data !== 'number') throw new Error(`rapprocher_ids(${table}) : nombre de suppressions absent`);
      return data;
    },

    async rapprocherInscriptions(ids: readonly string[], anneeMin: number) {
      const { data, error } = await client.rpc('rapprocher_inscriptions', { p_ids: [...ids], p_annee_min: anneeMin });
      if (error) throw new Error(`rapprocher_inscriptions (années ≥ ${anneeMin}) : ${error.message}`);
      if (typeof data !== 'number') throw new Error(`rapprocher_inscriptions (années ≥ ${anneeMin}) : nombre de suppressions absent`);
      return data;
    },

    async enregistrerRegleReinscription(regle: RegleReinscription, lueLe: Date) {
      // Lot 8 : la règle ne porte plus d'année (N vient de la date du jour à Paris, en SQL).
      const ligne = { id: 1, etat: regle.etat, motif: regle.etat === 'ok' ? null : regle.motif, lue_le: lueLe.toISOString() };
      const { error } = await client.from('regle_reinscription').upsert(ligne, { onConflict: 'id' });
      if (error) throw new Error(`upsert regle_reinscription : ${error.message}`);
    },

    async enregistrerRegleLiensClients(regle: RegleLiensClients, lueLe: Date) {
      const ligne = { id: 1, etat: regle.etat, motif: regle.etat === 'ok' ? null : regle.motif, lue_le: lueLe.toISOString() };
      const { error } = await client.from('regle_liens_clients').upsert(ligne, { onConflict: 'id' });
      if (error) throw new Error(`upsert regle_liens_clients : ${error.message}`);
    },
  };
}
