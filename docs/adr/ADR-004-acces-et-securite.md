# ADR-004 — Accès restreint

- Statut : **acceptée, amendée le 16/12/2026 (décisions de Déthié), appliquée par le lot 7**.
  Historique : reportée le 08/12/2026 (décision de Déthié) pour avancer la construction ; seule la
  partie « les routes de collecte n'acceptent que `CRON_SECRET` » s'appliquait depuis le lot 1.
  L'amendement du 16/12/2026 remplace la connexion Google par une connexion par lien ou code envoyé
  par email, garde la liste `DASHBOARD_EMAILS` en variable d'environnement et le domaine `medere.fr`,
  et donne aux deux personnes de la liste le droit de modifier les réglages.

## Contexte

Le dashboard affiche le CA et les performances nominatives de chaque commercial. Le brief exige
qu'il reste privé : aucun classement visible par l'équipe. Sur l'agent mail DPC, la sécurité avait été
ajoutée après les données ; ici, une adresse Vercel transmise par erreur exposerait immédiatement des
données sensibles.

## Décision (amendée le 16/12/2026)

- **Connexion** : lien ou code envoyé par email, par **Supabase Auth** (aucun mot de passe, aucun
  nouveau fournisseur), avec la bibliothèque officielle `@supabase/ssr` (0.12.7, étiquette npm
  `latest` au 16/12/2026) côté serveur. Remplace la connexion Google.
- **Liste fermée** : variable d'environnement `DASHBOARD_EMAILS` (contrôle d'accès, règle « Où se
  règle quoi » de `CLAUDE.md`), jamais dans le dépôt. Pas de table de liste en base (décision du
  16/12/2026).
- **Domaine** : un email est autorisé seulement s'il est dans `DASHBOARD_EMAILS` **et** se termine par
  `@medere.fr`. Une adresse d'un autre domaine saisie par erreur dans la variable reste refusée.
- **Personnes** : deux, toutes deux avec le droit de modifier les réglages (amende la feuille de route,
  qui disait « la directrice commerciale seule »).
- **Pas d'inscription libre** : création de compte désactivée dans Supabase (« Allow new users to sign
  up ») et dans le code (`shouldCreateUser: false`). Une adresse hors liste ne reçoit aucun lien, et le
  message affiché est le même que pour une adresse autorisée.
- **Contrôle côté serveur, à chaque requête** : chaque page et chaque action serveur appelle
  `exigerAcces()` avant toute lecture de données ; la liste est relue à chaque appel, donc une session
  encore valide d'un email retiré de la liste est refusée dès la requête suivante (après le
  redéploiement qui applique la nouvelle valeur de la variable). Le proxy de Next.js 16
  (`src/proxy.ts`, convention qui remplace `middleware.ts`) ne fait qu'une redirection rapide et le
  rafraîchissement du jeton ; il ferme la session d'un email refusé.
- **Session** lue par `getClaims()` (jeton vérifié), jamais `getSession()` côté serveur (doc Supabase
  « Setting up Server-Side Auth for Next.js »).
- **Renouvellement de la session** (lot 9.7b) : le proxy seul le fait, une demande à la fois par session et par serveur
  (`src/lib/acces/renouvellement.ts`) ; un refus 409, venu d'un autre serveur, est redemandé un peu plus tard.
- **Lectures gardées** (lot 9.7b) : seulement côté serveur, jamais une page entière ; `exigerAcces()` passe avant, même quand le
  résultat est déjà gardé (`src/lib/lectures-gardees.ts`).
- **Cookies de session** : `httpOnly`, `secure`, `sameSite=lax`, durée 7 jours glissants ; jeton
  d'accès Supabase à 1 heure (valeur par défaut recommandée par la doc « User sessions »).
- **Routes de pg_cron** (`/api/collecte/[source]`, `/api/alertes`) : `CRON_SECRET` seul, sans session ;
  elles ne passent pas par le proxy.
- **Données** : toujours lues côté serveur avec la clé secrète ; RLS inchangée, aucune politique ;
  rien n'est lu depuis le navigateur. La clé publiable n'est lue que par le serveur, pour Supabase Auth.
- **En-têtes** sur toutes les réponses : `X-Frame-Options: DENY`, `frame-ancestors 'none'`,
  `X-Robots-Tag: noindex, nofollow`, `nosniff`, `Referrer-Policy: same-origin`.

## Options écartées

| Option | Raison |
|---|---|
| Connexion Google (décision initiale) | Remplacée le 16/12/2026 par Déthié : lien ou code par email, sans nouveau fournisseur |
| Liste des personnes dans une table en base | Refusée le 16/12/2026 : un contrôle d'accès est une variable d'environnement (`CLAUDE.md`, « Où se règle quoi ») |
| Contrôle dans le proxy ou dans une mise en page seulement | Le guide « Authentication » de Next.js demande de vérifier au plus près des données et dans chaque action serveur |
| Cookies par défaut de `@supabase/ssr` | `httpOnly: false` et 400 jours (`utils/constants.js:6-10`) |

## Conséquences

- Tests : `tests/acces/*.test.ts`, `tests/reglages/*.test.ts`, `tests/base/reglages-journal.test.ts` ;
  une adresse `medere.fr` hors liste et une adresse de la liste d'un autre domaine sont refusées,
  page, action et proxy compris. Le lot n'est clos qu'avec une **capture de la production** refusant
  un compte hors liste (procédure : `docs/mise-en-service.md`, §8.6).
- Ajouter ou retirer quelqu'un : modifier `DASHBOARD_EMAILS` dans Vercel **et redéployer**, et créer
  ou supprimer son compte dans Supabase Auth. Personne ne peut s'accorder l'accès depuis l'interface.
- Le service d'email intégré de Supabase n'envoie qu'aux membres de l'équipe du projet Supabase, à
  2 emails par heure, et n'est pas prévu pour la production (doc « Send emails with custom SMTP ») :
  voir le rapport du lot 7 et `docs/mise-en-service.md`, §8.4.
