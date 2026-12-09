# ADR-007 — Migrations appliquées par la CI

- Statut : accepté (09/12/2026, décision de l'architecte). Complète ADR-002 (« aucune modification
  de schéma à la main en production »).

## Contexte

Constaté le 09/12/2026 sur le poste de Déthié :

- la CLI Supabase 3.5.0 vise **la base locale par défaut** : `db push` sans `--remote` ne touche
  pas le projet hébergé (guide Supabase « Migrating to CLI v3 » : « Database commands target your
  local stack by default. Add `--remote` to reach your hosted project ») ;
- sur le Wi-Fi du bureau, le port 5432 de la base ne répond pas ; sur un partage de connexion, il
  répond, mais `db push --remote --dry-run` échoue (« Connection terminated unexpectedly ») ;
- aucune migration n'est appliquée : l'historique des migrations du projet est vide (relevé en
  lecture le 09/12/2026).

Supabase recommande, pour la production, d'appliquer les migrations par un pipeline CI plutôt que
depuis un poste : « In a production environment, we recommend using a CI/CD pipeline to deploy new
migrations with GitHub Actions rather than deploying from your local machine » (guide « Managing
Environments », `https://supabase.com/docs/guides/deployment/managing-environments`).

## Décision

- Les migrations de production sont appliquées **par GitHub Actions**, workflow
  `.github/workflows/migrations.yml`, jamais depuis un poste. Le poste ne garde qu'une voie de
  secours documentée (`docs/mise-en-service.md`, §2.4), avec `--remote`.
- **PR qui touche `supabase/**`** : essai à blanc, `supabase db push --dry-run --remote`.
- **Push sur `main` qui touche `supabase/migrations/**`, ou lancement manuel** : application,
  `supabase link` puis `supabase db push --yes --remote` (commandes du guide), dans l'environnement
  GitHub **« production »**, depuis `main` seulement (condition du job et règle de branche de
  l'environnement).
- CLI **3.5.0** installée par l'action officielle `supabase/setup-cli` (v3.2.0), version exacte ;
  la même version est citée par la documentation. 3.5.0 est la dernière stable au 09/12/2026 :
  étiquette npm `latest` du paquet `supabase` et release GitHub « latest » de `supabase/cli`
  (les versions 3.6.0-beta et 4.0.0-next sont des préversions).
- Actions épinglées par **empreinte de commit**, comme `verification.yml`.
- **Permissions minimales** : `contents: read`, nulle part élargies.
- **Concurrence** : un seul déploiement à la fois (groupe fixe `migrations-production`), jamais
  annulé en cours (`cancel-in-progress: false`).
- **Secrets** : `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_ID`, secrets
  du dépôt, lus par l'environnement du job, jamais en argument d'une commande ; la CLI ne tourne
  jamais en `--debug`. Jeton d'accès **limité au projet**, avec les seuls droits que Supabase
  cite pour `supabase link` : Project settings, API keys et API key secrets, en lecture seule
  (pages « Managing Environments » et « Personal Access Tokens »).
- **Dépôt public** : jamais le déclencheur de PR qui s'exécute avec les secrets de la branche de
  base ; GitHub ne transmet aucun secret aux PR venues d'un fork, et le job d'essai les ignore
  (condition sur le dépôt d'origine de la PR).
- Ces règles sont figées par `tests/ci/migrations.test.ts` ; chacune a été cassée une fois pour
  prouver que son test la garde (rapport du 09/12/2026).

## Options écartées

| Option | Raison |
|---|---|
| Appliquer depuis le poste | Dépend du réseau du jour (constat ci-dessus) ; aucune trace partagée ; contraire à la recommandation Supabase |
| Secrets dans l'environnement « production » seulement | L'essai à blanc des PR ne pourrait pas les lire : un job de PR ne peut pas entrer dans un environnement réservé à `main` |
| Ne pas lier le projet (`db push --remote=<référence>`, autre exemple de la documentation Supabase) | Écarté pour suivre à la lettre le guide « Managing Environments » demandé par l'architecte ; reste possible si l'on veut retirer les droits de lecture des clés d'API au jeton |
| `supabase/setup-cli` sans version (lecture du verrou npm, sinon `latest`) | `supabase` n'est pas une dépendance du projet : on aurait `latest`, qui change sans prévenir |

## Conséquences

- La première application se lance **à la main** (« Run workflow » sur `main`) : la PR qui crée ce
  workflow ne touche pas `supabase/migrations/`.
- Les trois secrets et l'environnement doivent exister **avant** la première PR qui touche
  `supabase/` : sans eux, l'essai à blanc échoue (procédure : `docs/mise-en-service.md`, §2.1).
- **Risque accepté** : les secrets sont des secrets du dépôt, lisibles par tout workflow exécuté
  depuis une branche du dépôt, donc par toute personne qui peut y pousser. Aujourd'hui, seul Déthié
  écrit sur GitHub. L'environnement « production » protège l'**acte** d'appliquer (branche `main`,
  approbation facultative), pas la valeur des secrets. Le mot de passe de la base donne tous les
  droits sur le schéma : à reconsidérer si d'autres personnes obtiennent l'écriture sur le dépôt
  (voir rapport, propositions).
- La connexion directe à la base n'existe qu'en IPv6 au plan gratuit (documentation « Connecting
  to Postgres », tableau des modes de connexion). Que les runners GitHub hébergés n'aient pas
  d'IPv6 est **à confirmer** (non trouvé dans la documentation GitHub le 09/12/2026). Si l'IPv6
  manque, la CLI 3.5.0 se replie sur le pooler IPv4 (`apps/cli/src/command-internal/pooler-fallback.ts`
  de la CLI, message « Retrying via the IPv4 connection pooler ») ; c'est ce chemin qu'emprunte
  l'exemple CI de Supabase. **À confirmer** par le premier essai à blanc réel.
- Diagnostic de la coupure locale (lecture seule, 09/12/2026) : l'adresse de connexion directe du
  projet ne publie **qu'un enregistrement IPv6** (AAAA, aucun A), et le poste, sur le réseau du
  moment, n'a ni passerelle ni adresse IPv6 globale ; le port 5432 n'y répond pas. Le blocage du
  bureau s'explique donc par l'absence d'IPv6, pas nécessairement par un filtrage du port. L'échec
  sur partage de connexion (connexion TCP établie puis fermée par le serveur) n'a **pas** de cause
  prouvée : entrée ouverte dans `docs/roadmap.md`.
