# ADR-002 — Base de données : Postgres sur Supabase plutôt que Firestore

- Statut : accepté (03/12/2026), amendé le 08/12/2026 (décision de Déthié : plan gratuit pendant la
  construction, plan Pro une fois tout déployé)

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
- ~~Organisation sur le plan Pro dès le départ.~~ **Amendement du 08/12/2026 (décision de Déthié)** :
  le projet est sur le **plan gratuit pendant la construction**, et passe au **plan Pro une fois tout
  déployé**. Montant du plan Pro à reconfirmer sur la page de tarifs au moment du passage (Q14).
- Le navigateur **n'accède jamais** à la base : toutes les lectures passent par le serveur Next.js
  avec la clé de service. RLS activée sur toutes les tables, sans aucune politique d'accès public.
- Schéma en couches : tables brutes par source → table unifiée des appels → vues des indicateurs.
- Migrations SQL versionnées dans le dépôt ; aucune modification de schéma à la main en production.

## Conséquences

- **Tant que le plan est gratuit** (amendement du 08/12/2026), deux limites sont acceptées en connaissance
  de cause, vérifiées dans la documentation Supabase le 08/12/2026 :
  - **pause possible après une semaine d'inactivité** : « Supabase pauses Free Plan projects that show
    low activity over a 7-day period » (page « Project Pausing », `https://supabase.com/docs/guides/platform/free-project-pausing`) ;
    un projet en pause se relance depuis le tableau de bord pendant 90 jours (même page). Une fois la
    collecte horaire branchée, elle génère elle-même de l'activité ;
  - **aucune sauvegarde automatique** : « Databases on Pro, Team and Enterprise Plans are automatically
    backed up on schedule » (page « Import data into Supabase », `https://supabase.com/docs/guides/database/import-data`).
    Les données collectées se reconstruisent depuis les sources, mais pas l'historique de `collect_runs`
    ni les réglages saisis dans l'interface : recommandation, passer au plan Pro avant que la directrice commerciale ne
    saisisse ses premiers réglages (lot 2).
- `pg_cron` et `pg_net` sont disponibles sur ce projet au plan gratuit (liste des extensions du projet
  relevée le 08/12/2026 : `pg_cron` 1.6.4 et `pg_net` 0.20.4 disponibles, non installés ; la
  documentation indique « The hosted Supabase Platform supports the pg_cron extension », page
  « Scheduling Edge Functions »). Le plan Pro n'est donc pas un prérequis de l'ADR-003.
- Les indicateurs sont des vues SQL couvertes par des tests sur une base de test.
- Un nouvel outil à maîtriser pour l'équipe : le lot 1 documente la mise en service et la restauration
  (`docs/mise-en-service.md`).
