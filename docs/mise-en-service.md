# Mise en service et restauration

Procédures du lot 1 (08/12/2026), pour Déthié. Poste Windows, Windows PowerShell 5.1 : une commande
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

## 2. Appliquer les migrations (CLI Supabase)

Les migrations sont dans `supabase/migrations/`, appliquées dans l'ordre de leur horodatage. La CLI
les enregistre dans `supabase_migrations.schema_migrations` et ne rejoue jamais une migration déjà
appliquée (documentation « Push new migrations to the remote database »). La CLI est lancée par `npx`,
à une version fixée.

Créer `supabase/config.toml` (une seule fois ; répondre « N » aux questions sur VS Code) :

```powershell
npx supabase@3.5.0 init
```

Se connecter (ouvre le navigateur pour créer un jeton d'accès personnel, stocké par la CLI) :

```powershell
npx supabase@3.5.0 login
```

Lier le dépôt au projet (la CLI demande le mot de passe de la base, défini à la création du projet) :

```powershell
npx supabase@3.5.0 link --project-ref <référence-du-projet>
```

Voir ce qui sera appliqué, sans rien appliquer :

```powershell
npx supabase@3.5.0 db push --dry-run
```

Appliquer :

```powershell
npx supabase@3.5.0 db push
```

Contrôle dans l'éditeur SQL du tableau de bord : les deux migrations sont enregistrées, les dix
tables du schéma `public` existent, avec la RLS activée et aucune politique.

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
- *Aucune sauvegarde automatique* : en cas de perte, recréer un projet en région UE, rejouer le §2
  (les migrations reconstruisent le schéma et la planification), puis recréer les secrets Vault
  (§3, étape 3). Les tables brutes se reconstruisent par
  la collecte depuis les sources (lots 2 et 3) ; l'historique de `collect_runs` est perdu.

**Plan Pro** : sauvegardes automatiques planifiées (documentation « Database Backups »). La procédure
de restauration depuis une sauvegarde sera écrite au passage au plan Pro.

## 5. Vérifier les IDs Airtable

```powershell
npm run ids:verify
```

Compare chaque ID de `src/lib/airtable/ids.ts` (tables, champs, types, options de select) à l'API de
schéma Airtable, en lecture seule. Code de sortie 1 et liste des anomalies, par nom, si une table,
un champ ou une option a disparu, a été renommé, a changé de type, ou si un select a reçu une option
que le code ne connaît pas. Pour reprendre un nouveau relevé : `npm run ids:generer` (lit
`exports/ids-releves.json`), puis `npm run ids:verify`.
