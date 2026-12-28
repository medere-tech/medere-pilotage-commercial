/**
 * Nom court de chaque réglage à l'écran, dans la barre et dans l'historique : ceux de la maquette, et le même
 * style pour les réglages qu'elle ne montre pas. Un réglage absent d'ici garde le libellé de la base.
 */
export const LIBELLES: Record<string, string> = {
  objectif_equipe_hebdo: 'Objectif d’équipe par semaine',
  heure_brief_matin: 'Heure du brief du matin',
  heure_fin_brief_matin: 'Aucun brief à partir de',
  seuil_alerte_mercredi_pct: 'Équipe en retard le mercredi, % de l’objectif',
  heure_alerte_mercredi: 'Équipe en retard le mercredi, heure d’envoi',
  seuil_mi_mois_pct: 'Commercial en retard à mi-mois, % de son objectif',
  heure_limite_premier_appel: 'Premier appel tardif, heure limite',
  seuil_baisse_activite_pct: 'Activité du jour en baisse, % sous sa moyenne',
  jours_min_moyenne_activite: 'Activité du jour en baisse, jours nécessaires à la moyenne',
  seuil_baisse_n1_pct: 'Semaine en baisse face à l’an dernier, %',
  seuil_devis_jours: 'Devis non signé, jours',
  jours_sans_vente: 'Plusieurs jours sans vente, jours ouvrés',
  delai_expiration_envoi_heures: 'Une alerte non partie est abandonnée après',
  seuil_decroche_secondes: 'Durée minimale d’un appel décroché',
  seuil_clients_non_appeles_jours: 'Client à rappeler après',
  heure_debut_journee: 'Début de la journée de travail',
  heure_fin_journee: 'Fin de la journée de travail',
  seuil_devis_archive_jours: 'Devis archivé après',
  seuil_statut_retard_pct: '« Un peu en retard » à partir de',
  seuil_jour_decroche_pct: 'Jour qui décroche, sous',
  seuil_ecart_net_pct: 'Écart avec la moyenne de l’équipe à partir duquel on signale',
  min_contacts_ecart_net: 'Contacts nécessaires pour comparer une personne',
  min_devis_ecart_net: 'Devis nécessaires pour comparer une personne',
  seuil_hausse_ca_pct: 'Hausse du CA signalée dans « Ce qui va bien »',
  taux_variable_pct: 'Variable estimé, part du CA du mois',
  delai_maturite_desinscriptions_jours: 'Désinscriptions provisoires pendant',
  debut_couverture_n1: 'Ventes complètes à partir du',
  retard_collecte_heures: 'Source signalée en retard après',
};
