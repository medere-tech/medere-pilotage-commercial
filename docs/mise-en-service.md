# Mise en service et restauration

Procédures du lot 1 (08/12/2026, §2 et §5 revus le 09/12/2026), pour Déthié. Poste Windows, Windows PowerShell 5.1 : une commande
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
| `SUPABASE_PUBLISHABLE_KEY` | `.env.local` seulement | clé publiable `sb_publishable_…` ; **non lue** par l'application |
| `CRON_SECRET` | `.env.local`, Vercel, Vault Supabase (`cron_secret`) | au moins 32 caractères aléatoires, même valeur aux trois endroits |
| `AIRTABLE_TOKEN` | `.env.local` | jeton Airtable en lecture seule, pour `npm run ids:verify` |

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
par le §2 avec les autres. Elle active `pg_cron` et `pg_net` et crée trois tâches horaires
(`collecte-airtable`, `collecte-aircall`, `collecte-hubspot`, minute 0). Chaque tâche lit, **au
moment où elle s'exécute**, deux secrets dans Supabase Vault : `collecte_url_base` (adresse de
production) et `cron_secret` (valeur de `CRON_SECRET`). Ni l'un ni l'autre n'est dans le dépôt.

Tant que ces secrets n'existent pas, chaque tâche échoue toutes les heures avec le message
« secret Vault collecte_url_base ou cron_secret absent », visible dans `cron.job_run_details`, et
n'envoie rien. C'est voulu : ne créer les secrets **qu'une fois l'application en production**, sinon
`pg_net` appellerait une adresse inexistante.

1. Dans Vercel, déclarer `SUPABASE_URL`, `SUPABASE_SECRET_KEY` et `CRON_SECRET` (production), puis
   redéployer.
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
