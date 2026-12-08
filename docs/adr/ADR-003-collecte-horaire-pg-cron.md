# ADR-003 — Collecte horaire déclenchée par pg_cron

- Statut : accepté (03/12/2026) — à confirmer au lot 0 (durée maximale d'une fonction Vercel)

## Contexte

Le brief exige une mise à jour au minimum toutes les heures, 7 jours sur 7, y compris tard le soir.
Les projets Médéré sont sur Vercel Hobby, où les cron jobs sont limités à une exécution par jour
(une expression horaire fait échouer le déploiement). Passer Vercel en Pro coûte par membre et par mois.

## Décision

- Le **planificateur** est `pg_cron` dans la base Supabase (plan Pro, ADR-002). Chaque heure, il
  appelle par `pg_net` une route de collecte du serveur Next.js déployé sur Vercel.
- La route exige l'en-tête `Authorization: Bearer <CRON_SECRET>` et refuse tout autre appel.
- Une collecte par source, indépendante des autres : l'échec d'Aircall n'empêche pas la mise à jour
  du CA.
- Collecte **incrémentale** (depuis la dernière collecte réussie, avec un recouvrement de sécurité),
  plus une **reprise complète des 7 derniers jours** une fois par nuit, pour rattraper les
  modifications tardives (tags, désinscriptions).
- Chaque exécution écrit une ligne dans `collect_runs` (source, début, fin, statut, lignes, erreur).
- Pas de verrou implicite : une collecte encore en cours empêche le lancement de la suivante sur
  la même source.

## Conséquences

- Le lot 0 vérifie que la collecte d'une heure tient dans la durée maximale d'une fonction Vercel
  Hobby ; sinon, la collecte est découpée par page.
- La reprise de l'historique (depuis janvier 2025) se fait par une commande lancée à la main, pas
  par le cron.
