import type { PGlite } from '@electric-sql/pglite';

/** Fonctions SQL que les écrans appellent (src/lib/ca/lecteur.ts et src/lib/alertes/lecteur-pilotage.ts). */
export const FONCTIONS_ECRANS = [
  'ca_jour',
  'ca_semaine',
  'synthese_semaine',
  'etat_collectes',
  'anomalies_commerciaux',
  'activite_jour',
  'devis_jour',
  'comparaison_ca',
  'ca_mois',
  'synthese_mois',
  'ca_mois_par_jour',
  'historique_hebdo',
  'moyennes_activite_semaine',
  // Lot 5 (src/lib/alertes/lecteur-pilotage.ts)
  'devis_en_attente',
  'devis_en_attente_liste',
  'anomalies_devis',
  'signature_devis',
  'clients_a_reinscrire',
  'clients_a_reinscrire_liste',
  'journal_alertes',
  'executions_alertes',
  'reglages_alertes',
  // Lot 9.5 (src/lib/alertes/lecteur-pilotage.ts)
  'controles_brief_recents',
  // Lot 9.4b (src/lib/alertes/lecteur-pilotage.ts)
  'jours_ouvres',
  // Lot 6 (src/lib/kpi/lecteur-kpi.ts)
  'taux_desinscription',
  'ca_par_dimension',
  'jours_sans_vente',
  'variable_estime',
  'clients_non_appeles',
  'reglages_kpi',
  // Lot 8 (src/lib/kpi/lecteur-kpi.ts)
  'conversion_appels',
  // Lot 8 ter (src/lib/kpi/lecteur-kpi.ts)
  'historique_kpi',
  // Lot 7 (src/lib/reglages/depot-reglages.ts)
  'liste_reglages',
  'journal_reglages',
  'modifier_reglages',
  // Lot 9.4a (src/lib/reglages/depot-reglages.ts)
  'enregistrer_reglages_ecran',
  // Lot 8 bis (src/lib/absences/depot-absences.ts)
  'commerciaux_absences',
  'liste_absences',
  'ajouter_absence',
  'modifier_absence',
  'supprimer_absence',
  // Lot 9.1b (src/lib/aujourdhui/lecteur.ts, src/lib/journees/depot-journees.ts, src/lib/alertes/lecteur-pilotage.ts)
  'fraicheur_ecran',
  'avancement_equipe',
  'ca_jour_ouvre_precedent',
  'plus_long_trou_jour',
  'soir_week_end',
  'a_traiter',
  'ce_qui_va_bien',
  'constat_aujourdhui',
  'ordre_personnes',
  'nb_alertes_du_jour',
  'jours_ouvres_activite',
  'alertes_activite',
  'liste_journees_speciales',
  'ajouter_journee_speciale',
  'modifier_journee_speciale',
  'supprimer_journee_speciale',
  'devis_archives',
  'devis_archives_liste',
  // Lot 9.2b (src/lib/periodes/lecteur.ts, src/lib/objectifs/depot-objectifs.ts)
  'constat_periode',
  'constat_historique',
  'avancement_par_personne',
  'ca_semaine_par_jour',
  'courbe_mois',
  'rythme_appels_semaine',
  'historique_statistiques',
  'disponibilite_n1',
  'liste_objectifs',
  'objectif_equipe_mois',
  'enregistrer_objectif',
  'supprimer_objectif',
  // Lot 9.3.1b (src/lib/kpi/lecteur-kpi.ts)
  'bornes_periode',
  'ca_par_ligne',
  'ou_ca_decroche',
  'constat_vue_detaillee',
  'devis_par_anciennete',
  'parts_par_dimension',
  'clients_a_reinscrire_page',
  // Lot 9.3.2b (src/lib/kpi/lecteur-kpi.ts)
  'fiche_commercial',
  // Lot 9.7a (src/lib/kpi/lecteur-kpi.ts)
  'fiche_detail',
  'devis_a_relancer_page',
  // Conformité à la maquette (src/lib/kpi/lecteur-kpi.ts)
  'parts_type_client',
  'appels_periode',
  // Lot 9.9 : objectif mensuel total
  'liste_objectifs_totaux',
  'avancement_total',
  'courbe_mois_avec_total',
  'historique_hebdo_total',
  // Lot 9.8 : CA total à côté du CA de l'équipe
  'comparaison_ca_avec_total',
  'ca_jour_precedent_avec_total',
  'historique_total',
] as const;

const NOM_PARAMETRE = /^p_[a-z_]+$/;

/**
 * Appel d'une fonction SQL comme le fait PostgREST pour `supabase.rpc(nom, args)` :
 * arguments nommés, résultat sérialisé en JSON par Postgres (`json_agg`), donc
 * les numeric arrivent en nombres JSON, les dates en « AAAA-MM-JJ » et les
 * timestamptz en ISO avec décalage, exactement comme en production.
 */
export async function rpcPglite(base: PGlite, fonction: string, args: Record<string, unknown> = {}): Promise<unknown[]> {
  if (!(FONCTIONS_ECRANS as readonly string[]).includes(fonction)) throw new Error(`rpc PGlite : fonction « ${fonction} » non autorisée`);
  const noms = Object.keys(args);
  for (const nom of noms) if (!NOM_PARAMETRE.test(nom)) throw new Error(`rpc PGlite : paramètre « ${nom} » invalide`);
  const liste = noms.map((nom, i) => `${nom} => $${i + 1}`).join(', ');
  const { rows } = await base.query<{ r: unknown[] }>(
    `select coalesce(json_agg(t), '[]'::json) as r from public.${fonction}(${liste}) t`,
    noms.map((nom) => args[nom] ?? null),
  );
  return rows[0]!.r;
}
