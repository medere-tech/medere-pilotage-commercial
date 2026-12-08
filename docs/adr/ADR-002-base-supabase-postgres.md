# ADR-002 — Base de données : Postgres sur Supabase plutôt que Firestore

- Statut : accepté (03/12/2026) — budget à valider par Harry (Q14)

## Contexte

Les autres projets Médéré utilisent Firestore (quiz commerciaux, prospection). Ce projet est
différent : c'est un outil d'**analyse**. Il faut regrouper des dizaines de milliers d'appels par
commercial et par jour, joindre appels, transactions et commerciaux, calculer des comparaisons à date
équivalente sur 12 mois et N-1, et dédoublonner deux sources d'appels.

## Options

| Critère | Firestore | Postgres (Supabase) |
|---|---|---|
| Regrouper, sommer, joindre, comparer des périodes | Pas de jointure ; agrégats limités ; il faudrait précalculer chaque indicateur dans le code | SQL natif : `GROUP BY`, fonctions de fenêtre, `date_trunc`, fuseau horaire |
| Une seule définition de chaque indicateur | Dispersée dans le code de précalcul | Une vue SQL par indicateur, testable |
| Coût d'un écran qui relit des milliers de lignes | Facturé à la lecture de document | Pas de facturation à la ligne lue |
| Collecte idempotente | Possible, par ID de document | `INSERT … ON CONFLICT` par ID de la source |
| Planification horaire | Cloud Scheduler + Functions | `pg_cron` + `pg_net` inclus (ADR-003) |
| Connu de l'équipe | Oui | Non : nouvel outil |

## Décision

- **Postgres sur Supabase**, projet en **région UE**.
- Organisation sur le **plan Pro** : sur le plan gratuit, un projet est mis en pause après une semaine
  d'inactivité et n'a pas de sauvegarde automatique, ce qui est incompatible avec la durabilité
  recherchée. Montant et plan à reconfirmer sur la page de tarifs au lot 1.
- Le navigateur **n'accède jamais** à la base : toutes les lectures passent par le serveur Next.js
  avec la clé de service. RLS activée sur toutes les tables, sans aucune politique d'accès public.
- Schéma en couches : tables brutes par source → table unifiée des appels → vues des indicateurs.
- Migrations SQL versionnées dans le dépôt ; aucune modification de schéma à la main en production.

## Conséquences

- Les indicateurs sont des vues SQL couvertes par des tests sur une base de test.
- Un nouvel outil à maîtriser pour l'équipe : le lot 1 documente la mise en service et la restauration.
