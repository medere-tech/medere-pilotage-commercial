/** Une alerte ou un brief pris en charge pour l'envoi (fonction SQL alertes_a_envoyer). */
export type AlerteAEnvoyer = {
  id: number;
  regle: 'brief_matin' | 'equipe_mercredi' | 'baisse_n1' | 'devis_non_signe' | 'jours_sans_vente' | 'premier_appel_tardif' | 'activite_en_baisse' | 'objectif_mi_mois';
  cle: string;
  commercial_record_id: string | null;
  valeurs: Record<string, unknown>;
};

export type Evaluation = { bloquee: boolean; nbCreees: number; motifs: string[] };

/**
 * Accès du moteur d'alertes à la base (fonctions SQL de la migration du lot 5).
 * Implémentation réelle : `depot-alertes-supabase.ts` ; dans les tests, PGlite.
 */
export interface DepotAlertes {
  /** `slackConfigure` : inscrit à l'exécution ; sans Slack, rien de ce qu'elle évalue ne partira (C19). */
  ouvrir(maintenant: Date, slackConfigure: boolean): Promise<number>;
  evaluer(execution: number, maintenant: Date): Promise<Evaluation>;
  aEnvoyer(maintenant: Date): Promise<AlerteAEnvoyer[]>;
  marquer(id: number, statut: 'envoye' | 'echec', erreur: string | null, maintenant: Date): Promise<void>;
  terminer(execution: number, statut: 'succes' | 'echec', message: string | null, nbEnvoyees: number, maintenant: Date): Promise<void>;
}
