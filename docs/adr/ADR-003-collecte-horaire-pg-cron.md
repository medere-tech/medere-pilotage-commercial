# ADR-003 — Collecte horaire déclenchée par pg_cron

- Statut : accepté (03/12/2026) — à confirmer au lot 0 (durée maximale d'une fonction Vercel) ; amendé le 08/12/2026 (planification en migration versionnée, secrets lus dans Vault)

## Contexte

Le brief exige une mise à jour au minimum toutes les heures, 7 jours sur 7, y compris tard le soir.
Les projets Médéré sont sur Vercel Hobby, où les cron jobs sont limités à une exécution par jour
(une expression horaire fait échouer le déploiement). Passer Vercel en Pro coûte par membre et par mois.

## Décision

- Le **planificateur** est `pg_cron` dans la base Supabase (disponible au plan gratuit comme au plan Pro,
  vérifié le 08/12/2026, voir ADR-002). Chaque heure, il
  appelle par `pg_net` une route de collecte du serveur Next.js déployé sur Vercel.
- La route exige l'en-tête `Authorization: Bearer <CRON_SECRET>` et refuse tout autre appel.
- Une collecte par source, indépendante des autres : l'échec d'Aircall n'empêche pas la mise à jour
  du CA.
- Collecte **incrémentale** (depuis la dernière collecte réussie, avec un recouvrement de sécurité),
  plus une **reprise complète des 7 derniers jours** une fois par nuit, pour rattraper les
  modifications tardives (tags, désinscriptions).
- Chaque exécution écrit une ligne dans `collect_runs` (source, début, fin, statut, lignes, erreur).
- Une tâche `pg_cron` par source (`collecte-airtable`, `collecte-aircall`, `collecte-hubspot`), qui
  appelle `POST /api/collecte/<source>` par la fonction `declencher_collecte`.
- **Amendement du 08/12/2026 (décision de l'architecte)** : la planification est une **migration
  versionnée et idempotente** (`supabase/migrations/…_planification_collecte.sql`), plus un script
  à coller à la main. Rejouer la migration ne crée aucun doublon : `cron.schedule` remplace une tâche
  de même nom (documentation Supabase, « Cron Quickstart »).
- L'adresse de production et `CRON_SECRET` sont lus dans **Supabase Vault au moment où la tâche
  s'exécute** (secrets `collecte_url_base` et `cron_secret`), jamais écrits dans le dépôt ni dans
  la commande de la tâche. Ils sont créés à la main dans Vault après le premier déploiement
  (`docs/mise-en-service.md`, §3). Tant qu'un secret manque, chaque exécution échoue de façon
  visible dans `cron.job_run_details` et n'envoie rien. Changer l'adresse ou le secret ne demande
  que la mise à jour du secret dans Vault.
- `declencher_collecte` n'est exécutable par aucun rôle d'API (`anon`, `authenticated`,
  `service_role`) : seul `postgres`, qui exécute les tâches, peut l'appeler.
- Pas de verrou implicite : une collecte encore en cours empêche le lancement de la suivante sur
  la même source.

## Conséquences

- Le lot 0 vérifie que la collecte d'une heure tient dans la durée maximale d'une fonction Vercel
  Hobby ; sinon, la collecte est découpée par page.
- La reprise de l'historique (depuis janvier 2025) se fait par une commande lancée à la main, pas
  par le cron.
- **Risque accepté : la planification n'est pas testée de bout en bout en local.** Les tests
  utilisent PGlite, qui n'a ni `pg_cron`, ni `pg_net`, ni Vault. Ils remplacent ces trois
  extensions par des doublures minimales (`tests/aide/base-test.ts`) et prouvent seulement ce que
  fait notre SQL : trois tâches à la minute 0, idempotence, lecture des secrets à l'exécution,
  refus si un secret manque, aucun droit pour les rôles d'API. Ne sont **pas** prouvés en local :
  le déclenchement horaire réel, l'envoi HTTP par `pg_net`, les droits réels de Vault, la
  disponibilité des extensions au moment de la migration. Parade : après le premier déploiement,
  la requête de vérification de `docs/mise-en-service.md`, §3, montre dans la vraie base que les
  trois tâches existent, ont tourné et ont reçu une réponse 200 ; l'écran d'accueil signale ensuite
  toute source en retard.
