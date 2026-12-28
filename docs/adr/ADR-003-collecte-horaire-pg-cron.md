# ADR-003 — Collecte horaire déclenchée par pg_cron

- Statut : accepté (03/12/2026) — à confirmer au lot 0 (durée maximale d'une fonction Vercel) ; amendé le 08/12/2026 (planification en migration versionnée, secrets lus dans Vault) ; amendé le 10/12/2026 au lot 3 (tâche Flunter, verrou, état « non configurée ») ; amendé le 18/12/2026 au lot 7 bis (journal des déclenchements, relevé des réponses, rattrapage à la demi-heure) ; amendé le 28/12/2026 au lot 9.5 (contrôle du brief à 10 h 30)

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
- Une tâche `pg_cron` par source (`collecte-airtable`, `collecte-aircall`, `collecte-flunter`), qui
  appelle `POST /api/collecte/<source>` par la fonction `declencher_collecte`. **Amendement du
  10/12/2026** : la tâche `collecte-hubspot` est retirée (Flunter est lu par son API, ADR-001) et
  remplacée par `collecte-flunter` (migration `…_planification_flunter.sql`).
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
- **Verrou explicite (amendement du 10/12/2026)** : un index unique partiel de `collect_runs`
  n'admet qu'une exécution « en cours » par source ; `ouvrir_collecte` refuse la seconde avec un
  message qui nomme la source et l'exécution en cours. Une exécution restée « en cours » plus de
  15 minutes (fonction coupée par Vercel) est close en échec avant toute nouvelle ouverture, pour
  ne pas bloquer la source à vie.
- **Reprise manuelle (amendement du 16/12/2026, correctif 6 bis)** : une exécution déclare son type,
  « horaire » (route) ou « reprise » (script lancé à la main). Les 15 minutes se comptent depuis le
  **dernier signe de vie** (début, ou dernier battement de cœur), plus depuis le début : une reprise
  bat au moins chaque minute tant qu'elle lit. Pendant une reprise vivante, la collecte horaire de
  la même source s'inscrit « reportée » avec son motif et ne la clôt pas. Défaut corrigé : la
  reprise Aircall du 16/12/2026 avait été close en échec 15 minutes après son début alors qu'elle
  écrivait encore.
- **État « non configurée » (amendement du 10/12/2026)** : une source dont la clé manque inscrit
  une exécution `non_configuree` avec un message qui nomme la variable absente (jamais sa
  valeur). Ce n'est pas une collecte réussie : l'écran affiche « non configurée » au lieu d'une
  date de mise à jour. Les anciennes lignes « succès, 0 ligne » d'Aircall et de HubSpot sont
  requalifiées par la migration du lot 3.
- **Tâche « alertes » (amendement du 11/12/2026, lot 5)** : une tâche `pg_cron` de plus, à la
  minute 10 de chaque heure, appelle `POST /api/alertes` par `declencher_alertes()`, avec les mêmes
  secrets Vault et la même protection (`CRON_SECRET`, aucune exécution pour les rôles d'API). La
  route évalue les alertes **en base** (`evaluer_alertes`), fail-closed sur la fraîcheur de la
  collecte Airtable, puis envoie. Même verrou que la collecte (une exécution « en cours » au plus,
  close en échec après 15 minutes) ; aucun doublon grâce à une contrainte unique du journal ; un
  envoi pris en charge ne l'est qu'une fois. Une évaluation manquée (route en panne) est rattrapée
  à l'heure suivante, dans la fenêtre de sa règle seulement (brief de 9:00 à 12:00 exclue,
  mercredi de 20:00 à minuit exclu ; cadrage, C20). Un envoi n'est jamais rattrapé au-delà du délai d'expiration
  en base (24 h), ni pour ce qui a été évalué sans Slack configuré (cadrage, C19).
- **Journal des déclenchements et rattrapage (amendement du 18/12/2026, lot 7 bis)**. Constat en
  production (lecture seule, 18/12/2026) : du 15/12 au 17/12, 37 collectes horaires (Airtable 16,
  Flunter 11, Aircall 10) n'ont laissé aucune ligne dans `collect_runs` alors que
  `cron.job_run_details` les dit « succeeded » ; aucune du 12 au 14/12 ; aucune sur la tâche
  « alertes » (minute 10) ; aucune à 3 h. La cause n'est **pas prouvée** : `net._http_response`
  n'est gardé que 6 h (`pg_net.ttl`, pg_net 0.20.4) et les journaux Vercel Hobby 1 h. Décision :
  - chaque appel de `declencher_collecte` et `declencher_alertes` écrit une ligne dans la table
    `declenchements` (cible, type « horaire » ou « rattrapage », identifiant de la requête pg_net,
    heure, délai), **dans la même transaction** que `net.http_post` : pas de requête sans trace.
    Signatures et retours inchangés. Ni adresse, ni en-têtes (ceux de la file pg_net portent le
    secret) : aucun secret dans la table. RLS active, aucune politique, aucun droit pour les rôles
    d'API ; pas de purge (une centaine de lignes par jour) ;
  - la tâche `releve-declenchements` (toutes les 10 minutes) copie depuis `net._http_response` le
    code HTTP, le délai dépassé, le message d'erreur et 500 caractères au plus de la réponse
    (statut « recu ») ; une requête sans réponse 10 minutes après son délai de 300 s passe
    « sans_reponse ». `net._http_response` n'a pas de clé primaire (relevé du 18/12/2026) : une
    seule réponse par requête, la première ;
  - la tâche `rattrapage-collectes` (minute 30) relance **une fois** chaque source qui n'a aucune
    ligne `collect_runs` depuis le début de l'heure (toute ligne compte : succès, en cours,
    reportée, échec, non configurée). Index unique : jamais deux rattrapages d'une source dans la
    même heure. Les alertes ne sont pas rattrapées : la tâche suivante s'en charge (amendement du
    lot 5). Le rattrapage ne transmet pas de mode : la route le choisit par `reprise_complete_due`
    (complète tant qu'aucune complète n'a réussi depuis 3 h de Paris), si bien qu'un rattrapage à
    3 h 30 d'une collecte de 3 h manquée est complet, et celui de l'heure précédente incrémental.
  - Lecture du journal : `docs/mise-en-service.md`, §9.
- **Contrôle du brief (amendement du 28/12/2026, lot 9.5)** : la tâche `controle-brief`, à la minute 30
  de chaque heure, ne déclenche `POST /api/controle-brief` qu'à 10 h de Paris : ni l'heure d'été ni
  le fuseau de `pg_cron` ne la décalent. Déclenchement journalisé dans `declenchements`, résultat dans
  `controles_brief` (une ligne par jour), table séparée de `alertes` pour que rien ne parte vers la
  directrice commerciale. Limite acceptée : le message passe par le même site et le même bot Slack
  que le brief ; si l'un des deux est en panne, il ne part pas, et seul le journal le montre.
- **Fenêtre de relecture des appels (lot 3)** : 1 heure avant le début de la dernière réussite,
  au-dessus de l'appel le plus long mesuré (`docs/donnees.md`, « Fenêtre de relecture »).

## Conséquences

- Le lot 0 vérifie que la collecte d'une heure tient dans la durée maximale d'une fonction Vercel
  Hobby ; sinon, la collecte est découpée par page.
- La reprise de l'historique (depuis janvier 2025) se fait par une commande lancée à la main, pas
  par le cron : `npm run reprise:appels -- --source aircall --jours 183` (6 mois accessibles par l'API Aircall),
  `npm run reprise:appels -- --source flunter --jours 200` (historique Flunter) puis
  `npm run reprise:hubspot-aircall -- --depuis AAAA-MM-JJ` (historique plus ancien, depuis HubSpot).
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
- Lot 7 bis : la doublure de pg_net gagne `net._http_response` (mêmes colonnes que la vraie table,
  relevées le 18/12/2026). Ne sont **pas** prouvés en local : que le worker de pg_net écrive bien
  la réponse sous l'identifiant rendu par `net.http_post` (documentation de pg_net, à vérifier par
  la recette du §9 de `docs/mise-en-service.md`), ni l'heure exacte que porte sa colonne `created`
  (le 18/12/2026, trois requêtes distinctes y portaient la même heure à la milliseconde : c'est
  l'heure de prise en charge, pas celle de la réponse, **à confirmer**) ; le délai « sans réponse »
  se compte donc depuis l'heure de déclenchement du journal, jamais depuis `created`.
