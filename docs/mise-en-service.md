# Mise en service et restauration

Procédures du lot 1 (08/12/2026, §2 et §5 revus le 09/12/2026), complétées au lot 3 (10/12/2026, §1, §3 et §6) et au lot 7 (16/12/2026, §1 et §8), pour Déthié. Poste Windows, Windows PowerShell 5.1 : une commande
par bloc, lancée depuis la racine du dépôt. Aucun identifiant ni secret dans ce document : la
référence du projet Supabase se lit dans l'adresse du tableau de bord
(`https://supabase.com/dashboard/project/<référence>`), les secrets se tapent au moment voulu.

Projet Supabase : « medere-pilotage-commercial », région `eu-west-1`, **plan gratuit** pendant la
construction (ADR-002 amendée le 08/12/2026).

---

## 1. Variables d'environnement

| Variable | Où | Contenu |
|---|---|---|
| `SUPABASE_URL` | `.env.local`, Vercel | adresse du projet Supabase (`https://…supabase.co`) |
| `SUPABASE_SECRET_KEY` | `.env.local`, Vercel | clé secrète au nouveau format `sb_secret_…` ; serveur uniquement |
| `SUPABASE_PUBLISHABLE_KEY` | `.env.local`, Vercel | clé publiable `sb_publishable_…` ; lue par le **serveur seul** pour la connexion (lot 7, §8) ; jamais en `NEXT_PUBLIC_` |
| `DASHBOARD_EMAILS` | `.env.local`, Vercel | adresses autorisées à entrer, séparées par des virgules, chacune dans le domaine `medere.fr` (lot 7, §8) ; jamais écrites dans un fichier du dépôt ; vide : personne n'entre |
| `CRON_SECRET` | `.env.local`, Vercel, Vault Supabase (`cron_secret`) | au moins 32 caractères aléatoires, même valeur aux trois endroits |
| `AIRTABLE_TOKEN` | `.env.local`, Vercel | jeton Airtable en lecture seule (collecte, `npm run ids:verify`, recettes) |
| `FLUNTER_API_KEY` | `.env.local`, Vercel | clé de l'API Flunter (lot 3) ; **probablement pleins pouvoirs** sur le compte Flunter : serveur uniquement, rotation au §6.2 |
| `PHONE_HASH_SECRET` | `.env.local`, Vercel | secret du hachage des numéros (ADR-006), au moins 32 caractères ; génération au §6.1, rotation au §6.3 |
| `AIRCALL_API_ID`, `AIRCALL_API_TOKEN` | `.env.local`, Vercel | clé de l'API Aircall (Q12, pas encore fournie) ; tant qu'elles manquent, la collecte Aircall s'inscrit « non configurée » |
| `SLACK_BOT_TOKEN` | Vercel seulement | jeton de bot de l'app Slack des alertes (« xoxb-… »), scopes `im:write` et `chat:write` seulement (lot 5, §7) ; tant qu'il manque, l'envoi est « non configuré » |
| `SLACK_DESTINATAIRE_ID` | Vercel seulement | ID de membre Slack de la destinataire des alertes (la directrice commerciale), §7.2 ; même règle |
| `SLACK_SUPERVISION_ID` | Vercel seulement | ID de membre Slack de Déthié, seul destinataire du contrôle du brief (lot 9.5, §7.5) ; jamais celui de la directrice commerciale : la même valeur que `SLACK_DESTINATAIRE_ID` est refusée ; tant qu'il manque, le contrôle est « non configuré » |
| `HUBSPOT_PRIVATE_APP_TOKEN` | `.env.local` seulement | app privée HubSpot en lecture : recette Flunter et reprise unique de l'historique Aircall (§6.4), lancées depuis le poste |

Une source dont la clé manque n'est **jamais** comptée comme collectée : chaque heure, elle inscrit
une exécution « non configurée » qui nomme la variable absente (jamais sa valeur), et l'écran
affiche « non configurée » à la place d'une date de mise à jour.

Anciens noms remplacés le 08/12/2026 : `SUPABASE_SERVICE_ROLE_KEY` → `SUPABASE_SECRET_KEY`,
`SUPABASE_ANON_KEY` → `SUPABASE_PUBLISHABLE_KEY` (noms de la documentation Supabase pour les clés
`sb_secret_` et `sb_publishable_`). L'application refuse de démarrer si seul l'ancien nom est défini,
et le message dit quoi renommer (`src/lib/env/serveur.ts`). `AIRTABLE_BASE_ID` n'est plus lue : l'ID
de la base vit dans le module unique `src/lib/airtable/ids.ts`.

## 2. Appliquer les migrations

Les migrations sont dans `supabase/migrations/`, appliquées dans l'ordre de leur horodatage. La CLI
les enregistre dans `supabase_migrations.schema_migrations` et ne rejoue jamais une migration déjà
appliquée (documentation « Push new migrations to the remote database »).

**Voie normale : la CI, jamais un poste** (ADR-007, 09/12/2026). Le workflow
`.github/workflows/migrations.yml` suit la pratique du guide Supabase « Managing Environments » :

| Événement | Ce que fait le workflow |
|---|---|
| PR qui touche `supabase/**` | essai à blanc : `supabase db push --dry-run --remote`, rien n'est écrit |
| Push sur `main` qui touche `supabase/migrations/**` | application : `supabase db push --yes --remote`, dans l'environnement GitHub « production » |
| Lancement manuel (« Run workflow ») sur `main` | même application |

CLI Supabase **3.5.0** (dernière stable au 09/12/2026), installée par l'action officielle
`supabase/setup-cli`. Même version pour la voie de secours ci-dessous ; un test vérifie l'accord
(`tests/ci/migrations.test.ts`). Le fichier de configuration du projet est `supabase/config.jsonc`,
format créé par `supabase init` depuis la CLI 3 ; il ne contient aucun secret (les seules valeurs
sensibles y sont des renvois `env(…)` vers des variables jamais définies dans le dépôt).

### 2.1 Mise en place (une seule fois, avant la première PR qui touche `supabase/`)

**a) Créer un jeton d'accès Supabase limité au projet.** Droits minimaux cités par Supabase pour un
workflow qui lance `supabase link` (guide « Managing Environments » et page « Personal Access
Tokens ») : **Project settings**, **API keys** et **API key secrets**, tous trois en **lecture
seule**. `db push` lui-même passe par le mot de passe de la base, pas par le jeton.

1. Ouvrir la page des jetons d'accès du compte Supabase (adresse `supabase.com/dashboard/account/tokens`,
   citée par la page « Personal Access Tokens »).
2. Cliquer **Generate new token**. Nom : `github-actions-migrations`.
3. Limiter le jeton à l'organisation du projet, puis au seul projet « medere-pilotage-commercial ».
4. Accorder uniquement **Project settings** › Read only, **API keys** › Read only, **API key
   secrets** › Read only. Ne rien cocher d'autre.
5. Si l'écran propose une expiration, en choisir une et noter la date de renouvellement (à
   confirmer à l'écran : la page Supabase ne la décrit pas).
6. Cliquer **Generate token** et copier le jeton (il commence par `sbp_`) : il ne sera plus affiché.
   Ne jamais le coller ailleurs que dans le secret GitHub du point c.

Les libellés exacts des boutons sont ceux de la documentation du 09/12/2026 ; s'ils diffèrent à
l'écran, garder la règle : un seul projet, trois droits en lecture seule.

**b) Créer l'environnement GitHub « production ».** Sur le dépôt GitHub :

1. **Settings** › **Environments** › **New environment**. Nom : `production` (exactement), puis
   **Configure environment**.
2. **Deployment branches and tags** : choisir **Selected branches and tags**, **Add deployment
   branch or tag rule**, motif `main`, **Add rule**.
3. Facultatif mais recommandé : **Required reviewers**, cocher, ajouter son propre compte GitHub, **Save
   protection rules**. Chaque application attendra alors un clic « Approve and deploy ».

**c) Créer les trois secrets du dépôt.** **Settings** › **Secrets and variables** › **Actions** ›
onglet **Secrets** › **New repository secret**, trois fois :

| Nom | Valeur |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | le jeton du point a |
| `SUPABASE_DB_PASSWORD` | le mot de passe de la base, défini à la création du projet (s'il est perdu : tableau de bord Supabase › **Database** › **Settings** › **Reset database password**, libellés à confirmer à l'écran) |
| `SUPABASE_PROJECT_ID` | la référence du projet, lue dans l'adresse du tableau de bord |

Ce sont des secrets **du dépôt**, et non de l'environnement : l'essai à blanc des PR en a besoin,
et un job de PR ne peut pas entrer dans l'environnement « production », réservé à `main`. GitHub ne
transmet aucun secret aux PR venues d'un fork, et le workflow ignore ces PR.

### 2.2 Appliquer

1. Ouvrir la PR : le job **Essai à blanc (db push --dry-run)** liste les migrations qui seraient
   appliquées, sans rien écrire.
2. Fusionner : si la PR touche `supabase/migrations/`, le job **Application en production
   (db push)** démarre seul. Sinon (première mise en service), le lancer à la main : onglet
   **Actions** › **Migrations** › **Run workflow**, branche `main`, **Run workflow**.
3. Si l'environnement exige une approbation : ouvrir l'exécution, **Review deployments**, cocher
   `production`, **Approve and deploy**.
4. Le job affiche la liste prévue, applique, puis l'historique (`supabase migration list
   --remote`). Une seule application tourne à la fois ; une application en cours n'est jamais
   annulée.

### 2.3 Contrôle dans l'éditeur SQL du tableau de bord

Les migrations sont enregistrées, les dix tables du schéma `public` existent, avec la RLS activée
et aucune politique.

```sql
select version, name from supabase_migrations.schema_migrations order by version;
```

```sql
select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by 1;
```

```sql
select count(*) from pg_policies where schemaname = 'public';
```

### 2.4 Voie de secours, depuis le poste (seulement si la CI est indisponible)

Depuis la CLI 3, les commandes de base visent **la base locale par défaut** : sans `--remote`,
`db push` ne touche jamais le projet hébergé (guide Supabase « Migrating to CLI v3 »). Le poste doit
pouvoir joindre la base : l'adresse de connexion directe du projet n'existe qu'en **IPv6** au plan
gratuit (documentation « Connecting to Postgres ») ; le Wi-Fi du bureau n'a pas d'IPv6 (constat du
09/12/2026, voir ADR-007). La CLI 3.5.0 prévoit un repli par le pooler IPv4 (`pooler-fallback.ts`
de la CLI) ; son déclenchement sur ce poste est à confirmer.

Se connecter (ouvre le navigateur ; ce jeton a les droits complets du compte, le préférer à usage
unique) :

```powershell
npx supabase@3.5.0 login
```

Lier le dépôt au projet (la CLI demande le mot de passe de la base) :

```powershell
npx supabase@3.5.0 link --project-ref <référence-du-projet>
```

Voir ce qui sera appliqué, sans rien appliquer :

```powershell
npx supabase@3.5.0 db push --dry-run --remote
```

Appliquer (la CLI liste ce qu'elle va faire et demande confirmation, réponse par défaut « non ») :

```powershell
npx supabase@3.5.0 db push --remote
```

Puis le contrôle du §2.3.

## 3. Brancher la collecte horaire (après le premier déploiement Vercel)

La planification est une migration (`supabase/migrations/…_planification_collecte.sql`), appliquée
par le §2 avec les autres. Elle active `pg_cron` et `pg_net` et crée les tâches horaires
(minute 0). Depuis le lot 3 (`…_planification_flunter.sql`) : `collecte-airtable`,
`collecte-aircall`, `collecte-flunter` ; la tâche `collecte-hubspot` est retirée. Chaque tâche lit, **au
moment où elle s'exécute**, deux secrets dans Supabase Vault : `collecte_url_base` (adresse de
production) et `cron_secret` (valeur de `CRON_SECRET`). Ni l'un ni l'autre n'est dans le dépôt.

Tant que ces secrets n'existent pas, chaque tâche échoue toutes les heures avec le message
« secret Vault collecte_url_base ou cron_secret absent », visible dans `cron.job_run_details`, et
n'envoie rien. C'est voulu : ne créer les secrets **qu'une fois l'application en production**, sinon
`pg_net` appellerait une adresse inexistante.

1. Dans Vercel, déclarer `SUPABASE_URL`, `SUPABASE_SECRET_KEY` et `CRON_SECRET` (production), plus,
   depuis le lot 3, `AIRTABLE_TOKEN`, `FLUNTER_API_KEY` et `PHONE_HASH_SECRET` (§1), puis redéployer.
2. Vérifier à la main que la route répond, depuis PowerShell (le secret est lu dans `.env.local`
   sans être affiché ; remplacer `<adresse-vercel>` par l'adresse de production, sans « / » final) :

   ```powershell
   $cron = (Get-Content -LiteralPath .env.local | Where-Object { $_ -like 'CRON_SECRET=*' }) -replace '^CRON_SECRET=', ''
   ```

   ```powershell
   Invoke-RestMethod -Method Post -Uri "<adresse-vercel>/api/collecte/airtable" -Headers @{ Authorization = "Bearer $cron" }
   ```

   Réponse attendue : `source = airtable`, `statut = succes`, `lignes = 0`. Sans l'en-tête, la route
   répond 401.
3. Dans l'éditeur SQL de Supabase, créer les deux secrets Vault (documentation « Scheduling Edge
   Functions ») en tapant les valeurs à la place des chevrons. Ces requêtes ne sont jamais
   enregistrées dans le dépôt.

   ```sql
   select vault.create_secret('<adresse-vercel>', 'collecte_url_base');
   ```

   ```sql
   select vault.create_secret('<valeur de CRON_SECRET>', 'cron_secret');
   ```

   Pour changer plus tard l'adresse ou le secret, sans toucher aux tâches ni au dépôt :

   ```sql
   select vault.update_secret(id, '<nouvelle valeur>') from vault.secrets where name = 'cron_secret';
   ```

4. **Vérifier dans la vraie base** que les tâches existent et ont tourné, après le passage d'au moins
   une heure pleine. Cette requête est la seule preuve du déclenchement réel : les tests locaux
   n'ont pas `pg_cron` (ADR-003).

   ```sql
   select j.jobname, j.schedule, j.active,
          count(d.runid) filter (where d.start_time > now() - interval '3 hours') as executions_3h,
          count(d.runid) filter (where d.status = 'succeeded' and d.start_time > now() - interval '3 hours') as reussies_3h,
          max(d.start_time) as derniere_execution,
          (array_agg(d.status order by d.start_time desc))[1] as dernier_statut,
          (array_agg(d.return_message order by d.start_time desc))[1] as dernier_message
   from cron.job j
   left join cron.job_run_details d on d.jobid = j.jobid
   where j.jobname like 'collecte-%'
   group by j.jobid, j.jobname, j.schedule, j.active
   order by j.jobname;
   ```

   Attendu : trois lignes, `schedule = 0 * * * *`, `active = true`, `dernier_statut = succeeded`.
   Une tâche « réussie » n'a fait qu'envoyer la requête ; la réponse de la route se lit ici :

   ```sql
   select status_code, error_msg, created from net._http_response order by created desc limit 10;
   ```

   Et la trace écrite par la route elle-même :

   ```sql
   select source, status, started_at, finished_at, row_count, error_message
   from collect_runs order by id desc limit 10;
   ```

Le lot 1 est terminé quand `collect_runs` montre au moins trois exécutions horaires consécutives
(`docs/roadmap.md`). Si Vercel protège les déploiements de production par une authentification,
`pg_net` reçoit une page de connexion au lieu de la route : à vérifier dans `net._http_response`.

Suspendre la collecte planifiée (par exemple avant une maintenance), puis la reprendre :

```sql
select cron.alter_job(jobid, active := false) from cron.job where jobname like 'collecte-%';
```

```sql
select cron.alter_job(jobid, active := true) from cron.job where jobname like 'collecte-%';
```

`cron.job_run_details` n'est pas purgé automatiquement (documentation « Cron Quickstart ») : à
traiter au lot de supervision (voir le rapport du lot 1, propositions).

## 4. Restauration

**Plan gratuit** (jusqu'au passage au plan Pro) :

- *Projet en pause* après une semaine de faible activité : le relancer depuis le tableau de bord
  (« Resume project »), possible pendant 90 jours ; données et configuration sont conservées
  (documentation « Project Pausing »). La collecte horaire, une fois branchée, crée de l'activité.
- *Aucune sauvegarde automatique* : en cas de perte, recréer un projet en région UE, mettre à jour les secrets GitHub
  `SUPABASE_PROJECT_ID` et `SUPABASE_DB_PASSWORD` et régénérer le jeton pour le nouveau projet
  (§2.1), lancer le workflow « Migrations » à la main (§2.2 ; les migrations reconstruisent le schéma
  et la planification), puis recréer les secrets Vault
  (§3, étape 3). Les tables brutes se reconstruisent par
  la collecte depuis les sources (lots 2 et 3) ; l'historique de `collect_runs` est perdu.

**Plan Pro** : sauvegardes automatiques planifiées (documentation « Database Backups »). La procédure
de restauration depuis une sauvegarde sera écrite au passage au plan Pro.

## 5. Vérifier les IDs Airtable

```powershell
npm run ids:verify
```

Compare chaque ID de `src/lib/airtable/ids.ts` (tables, champs, types, options de select) à l'API de
schéma Airtable, en lecture seule, et nomme chaque anomalie par son nom, jamais par son ID
(`src/lib/airtable/verification-ids.ts`) :

| Constat | Gravité | Code de sortie |
|---|---|---|
| Table, champ ou option **disparu** (ID absent du schéma) | échec | 1 |
| Champ dont le **type a changé** | échec | 1 |
| Table, champ ou option **renommé** (même ID, nouveau nom) | avertissement : la lecture se fait par ID, elle n'est pas touchée | 0 |
| Option **nouvelle** dans un select, inconnue du code | avertissement : la collecte la comptera à part | 0 |

Un avertissement ne demande qu'un nouveau relevé, sans urgence ; un échec demande de corriger le
module des IDs. Pour reprendre un nouveau relevé : `npm run ids:generer` (lit
`exports/ids-releves.json`), puis `npm run ids:verify`.

## 6. Appels (lot 3)

### 6.1 Générer `PHONE_HASH_SECRET`

Dans PowerShell, cette ligne tire 48 octets aléatoires (générateur cryptographique de .NET) et les
copie dans le presse-papiers, **sans les afficher** :

```powershell
$o = New-Object byte[] 48; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($o); [Convert]::ToBase64String($o) | Set-Clipboard
```

Coller la valeur (64 caractères) après `PHONE_HASH_SECRET=` dans `.env.local`, puis dans Vercel
(**Settings** › **Environment Variables**, environnement Production, type sensible), puis vider le
presse-papiers en copiant autre chose. La même valeur doit être aux deux endroits : deux secrets
différents produiraient deux hachages pour un même numéro.

### 6.2 Rotation de `FLUNTER_API_KEY`

La clé ouvre probablement tout le compte Flunter (envoi de SMS, suppressions) ; le code n'appelle que
`GET /v1/calls`. À faire en cas de doute sur une fuite, au départ d'une personne qui l'a vue, et au
moins une fois par an.

1. Dans Flunter, créer une nouvelle clé d'API (écran des paramètres de l'API : libellés exacts **à
   confirmer à l'écran**, la documentation publique ne décrit pas la console).
2. La coller dans `.env.local` puis dans Vercel (Production, type sensible), à la place de
   l'ancienne ; redéployer.
3. Attendre la collecte de l'heure suivante et vérifier qu'elle a réussi :

   ```sql
   select source, status, started_at, row_count, error_message from collect_runs
   where source = 'flunter' order by id desc limit 3;
   ```

4. Révoquer l'ancienne clé dans Flunter. **En cas de fuite avérée**, révoquer d'abord (étape 4),
   puis faire 1 à 3 : la collecte s'inscrit en échec entre-temps, l'écran signale la source en retard.

### 6.3 Rotation de `PHONE_HASH_SECRET` (ADR-006)

Aucun numéro n'est stocké en clair : changer le secret oblige à **relire les sources** pour recalculer
les hachages. Les anciens hachages sont effacés d'abord, pour ne jamais mélanger les deux secrets
(un même client compterait deux fois). Pendant l'opération, « contacts uniques » et le
dédoublonnage C3 sont faux à l'écran : la faire hors des heures d'appel.

1. Suspendre la collecte planifiée (§3, requête « Suspendre »).
2. Générer le nouveau secret (§6.1), le mettre dans `.env.local` et dans Vercel, redéployer.
3. Dans l'éditeur SQL, effacer les anciens hachages :

   ```sql
   update flunter_calls set numero_hache = null;
   ```

   ```sql
   update aircall_calls set numero_hache = null;
   ```

   ```sql
   update hubspot_aircall_calls set numero_hache = null;
   ```

4. Relire les sources depuis le poste (§6.4) : Flunter sur toute son histoire, Aircall sur 6 mois,
   puis la reprise HubSpot depuis le premier jour d'historique.
5. Contrôler qu'il ne reste de hachage nul que pour les numéros illisibles ou anonymes :

   ```sql
   select 'flunter' t, count(*) filter (where numero_hache is null) nuls, count(*) total from flunter_calls
   union all select 'aircall', count(*) filter (where numero_hache is null), count(*) from aircall_calls
   union all select 'hubspot_aircall', count(*) filter (where numero_hache is null), count(*) from hubspot_aircall_calls;
   ```

6. Reprendre la collecte planifiée (§3, requête « reprendre »).

### 6.4 Reprises manuelles (depuis le poste, `.env.local` complet)

Chaque reprise écrit dans la base Supabase du projet seulement, lit sa source en lecture seule, est
journalisée dans `collect_runs` et peut être relancée sans créer de doublon. Le verrou refuse une
reprise pendant une collecte horaire de la même source : relancer après la minute 0.

Une reprise se déclare « reprise » et envoie un signe de vie au moins chaque minute tant qu'elle
lit (correctif 6 bis). Pendant ce temps, la collecte horaire de la même source ne la clôt pas :
elle s'inscrit « reportée » au journal, avec le motif « collecte horaire reportée : reprise
manuelle en cours (exécution N, dernier signe de vie à HH:MM, heure de Paris) », et reprend à
l'heure suivante. Une reprise **sans signe de vie depuis plus de 15 minutes** (poste éteint,
réseau coupé) est close en échec par la collecte horaire suivante ; il suffit de la relancer.

**Nouvelle personne dans la table Commerciaux (C25).** Seuls les appels des utilisateurs Aircall et
Flunter rattachés à un commercial actif sont stockés. Quand une personne est ajoutée (ou que son
email est corrigé) dans la table Commerciaux, ses appels arrivent à la collecte horaire suivante,
mais son historique n'est pas en base. Pour le charger, après la collecte Airtable qui a lu la
nouvelle ligne (minute 0 de l'heure suivante), relancer les deux reprises ci-dessous : elles ne
créent aucun doublon pour les autres.

Historique Flunter (accessible par l'API depuis le 11/06/2026 ; augmenter `--jours` avec le temps) :

```powershell
npm run reprise:appels -- --source flunter --jours 200
```

Six mois d'Aircall, dès la clé fournie (Q12) ; rattachement par l'email de l'utilisateur Aircall (ADR-005) :

```powershell
npm run reprise:appels -- --source aircall --jours 183
```

Historique Aircall plus ancien, **après** la reprise Aircall ci-dessus (elle fixe la date de
bascule ; la reprise HubSpot refuse de tourner sans elle) :

```powershell
npm run reprise:hubspot-aircall -- --depuis 2025-01-01
```

### 6.5 Recette des appels

```powershell
npm run recette:appels
```

Lecture seule sur Airtable, Flunter et HubSpot ; écrit dans une base locale jetable seulement.
N'affiche que des pseudonymes de commerciaux (com1, com2…), des heures, des statuts et des comptes.


## 7. Alertes et brief du matin (lot 5)

### 7.1 La tâche « alertes »

La migration du lot 5 (`…_devis_alertes.sql`) crée la tâche `pg_cron` « alertes », chaque heure à
la minute 10 (après la collecte Airtable de la minute 0). Elle appelle `POST /api/alertes` avec les
**mêmes** secrets Vault que la collecte (`collecte_url_base`, `cron_secret`, §3) : rien à créer de
plus. Contrôle, dans l'éditeur SQL de Supabase, après l'application de la migration :

```sql
select jobname, schedule, active from cron.job where jobname = 'alertes';
```

Réponse attendue : une ligne, `10 * * * *`, active. Chaque exécution s'inscrit dans la table
`alertes_executions` (« succes », « bloquee » si la collecte Airtable est en retard, ou « echec »
avec son message) ; chaque alerte et chaque brief dans `alertes`. La page **Alertes** du dashboard
affiche les deux.

Sans les variables Slack (§7.2), tout est évalué et journalisé, et chaque message est inscrit
« Slack non configuré » : rien n'est envoyé, **ni maintenant ni plus tard** (règle C19). Brancher
Slack ne rattrape rien : seuls les messages évalués après le branchement partent. Un message non
parti dans le délai du réglage « délai d'expiration de l'envoi » (24 h) passe « expirée ». Les
devis déjà au-delà de 7 jours lors de la première évaluation sont inscrits « état initial »,
jamais envoyés ; ensuite, ceux qui franchissent les 7 jours forment un seul bloc du brief.

Le brief n'est produit qu'entre 9:00 (incluse) et 12:00 (exclue), heure de Paris (règle C20) :
une mise en service ou un rétablissement de la collecte l'après-midi ne produit pas de brief pour
le jour, et l'exécution l'indique par le motif « brief non produit : fenêtre dépassée ».

### 7.2 Créer l'app Slack (une seule fois, par Déthié)

Documentation officielle relue le 11/12/2026 : docs.slack.dev, méthodes `conversations.open` et
`chat.postMessage`, guide « App Home ». Les libellés exacts des écrans de Slack peuvent varier :
ceux marqués « à confirmer » n'ont pas été vus à l'écran.

1. Ouvrir la page des apps Slack (adresse api.slack.com, rubrique « Your Apps »), cliquer
   **Create New App**, choisir la création sans manifeste (libellé « From scratch », à confirmer),
   nommer l'app « Pilotage commercial » et choisir l'espace de travail de Médéré.
2. Menu **OAuth & Permissions**, rubrique **Scopes** › **Bot Token Scopes** › **Add an OAuth
   Scope** : ajouter **`im:write`** (ouvrir la conversation directe avec la directrice commerciale) et
   **`chat:write`** (y poster). **Aucun autre scope** : l'app ne lit rien et n'écrit nulle part
   ailleurs.
3. Menu **App Home**, rubrique **Show Tabs** : activer l'onglet **Messages** (« Messages Tab »).
   Sans lui, Slack refuse d'ouvrir la conversation (erreur `messages_tab_disabled`, visible dans
   le journal de la page Alertes).
4. Menu **OAuth & Permissions** › **Install to Workspace**, puis autoriser. Si l'espace exige
   l'accord d'un administrateur, la demande part à l'administrateur (à confirmer).
5. Copier le **Bot User OAuth Token** (il commence par `xoxb-`) et le coller **directement** dans
   Vercel, variable `SLACK_BOT_TOKEN`, environnement Production, type « Sensitive ». Il ne va
   jamais dans le dépôt, dans `.env.local`, dans un message ni dans une capture.
6. ID de membre de la directrice commerciale : dans Slack, ouvrir le profil de la directrice commerciale, menu **⋮** › **Copy member ID**.
   Le coller dans Vercel, variable `SLACK_DESTINATAIRE_ID` (Production). Il ne s'écrit dans aucun
   fichier du dépôt (CLAUDE.md, interdit 7).
7. Redéployer la production. La page **Alertes** ne doit plus afficher « L'envoi sur Slack n'est pas branché ».
8. Premier envoi : il part à la première exécution qui a quelque chose à envoyer (le brief du jour
   ouvré suivant, à l'heure du réglage). La directrice commerciale reçoit un message direct de l'app « Pilotage
   commercial ». Pour vérifier sans attendre, depuis PowerShell (secret lu sans affichage, comme au
   §3 ; remplacer `<adresse-vercel>`) :

   ```powershell
   $cron = (Get-Content -LiteralPath .env.local | Where-Object { $_ -like 'CRON_SECRET=*' }) -replace '^CRON_SECRET=', ''
   ```

   ```powershell
   Invoke-RestMethod -Method Post -Uri "<adresse-vercel>/api/alertes" -Headers @{ Authorization = "Bearer $cron" }
   ```

   Réponse attendue : `statut = succes`, avec `nbEnvoyees` (0 s'il n'y avait rien à envoyer :
   relancer ne renvoie jamais un message déjà parti).

### 7.3 Jeton compromis ou destinataire à changer

- Jeton exposé : dans la page de l'app, menu **OAuth & Permissions**, révoquer le jeton (libellé
  « Revoke Tokens », à confirmer), réinstaller l'app (§7.2, étape 4) et remplacer
  `SLACK_BOT_TOKEN` dans Vercel, puis redéployer.
- Autre destinataire : remplacer `SLACK_DESTINATAIRE_ID` dans Vercel et redéployer (question Q25
  du cadrage : à terme, lecture dans l'annuaire Airtable).

### 7.4 Recette du lot 5

`npm run recette:devis-clients` (lecture seule sur Airtable, base locale jetable) : devis en
attente, taux et délai de signature de novembre 2026, clients 2025 pas encore réinscrits par
commercial, recalculés à part depuis Airtable et comparés au centime.

### 7.5 Contrôle du brief à 10 h 30 (lot 9.5)

Règle C56 du cadrage. Pour recevoir le message : dans Slack, ouvrir **son propre** profil, menu **⋮** ›
**Copy member ID** ; le coller dans Vercel, variable `SLACK_SUPERVISION_ID` (Production, type
« Sensitive »), puis redéployer. Le jeton `SLACK_BOT_TOKEN` est déjà en place, sans nouveau scope.
Page **Alertes**, « Détail des évaluations » : « État : configuré », puis les derniers contrôles.

Vérifier que le contrôle a tourné, dans l'éditeur SQL de Supabase :

```sql
select jour, to_char(controle_le at time zone 'Europe/Paris', 'HH24:MI') as heure_paris, motif_non_controle,
       brief_parti, cause, detail, statut_envoi, erreur_envoi
  from public.controles_brief order by jour desc limit 10;
```

Une ligne par jour, week-ends et fériés compris (`motif_non_controle` renseigné). Jour sans ligne : la
route n'a pas été atteinte ; la réponse est dans `declenchements`, cible `controle_brief` (§9.1).

## 8. Accès restreint et réglages (lot 7)

Décisions de Déthié du 16/12/2026 (ADR-004 amendée). Connexion par lien ou code envoyé par email
(Supabase Auth), réservée aux adresses de `DASHBOARD_EMAILS` qui se terminent par `@medere.fr`.
Chaque étape se fait une fois, dans l'ordre. Aucun email ni secret ne s'écrit dans un fichier du
dépôt : les adresses se tapent directement dans Supabase et dans Vercel.

### 8.1 Supabase : fermer les inscriptions

1. Tableau de bord Supabase › **Authentication** › **Sign In / Providers**.
2. Désactiver **« Allow new users to sign up »** (doc « General configuration » : « If this config is
   disabled, only existing users can sign in »). Enregistrer.
3. Dans la même page, vérifier que le fournisseur **Email** est actif. Y vérifier deux
   valeurs, lues par Déthié le 29/12/2026 :

   | Réglage Supabase (fournisseur Email) | Valeur | Dans `src/lib/acces/code.ts` |
   |---|---|---|
   | Email OTP Expiration | 3600 secondes | `VALIDITE_SECONDES` |
   | Email OTP Length | 8 | `LONGUEUR_CODE` |

   L'application ne lit pas ces réglages. **Si l'un change dans Supabase**, le changer aussi :
   1. dans `src/lib/acces/code.ts`, seul endroit du code : textes et contrôle suivent ;
   2. pour la durée, dans le texte du modèle d'email (§8.3), qui dit « une heure » ;
   3. pour la longueur, relire l'écran du code sur ordinateur et sur téléphone (deux rangs de quatre) ;
   4. dans les tests de `tests/acces`, puis déployer. Une longueur différente bloque la connexion par
      code ; le lien de l'email, lui, continue de marcher.

### 8.2 Supabase : créer les deux comptes

Les inscriptions étant fermées et le code demandant `shouldCreateUser: false`, une personne doit
exister dans Supabase Auth avant de pouvoir recevoir un lien.

1. **Authentication** › **Users** › **Add user** › **Create new user**.
2. Taper l'adresse de la personne, cocher **« Auto Confirm User »**. Si un mot de passe est exigé,
   en générer un long et aléatoire et **ne pas le garder** : l'application n'utilise jamais de mot de
   passe (« mot de passe facultatif » : à confirmer à l'écran).
3. Recommencer pour la seconde personne.

Retirer quelqu'un : supprimer son compte ici **et** son adresse dans `DASHBOARD_EMAILS` (§8.5).

### 8.3 Supabase : adresses de redirection et modèle d'email

1. **Authentication** › **URL Configuration** (doc « Redirect URLs ») :
   - **Site URL** : l'adresse de production actuelle, `https://<projet>.vercel.app` (sans « / »
     final) ;
   - **Redirect URLs** : ajouter `https://<projet>.vercel.app/auth/confirm` et
     `http://localhost:3000/auth/confirm` (essais locaux). Adresse exacte, sans joker (« we recommend
     setting the exact redirect URL path for your site URL in production »).
   - **Futur sous-domaine Médéré** : le jour où il existe, ajouter
     `https://<sous-domaine-medere>/auth/confirm` aux Redirect URLs, puis remplacer la Site URL par
     `https://<sous-domaine-medere>`. Le lien des emails est construit depuis la Site URL.
2. **Authentication** › **Emails** › modèle **« Magic link »** (doc « Passwordless email logins »,
   rendu côté serveur) : remplacer le corps par un texte qui contient le lien et le code :

   ```html
   <h2>Connexion au pilotage commercial</h2>
   <p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Se connecter</a></p>
   <p>Ou saisir ce code sur la page de connexion : {{ .Token }}</p>
   <p>Le lien et le code expirent au bout d'une heure. Si vous n'avez rien demandé, ignorez ce message.</p>
   ```

### 8.4 Envoi des emails : limites du service intégré

Faits de la documentation Supabase (relevés le 16/12/2026) :

- « Rate limits » : « 2 emails per hour with the built-in email provider, on every plan » ; une
  personne ne peut redemander un lien qu'au bout de 60 secondes.
- « Send emails with custom SMTP » : le service intégré n'est « not meant for production use » ;
  « Supabase Auth will refuse to deliver messages to addresses that are not part of the project's
  team » ; le plafond est le même sur tous les plans.

Conséquence : le service intégré ne suffit que si **les deux personnes sont membres de l'équipe du
projet Supabase**. Sinon, l'envoi échoue (`email_address_not_authorized`, journal de l'application) :
il faut un SMTP dédié (Supabase › **Authentication** › **Emails** › **SMTP Settings**). Le choix
revient à Déthié (rapport du lot 7, question 1) ; rien n'est configuré par ce lot.

### 8.5 Vercel : variables et redéploiement

1. Vercel › projet › **Settings** › **Environment Variables**, environnement **Production** :
   - `SUPABASE_PUBLISHABLE_KEY` : la clé publiable (`sb_publishable_…`, Supabase › **Settings** ›
     **API Keys**). Pas de préfixe `NEXT_PUBLIC_`.
   - `DASHBOARD_EMAILS` : les deux adresses, séparées par une virgule, type **sensible**.
2. **Deployments** › dernier déploiement de production › **Redeploy** : Vercel ne relit ses
   variables qu'au déploiement. Retirer une adresse prend effet au redéploiement suivant ; la session
   de la personne retirée est alors refusée à sa requête suivante.
3. En local, ajouter les deux mêmes variables à `.env.local` (jamais commité).

### 8.6 Capture de production (condition de clôture du lot 7)

Après le déploiement de la PR du lot 7 et les étapes 8.1 à 8.5 :

1. Dans une **fenêtre de navigation privée**, ouvrir `https://<projet>.vercel.app/semaine`.
   Attendu : redirection vers `/connexion`, aucun chiffre affiché. Capture n° 1 (barre d'adresse
   visible).
2. Saisir une adresse `@medere.fr` **absente** de `DASHBOARD_EMAILS` (par exemple une adresse de
   test qui n'existe pas) et demander le lien. Attendu : l'écran du code, « Si cette
   adresse est autorisée, un lien et un code… », identique à celui d'une adresse autorisée. Capture n° 2.
3. Vérifier qu'**aucun** email n'est parti : Supabase › **Authentication** › **Users** (aucun
   compte créé) et **Logs** › Auth (aucun envoi pour cette adresse). Capture n° 3, sans adresse
   lisible (la masquer avant de partager).
4. Avec cette même adresse, saisir un code quelconque (`12345678`). Attendu : « Ce code
   est faux ou a expiré ». Capture n° 4.
5. Contrôle positif : se connecter avec une adresse autorisée (lien ou code). Attendu : page Jour.
   Puis **Se déconnecter** : retour à `/connexion`.
6. En-têtes : dans PowerShell (remplacer `<projet>`) :

   ```powershell
   (Invoke-WebRequest -Uri "https://<projet>.vercel.app/connexion" -UseBasicParsing).Headers
   ```

   Attendu : `X-Frame-Options : DENY`, `X-Robots-Tag : noindex, nofollow`.
7. Routes de pg_cron inchangées : la tâche horaire suivante doit rester en succès (Supabase › SQL :
   `select source, statut, debut from collect_runs order by debut desc limit 3;`).

### 8.7 Durée des sessions

- Jeton d'accès : **1 heure**, valeur par défaut de Supabase (doc « User sessions » : « Most
  applications should use the default expiration time of 1 hour »). Ne pas le changer.
- Cookies de session : 7 jours glissants (`src/lib/acces/client-auth.ts`) : une semaine sans visite et
  il faut se reconnecter.
- Au passage au plan Pro (D6) : régler **Inactivity timeout** à 7 jours et **Time-box user
  sessions** à 30 jours (Authentication › Sessions ; « only available on Pro Plans and up »), pour que
  la limite soit aussi tenue côté serveur.

### 8.8 Réglages

Page **Réglages** : tous les réglages de la table `reglages`, les objectifs personnels, les absences et les
journées spéciales, modifiables par les personnes autorisées. Rien n'est écrit avant **Enregistrer** ; tout
part ensemble par la fonction `enregistrer_reglages_ecran` (tout ou rien, C57).
Chaque modification entre au journal `reglages_journal` (qui, quand, réglage, ancienne et nouvelle
valeur), affiché en bas de la page ; le journal refuse toute modification ou suppression. Une
modification faite à la main dans l'éditeur SQL est journalisée aussi, avec l'auteur « SQL : » suivi
du rôle ; la page l'affiche « mise à jour technique ».

## 9. Journal des déclenchements (lot 7 bis)

Depuis le lot 7 bis (ADR-003 amendée le 18/12/2026), chaque appel de la route par `pg_cron`
laisse une ligne dans la table `declenchements`, gardée sans limite de durée (les réponses de
`pg_net` ne le sont que 6 h). Trois tâches s'ajoutent ou changent :

| Tâche | Horaire | Rôle |
|---|---|---|
| `collecte-airtable`, `collecte-aircall`, `collecte-flunter`, `alertes` | inchangé | déclenchement journalisé, type « horaire » |
| `releve-declenchements` | toutes les 10 minutes | copie la réponse (code HTTP, délai dépassé, erreur, 500 caractères de réponse) ; « sans_reponse » 10 minutes après le délai de 300 s |
| `controle-brief` (lot 9.5) | minute 30, n'agit qu'à 10 h 30 de Paris | contrôle du brief (§7.5), type « horaire » |
| `rattrapage-collectes` | minute 30 | relance une fois une source sans aucune ligne `collect_runs` depuis le début de l'heure (type « rattrapage ») |

La table ne contient ni adresse ni en-tête : jamais de secret. Elle n'est lisible que dans l'éditeur
SQL du tableau de bord Supabase (rôle `postgres`).

### 9.1 Lire le journal (une requête)

Les 24 dernières heures, heure de Paris, du plus récent au plus ancien :

```sql
select to_char(d.declenche_le at time zone 'Europe/Paris', 'DD/MM HH24:MI') as declenche_paris,
       d.cible, d.type, d.statut, d.code_http, d.delai_depasse, d.message_erreur,
       left(d.extrait_reponse, 120) as extrait
  from public.declenchements d
 where d.declenche_le > now() - interval '24 hours'
 order by d.id desc;
```

Lecture : `recu` + `200` : la route a répondu ; `recu` + autre code (401, 500, page de connexion
Vercel…) : la route a refusé ou échoué, l'extrait dit pourquoi ; `recu` + `delai_depasse` : pas de
réponse en 300 s ; `recu` + `message_erreur` sans code : échec réseau de `pg_net` ; `sans_reponse` :
`pg_net` n'a rien écrit du tout ; `en_attente` : moins de 15 minutes, normal.

### 9.2 Recette (heures anormales seulement)

Une ligne par heure et par source **anormale** depuis le premier déclenchement journalisé : réponse
horaire autre que `recu 200`, aucune ligne `collect_runs` avant la minute 30, rattrapage lancé, ou
aucune ligne dans toute l'heure. Une heure saine n'apparaît pas ; résultat vide = tout va bien.

```sql
with debut as (
  select date_trunc('hour', min(declenche_le)) as t0 from public.declenchements where type = 'horaire'
), heures as (
  select h from debut, generate_series(debut.t0, date_trunc('hour', now()) - interval '1 hour', interval '1 hour') as h
), grille as (
  select h, c.cible,
         (select d.statut || coalesce(' ' || d.code_http, '') || case when d.delai_depasse then ' (délai dépassé)' else '' end
            from public.declenchements d where d.cible = c.cible and d.type = 'horaire' and d.heure = h order by d.id limit 1) as horaire,
         exists (select 1 from public.collect_runs r where r.source = c.cible and r.started_at >= h and r.started_at < h + interval '30 minutes') as ligne_avant_30,
         (select d.statut || coalesce(' ' || d.code_http, '')
            from public.declenchements d where d.cible = c.cible and d.type = 'rattrapage' and d.heure = h) as rattrapage,
         exists (select 1 from public.collect_runs r where r.source = c.cible and r.started_at >= h and r.started_at < h + interval '1 hour') as ligne_dans_l_heure
    from heures, (values ('airtable'), ('aircall'), ('flunter')) as c(cible)
)
select to_char(h at time zone 'Europe/Paris', 'DD/MM HH24"h"') as heure_paris, cible, horaire, ligne_avant_30, rattrapage, ligne_dans_l_heure
  from grille
 where horaire is distinct from 'recu 200' or not ligne_avant_30 or rattrapage is not null or not ligne_dans_l_heure
 order by h, cible;
```

Attendu : pour chaque ligne, `rattrapage` renseigné quand `ligne_avant_30` est faux, et
`ligne_dans_l_heure` vrai. L'heure en cours n'est pas comptée.

### 9.3 Suspendre (maintenance)

Suspendre aussi le rattrapage, sinon il relance à la minute 30 la collecte suspendue :

```sql
select cron.alter_job(jobid, active := false) from cron.job where jobname like 'collecte-%' or jobname = 'rattrapage-collectes';
```

```sql
select cron.alter_job(jobid, active := true) from cron.job where jobname like 'collecte-%' or jobname = 'rattrapage-collectes';
```

## 10. Absences et alertes d'activité (lot 8 bis)

### 10.1 Saisir une absence

Page **Réglages**, section « Absences des commerciaux » : choisir le commercial (actifs hors « Hors
dashboard »), la date de début et la date de fin, **incluses**, en jours entiers, puis « Ajouter
l'absence ». Une absence d'un seul jour a le même jour en début et en fin. Les dates d'une absence se
modifient sur sa ligne ; pour changer de commercial, supprimer puis ajouter. Refusé, à l'écran comme en
base : fin avant le début, chevauchement avec une autre absence du même commercial. Chaque ajout,
modification ou suppression entre au journal des réglages (« Absence : <nom> », avant, après, qui,
quand). Une saisie faite à la main dans l'éditeur SQL est journalisée aussi, auteur « SQL : » suivi du
rôle.

Effets : voir la règle C27 du cadrage (pas d'alerte d'appels ce jour-là, « En congé » dans le brief,
jour exclu des moyennes de la semaine et de la série « jours sans vente » de l'alerte).

### 10.2 Nouveaux réglages

Dans la page Réglages, journalisés comme les autres :

- **heure limite du premier appel** (11:00) : premier appel sortant du dernier jour ouvré strictement
  après cette heure de Paris → alerte « premier appel tardif » ;
- **seuil de baisse d'activité** (30 %) : appels passés du dernier jour ouvré inférieurs ou égaux à la
  moyenne × (1 − seuil) → alerte « activité en baisse » ;
- **minimum de jours pour la moyenne d'activité** (5 jours ouvrés) : en dessous, l'alerte « activité
  en baisse » n'est pas évaluée et le journal dit pourquoi.

Les deux alertes partent avec le brief du matin (bloc « Activité du … » puis « Alertes du jour »),
jamais en message séparé. Si la collecte Aircall ou Flunter est en retard, elles ne sont pas évaluées
et le brief le dit ; le brief du CA part quand même.

### 10.3 Recette

Locale, avant la migration en production : `npm run recette:lot8bis` (lecture seule sur Airtable,
Aircall et Flunter ; écritures dans une base locale jetable seulement), attendu « écarts au total :
0 ». Après la migration : saisir une absence de test, la voir dans la liste et au journal, la
supprimer, puis vérifier la ligne de suppression au journal.

## 11. Documents d'un dépôt public (lot 9)

Le dépôt est public : aucun montant en euros, aucun email et aucun nom de commercial dans un `.md`.

| Contrôle | Où | Secret |
|---|---|---|
| Montant en euros (sauf zéro et l'exemple « 1 234,56 € ») | `npm test`, `tests/configuration/documents-publics.test.ts` | aucun |
| Email, dans tout le dépôt | `npm test`, `tests/configuration/aucun-email.test.ts` | aucun |
| Nom de commercial | workflow « Noms », `scripts/controle-noms.ts` | `NOMS_COMMERCIAUX` |

**Créer le secret** (une fois, avant la première PR du lot 9) : GitHub › **Settings** › **Secrets and
variables** › **Actions** › **New repository secret**, nom `NOMS_COMMERCIAUX`, valeur : une personne
par ligne, prénom puis nom, comme dans la table Commerciaux d'Airtable. Sans ce secret, le contrôle
échoue. **Le mettre à jour à chaque arrivée** ; garder les anciens noms dans la liste.

Le journal donne le fichier et la ligne, jamais le nom. Limites : un surnom, une faute de frappe, un
mot de moins de 3 lettres ou un montant écrit sans son unité ne sont pas vus.
