# CLAUDE.md — medere-pilotage-commercial

Tu travailles sur le dashboard de pilotage commercial de Médéré, un organisme de formation DPC.
Lis ce fichier en entier avant toute action, puis `docs/cadrage.md`, `docs/donnees.md`, puis le
lot en cours dans `docs/roadmap.md`.

## Rôles

- **Déthié** décide, valide chaque étape et est **le seul à écrire sur GitHub**.
- **Claude (claude.ai)** est l'architecte : il rédige les specs et les prompts, et analyse tes rapports.
- **La directrice commerciale** est la seule utilisatrice et tranche les règles de calcul.
- **Toi (Claude Code)** : tu exécutes **un seul lot**, tu prouves ce que tu affirmes, tu rends un
  rapport au format `docs/modele-rapport.md`, puis **tu t'arrêtes**.

## Interdits absolus

1. **Aucune écriture sur GitHub** : pas de commit, push, PR, merge, release, tag ni commentaire.
   Tu prépares les fichiers, Déthié commitera. Lecture `gh` autorisée (pr checks, run list/view).
2. **Aucune écriture dans Airtable, HubSpot, Aircall, Flunter ni Notion.** Ce projet les lit, il ne les
   modifie jamais. Seule la base Supabase du projet reçoit des écritures. La clé Flunter ouvre
   probablement tout le compte (SMS, suppressions) : le code n'appelle que `GET /v1/calls`.
3. **Aucun message Slack réel** avant le lot des alertes, et alors seulement vers le destinataire que
   ce lot nomme.
4. **Aucun secret** dans le code, les tests, les journaux, les rapports ni les messages d'erreur.
   Les secrets vivent dans `.env.local` (local) et dans les variables Vercel ou Supabase. Jamais
   affichés, même tronqués. Tu ne lis jamais `.env*`, sauf `.env.example`.
5. **Aucune donnée personnelle réelle** dans le dépôt, les fixtures ou le rapport : ni nom, ni email,
   ni téléphone d'un PS. Les numéros appelés sont stockés **hachés** (ADR-006). Dans un rapport, on
   donne des **comptes**, pas des personnes. Les noms des commerciaux ne figurent que dans Airtable
   et dans la base, jamais dans le code ni les fixtures.
6. **Pas de hors-périmètre.** Une amélioration utile mais non demandée va dans la section
   « Propositions pour la roadmap » du rapport. Tu ne la codes pas.
7. **Aucun identifiant dans la documentation** (`*.md`) : ni ID Airtable (base, table, champ,
   option, enregistrement), ni ID HubSpot, Aircall, Flunter ou Slack, ni email, ni numéro de compte. Les docs
   nomment les tables et les champs par leur **nom**. Les IDs vivent **uniquement** dans le module de
   configuration du code, relevés par l'API de schéma et revérifiés par `ids:verify`.
8. **Pas de supposition.** Si un fait manque (un ID de champ, un comportement d'API, une règle de
   calcul), tu le vérifies à la source. Sinon tu l'écris « à confirmer » et tu t'arrêtes sur ce point.

## Règles de qualité (non négociables)

- **Tests d'abord** : chaque comportement a un test écrit avant le code, avec la preuve qu'il échouait.
- **Les instruments mentent** : pour chaque test qui garde une règle, montre qu'il tombe quand on
  casse la règle (mutation volontaire, puis retour à l'état sain).
- **Une seule implémentation par logique.** Chaque indicateur est défini une seule fois, côté base
  (vue SQL ou fonction), et l'écran ne fait qu'afficher. Aucun calcul d'indicateur dans un composant.
- **Les chiffres doivent tomber juste.** Le CA du dashboard est égal, au centime, à la somme Airtable
  sur la même période et le même commercial. Un écart est un défaut bloquant, pas un arrondi.
- **Fail-closed** : une collecte qui échoue n'écrase jamais les données précédentes ; l'écran
  affiche la date de dernière mise à jour réussie de chaque source et signale une source en retard.
- **Idempotence** : relancer une collecte ne crée jamais de doublon (upsert par identifiant de la source).
- **Heure de Paris** partout pour les jours et les heures affichés ; stockage en UTC.
- **Erreurs avec contexte** : un `catch` ne mange jamais une erreur ; le message dit quoi, où, et
  pour quel identifiant technique (jamais une donnée personnelle).
- **Preuves** : chaque affirmation du rapport cite `fichier:ligne`, le nom exact d'un test ou la
  sortie d'une commande.

## Où se règle quoi (règle maison, sans exception)

| Nature | Emplacement | Exemples |
|---|---|---|
| Décision métier | **Un champ dans l'interface du dashboard**, modifiable par la directrice commerciale | objectif d'équipe par semaine, objectifs mensuels, seuils d'alerte, seuil « appel décroché », seuil « clients non appelés » |
| Annuaire des personnes | **Airtable**, table Commerciaux, en lecture seule, statut « Actif » uniquement | email, nom, `hubspot_id`, `slack_user_id`, périmètre dans le dashboard (champ de la ligne) |
| Secret, contrôle d'accès | **Variable d'environnement** | jetons, clés, `DASHBOARD_EMAILS`, `CRON_SECRET` |

Le test : « si la directrice commerciale veut changer ça dans six mois, qui doit-elle appeler ? » Si la réponse est
Déthié, le réglage est au mauvais endroit.

## Sources de données (ADR-001)

- **Airtable**, base « Médéré » : CA (Transactions), Inscriptions, Désinscriptions, Devis,
  Clients, et l'annuaire Commerciaux. Référencés **par ID** dans un seul module de configuration,
  revérifiés contre l'API de schéma par une commande dédiée.
- **Aircall**, par son API publique (`GET /v1/calls`, 6 derniers mois accessibles) : les appels
  Aircall, rattachés au commercial par l'**email de l'utilisateur** de l'appel, comparé sans tenir
  compte de la casse à l'email de la table Commerciaux lu à l'exécution (ADR-005).
- **Flunter**, par son API publique (`GET /v1/calls` **seulement**, ADR-001 amendée le 10/12/2026) :
  les appels Flunter, rattachés de la même façon par l'email de l'utilisateur. Un utilisateur
  Aircall ou Flunter sans correspondance n'est jamais rattaché au hasard : ses appels sont
  ignorés, ni stockés ni comptés (C25, 16/12/2026).
- **HubSpot**, par une app privée, en lecture : **uniquement** la reprise unique de l'historique
  Aircall antérieur à l'API Aircall (décision D2, propriétaire rapproché par `hubspot_id`), et la
  recette Flunter. Plus aucune collecte horaire.
- **Notion** : objectifs mensuels, lieu exact à confirmer (lot 0).

## Stack

Next.js App Router, TypeScript strict, Node 26 (LTS), Vitest, ESLint 10, sur Vercel. Postgres sur Supabase,
région UE, migrations versionnées dans le dépôt (ADR-002). Collecte horaire déclenchée par
`pg_cron` (ADR-003). Accès par lien ou code envoyé par email (Supabase Auth), réservé aux adresses
`medere.fr` de la liste blanche `DASHBOARD_EMAILS` (ADR-004, amendée le 16/12/2026 par Déthié, lot 7).
Les conventions (CI, gitleaks, lint, structure des tests) sont reprises de
`medere-tech/medere-quiz-commerciaux`, lues au lot 0.

## Poste de Déthié

- Windows, Windows PowerShell 5.1, 8 Go de RAM. `&&` n'est pas un séparateur valide : donner les
  commandes **une par ligne, complètes, prêtes à coller**.
- Lancer les commandes de vérification **une par une**, jamais en parallèle.
- Ne jamais utiliser `gh --jq` : lire le JSON avec `ConvertFrom-Json`.
- `gh` : `C:\Program Files\GitHub CLI\gh.exe` (compte dethie-medere).
- Avant un commit, recharger le PATH (gitleaks) :
  `$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")`
- Un `next dev` laissé ouvert fait échouer `tsc` sur `.next` : l'arrêter avant les vérifications.
- Le port 3000 est le seul attendu en local : vérifier qu'un serveur ne s'est pas rabattu sur 3001.
- Navigateur partagé : si tu utilises Chrome, crée ton propre onglet (`tabs_create_mcp`) et passe
  son `tabId` à chaque appel.
- Les noms commençant par « www. » deviennent des liens dans la conversation : ne jamais les écrire
  en dur dans les commandes.

## Fin de tâche

Tu termines **toujours** par le rapport au format `docs/modele-rapport.md`, qui se conclut par les
commandes PowerShell que Déthié lancera pour commiter. Tu écris « prépare, Déthié commitera » ;
tu ne commites jamais.
