# Feuille de route

Un lot à la fois. Un lot n'est commencé que lorsque le précédent est accepté par Déthié.
Chaque lot se fait sur sa propre branche (`lot-N-nom`), avec une PR en brouillon ; fusion en
« Squash and merge » uniquement. Les lots 2 à 6 suivent l'ordre de livraison du brief de la directrice commerciale.

| Lot | Nom | État |
|---|---|---|
| 0 | Reconnaissance (lecture seule) | **Fait (08/12/2026)** — `docs/reconnaissance.md` |
| 1 | Socle : application, base, collecte planifiée vide | **En cours** |
| 2 | CA : collecte Airtable, écran quotidien CA, vue semaine | **En cours (09/12/2026)** |
| 3 | Appels : collecte Aircall et Flunter, fusion, indicateurs d'activité | À faire |
| 4 | Objectifs, comparaisons M-1 et N-1, historique 12 mois | **En cours (11/12/2026)** — partie non bloquante livrée ; objectifs mensuels en attente de Q7 |
| 5 | KPI de priorité 1 et alertes Slack | **En cours (11/12/2026)** — partie Airtable livrée ; conversion appel → vente reprise au lot 8 ; alertes d'activité en attente |
| 6 | KPI de priorité 2 et 3 | À faire |
| 7 | Accès restreint (ADR-004, amendée le 16/12/2026) et écran des réglages | **En cours (16/12/2026)** — capture de production à faire par Déthié |
| 7 bis | Fiabilité des déclenchements pg_cron (ADR-003 amendée le 18/12/2026) | **En cours (18/12/2026)** — recette en production à faire par Déthié |
| 8 | Année glissante des clients (C17, C23 amendées) et conversion appel décroché → vente (C26) | **En cours (21/12/2026)** — livré pour revue ; recette en production après la migration |
| 8 bis | Absences des commerciaux (C27) et alertes d'activité : premier appel tardif, activité en baisse (C18 amendée) | **En cours (21/12/2026)** — livré pour revue ; recette en production après la migration |
| 8 ter | Qualité de ce que voit la directrice commerciale : page Alertes sans doublon, textes propres, période personnalisée dans la vue détaillée (C18, C22, C24 et C26 amendées) | **En cours (22/12/2026)** — livré pour revue ; recette locale à 0 écart |
| 9 | Intégration de la maquette ; partie A : dépôt public nettoyé et contrôlé (montants, emails, noms) | **En cours (28/12/2026)** : partie A, 9.1, 9.2 et 9.3.1 fusionnées ; conformité à la maquette, 9.3.2a et 9.3.2b fusionnées ; 9.3.2c livrée pour revue |

---

## Lot 0 — Reconnaissance (lecture seule)

**But** : vérifier chaque hypothèse du cadrage et de `docs/donnees.md` contre les vraies sources,
avant d'écrire une ligne de code.

**Autorisé** : lecture Airtable (API de schéma et d'enregistrements), lecture HubSpot, lecture Aircall
si la clé est disponible, lecture des documentations officielles, lecture du dépôt
`medere-tech/medere-quiz-commerciaux`. **Interdit** : toute écriture, tout code dans `src/`.

**Livrables** : `docs/reconnaissance.md`, avec :
1. Chaque ID de `docs/donnees.md` confirmé ou corrigé, avec la sortie de l'API de schéma.
2. **Aircall** : authentification, endpoint de liste des appels, champs disponibles (début, décroché,
   fin, durée, direction, utilisateur, numéro, tags), pagination, limite de débit, profondeur
   d'historique accessible (il faut au moins janvier 2025 pour N-1). Identifiant de chaque commercial
   actif dans Aircall. Si la clé n'est pas encore disponible : documentation officielle citée,
   marqué « à confirmer ».
3. **Flunter dans HubSpot** : sur au moins 500 appels, la grammaire exacte du texte `hs_call_body`
   (variantes, langues, champs manquants), la liste complète des qualifications, la cohérence
   « Effectué par » ↔ `hubspot_owner_id`. Q2 : la durée inclut-elle la sonnerie ? (comparer avec un
   appel dont on connaît la durée, à organiser avec Déthié.)
4. **Doublons Aircall/Flunter** (Q4) : sur 30 jours, nombre de paires même commercial + même numéro
   à moins de 1, 2 et 5 minutes, avec la direction et la durée de chacun. Conclusion chiffrée.
5. **CA** (Q6) : sur 3 cas réels, une transaction « Devis » et l'inscription qui en découle sont-elles
   deux transactions ? Le total d'une semaine connue recalculé depuis Transactions, à comparer avec
   ce que la directrice commerciale voit (Déthié fournit le chiffre).
6. **Historique** : profondeur de Transactions (N-1 demande au moins décembre 2024 → décembre 2025).
7. Liste des **jours fériés** français avec sa source officielle, et la règle pour les années suivantes.
8. Spécification des **champs à ajouter à la table Commerciaux** (« Périmètre dashboard »,
   « aircall_user_id ») : type, valeurs, valeur proposée pour chaque actif.
9. Conventions de `medere-quiz-commerciaux` à reprendre (CI, gitleaks, lint, Vitest, structure).
10. Une liste de **constats bloquants** et de **propositions pour la roadmap**.

**Terminé quand** : chaque affirmation cite sa source (sortie d'API, `fichier:ligne`, URL de doc).

## Lot 1 — Socle

**But** : une application avec une base vide et une collecte planifiée qui tourne à vide.
Décision de Déthié du 08/12/2026 : pas de restriction d'accès à ce lot (ADR-004 reportée, lot 7) ;
Supabase sur le plan gratuit pendant la construction (ADR-002 amendée).

**Contenu** :
- Next.js App Router, TypeScript strict, Vitest, ESLint, CI sur PR et main, gitleaks, `.gitattributes`.
- Supabase : projet en région UE (plan gratuit), migrations SQL versionnées, appliquées par la CI et
  jamais depuis un poste (ADR-007, 09/12/2026), schéma des tables brutes par source
  (`airtable_transactions`, `airtable_devis`, …, `aircall_calls`, `hubspot_flunter_calls`), table
  `collect_runs` (source, début, fin, statut, nombre de lignes, message d'erreur), RLS activée sans
  aucune politique d'accès public (ADR-002).
- Collecte : route protégée par `CRON_SECRET`, appelée chaque heure par `pg_cron` + `pg_net` (ADR-003) ;
  à ce lot, elle n'écrit qu'une ligne dans `collect_runs`. La planification est une migration
  versionnée et idempotente ; l'adresse Vercel et `CRON_SECRET` sont lus dans Vault à chaque
  exécution et créés à la main après le premier déploiement (ADR-003 amendée).
- Clés Supabase au nouveau format : `SUPABASE_SECRET_KEY` (et `SUPABASE_PUBLISHABLE_KEY`, non lue).
- Module unique de configuration des IDs Airtable et commande `ids:verify` contre l'API de schéma
  (options de select comprises) : un renommage est un avertissement, un ID disparu un échec.
  Lecture Airtable par ID (`returnFieldsByFieldId`), options traduites par le schéma lu à
  l'exécution, propriétés HubSpot par nom interne (ADR-001 amendée).
- Versions : Node 26 (LTS), ESLint 10, dernières versions stables des dépendances, `engine-strict`.
- Page d'accueil : l'heure de dernière collecte réussie par source.

**Terminé quand** : la définition de terminé est remplie et, une fois l'application déployée et
`pg_cron` branché, `collect_runs` montre au moins 3 exécutions horaires consécutives.

## Lot 2 — CA (étape 1 du brief)

**But** : l'écran quotidien et la vue semaine **sur le CA**, justes au centime.

**Contenu** : collecte Airtable (Transactions, Commerciaux actifs, Devis) en upsert par ID
d'enregistrement, avec suppression des enregistrements disparus ; rapprochement `deal_closer` →
commercial (ADR-005) ; blocs équipe, freelances, non attribué (cadrage §2) ; vues SQL du CA du jour,
de la semaine et du mois ; écran quotidien (colonne CA) et vue semaine (CA vs objectif, reste à faire,
projection).

**Objectif d'équipe (décision de l'architecte, 09/12/2026)** : au lot 2, l'objectif hebdomadaire
de l'équipe (minimum par semaine, brief) est stocké dans la table `reglages` de la base, avec la valeur
du brief en donnée initiale, et affiché sur la vue semaine. Aucun formulaire ne permet de le modifier
tant que l'accès n'est pas restreint : l'écran de réglage est livré au lot 7. D'ici là, un changement
passe par une migration.

**Recette** : 3 jours et 2 semaines réels, CA par commercial et équipe, égaux au centime à la somme
Airtable (sorties des deux calculs dans le rapport). Rapprochement `deal_closer` selon D3 et D4 du cadrage.

## Lot 3 — Appels (étape 2 du brief)

**But** : les indicateurs d'activité de l'écran quotidien, Aircall et Flunter fusionnés.

**Contenu** (révisé le 10/12/2026 : Flunter lu par son API, Q11 close, ADR-001 amendée) : collecte
Aircall par API pour les 6 derniers mois (« non configurée » tant que la clé manque, Q12), reprise
unique de l'historique Aircall plus ancien depuis HubSpot (D2), script lancé à la main et
idempotent ; collecte des appels Flunter par l'API Flunter (`GET /v1/calls` seulement, table
`flunter_calls` à la place de `hubspot_flunter_calls`) ; rattachement Flunter par l'email de la table
Commerciaux, Aircall de même par l'email de l'utilisateur de l'appel (Q16 close) ; numéros hachés (HMAC-SHA256, ADR-006) ; collecte
incrémentale horaire avec fenêtre de relecture mesurée, reprise nocturne fail-closed, contrôle de
volume, verrou par source ; état « non configurée » pour toute source non branchée ; dédoublonnage
C3 (même commercial, même numéro haché, même minute de début, heure de Paris ; la ligne Aircall
gagne) ; décroché C4 (seuil en base, 30 s, affiché, modifiable au lot 7) ; heure du premier et du
dernier appel, nombre d'appels, durée, décrochés et taux, contacts uniques joints, plus long trou,
devis du jour ; périmètre « CA seulement » exclu de l'activité ; mention « durée Flunter non
confirmée (Q2) » à l'écran ; correction de l'heure de création des transactions (heure native
d'Airtable).

**Recette** : pour 3 commerciaux et 2 jours ouvrés, nombre d'appels Aircall égal à la table Airtable
« Appels commerciaux » (référence de recette, ADR-001), nombre d'appels Flunter égal aux appels
Flunter de HubSpot, écarts expliqués un par un (`npm run recette:appels`, lecture seule).

## Lot 4 — Objectifs et comparaisons (étape 3 du brief)

**But** : chaque chiffre de CA lu face à l'objectif, à M-1 et à N-1, à périmètre égal.

**Contenu** : objectifs mensuels par commercial (source selon Q7 ; saisie dans l'interface si Notion
ne convient pas) ; calendrier des jours ouvrés (fériés du lot 0) ; comparaisons à date équivalente ;
vue mois (% d'atteinte, reste à faire, projection, ventes, panier moyen, courbe par jour ouvré) ;
historique hebdomadaire 12 mois glissants superposé à N-1.

**Recette** : un mardi, un vendredi et un premier jour de mois comparés à la main avec Airtable.

**Couverture N-1 (Q21 close le 11/12/2026)** : les comparaisons N-1 commencent au 01/02/2026,
Transactions étant incomplète en décembre 2025 et janvier 2026. La date est un réglage en base :
elle pourra être **reculée** si ces deux mois sont complétés dans Airtable, après une recette au
centime face à Inscriptions sur ces mois, sans changer le code. Première comparaison N-1 de
semaine affichée : semaine ISO 6 de 2027 ; premier même mois N-1 : février 2027.

## Lot 5 — KPI de priorité 1 et alertes (étape 4 du brief)

**But** : comprendre une chute, et être prévenue sans surveiller.

**Contenu** : conversion appel décroché → vente (J+1), devis en attente, taux et délai de signature,
clients 2025 non réinscrits par commercial ; alertes du cadrage §3 avec seuils dans l'interface ;
envoi dans le Slack perso de la directrice commerciale avec le brief CA du matin ; journal des alertes envoyées ; aucune
alerte en double ; une alerte n'est jamais envoyée sur des données en retard (fail-closed).

**Partie Airtable (11/12/2026)** : devis en attente, taux et délai de signature (C16), clients 2025
pas encore réinscrits (C17), alertes « équipe sous le seuil le mercredi », « baisse face à N-1 »,
« devis non signé depuis plus de 7 jours » (groupée dans le brief, état initial jamais envoyé,
C19) et « jours ouvrés sans vente » (C18), brief du matin, expiration des envois à 24 h (C19),
journal en base, page Alertes, envoi Slack en message direct (« non configuré » tant que l'app
n'existe pas, docs/mise-en-service.md §7). Recette : `npm run recette:devis-clients`.

**Correctif (lot 5 bis, 15/12/2026)** : fenêtre du brief du matin de 9:00 à 12:00 exclue et
alerte du mercredi limitée au mercredi (C20), après le brief produit à 23:10 le 11/12/2026.

**Correctif (lot 5 ter, 15/12/2026)** : le brief affiche le CA du dernier jour ouvré, date
comprise, au lieu du CA d'hier ; le CA du week-end et des fériés n'y figure plus (C21).

**Reporté** :
- conversion appel décroché → vente (J+1) : la partie appels du lot ;
- alertes « premier appel après 11 h » et « activité du jour inférieure de 30 % à sa moyenne des
  4 dernières semaines » : elles attendent les appels Aircall (Q12) ;
- alerte « commercial sous 50 % de son objectif mensuel à mi-mois » : elle attend les objectifs
  mensuels (Q7) ;
- modification des seuils et des heures par la directrice commerciale dans l'interface : écran d'écriture protégé, avec
  l'accès restreint (lot 7, Q27).

## Lot 6 — KPI de priorité 2 et 3 (étape 5 du brief)

**Contenu** : part Direct DPC, désinscriptions par commercial, CA par heure au téléphone, clients non
appelés depuis N jours (rapprochement par numéro haché avec la table Clients, seuil dans
l'interface), CA par format et spécialité, nouveaux vs récurrents (Q9), jours sans vente consécutifs,
variable estimé.

**Livré (préparé le 15/12/2026, décisions de Déthié du 15/12/2026, cadrage C22 à C24)** : page
« Vue détaillée » ; taux de désinscription en montant et en nombre par période de vente, avec maturité
en réglage (120 jours, mesurée) ; CA net par format et par spécialité ; CA net et clients par « Type de
client en 2026 » par les liens Airtable vérifiés dans le schéma ; jours ouvrés sans vente (une seule
fonction, partagée avec l'alerte C18 d) ; variable estimé (taux en réglage) ; clients 2025 non appelés
depuis N jours (réglage), avec la couverture de chaque source d'appels calculée depuis les données.
Les trois réglages sont en base et affichés ; leur modification dans l'interface vient avec le lot 7 (Q27).

**Reporté** :
- **CA par heure au téléphone** : la page affiche « non disponible ». Aircall est collecté depuis le
  08/12/2026, mais la règle de calcul n'est pas écrite (Q30). Aucun calcul sur Flunter seul.
- **Part du CA issue du Direct DPC attribué** : en attente de la directrice commerciale (Q29, deux lectures possibles).

**Correctif 6 bis (préparé le 16/12/2026)** : appels d'un utilisateur sans commercial actif ignorés
partout, plus stockés et supprimés de la base (C25, ADR-006) ; plus de bloc « non rattaché » ni
d'avertissement pour les appels ; verrou des collectes par signe de vie : une reprise manuelle
déclare son type et bat, la collecte horaire lancée pendant elle est « reportée » au lieu de la clore
(défaut de l'exécution 469, ADR-003 amendée) ; recette Aircall du lot 3 dans les deux sens, durées
comprises.

## Lot 7 — Accès restreint (ADR-004)

**But** : que plus personne d'autre que les personnes autorisées ne voie le dashboard. Repris du lot 1
par décision de Déthié du 08/12/2026, qui a reporté ADR-004 pour avancer.

**Contenu** (amendé par les décisions de Déthié du 16/12/2026, ADR-004) : connexion par lien ou code
envoyé par email avec Supabase Auth (remplace la connexion Google), sans inscription libre ; liste
blanche `DASHBOARD_EMAILS` (variable d'environnement, règle « Où se règle quoi ») **et** domaine
`medere.fr` ; contrôle côté serveur sur chaque page et chaque action (l'interface ne décide de rien) ;
routes de pg_cron protégées par `CRON_SECRET` seul ; écran de réglage de **tous** les réglages de la
table `reglages` (Q27), modifiables par les **deux** personnes de la liste, chaque changement
journalisé dans un journal immuable ; pas de formulaire des objectifs mensuels (Q7) ; en-têtes de
sécurité usuels et `noindex`.

**Terminé quand** : un test prouve qu'une adresse `medere.fr` hors liste et une adresse de la liste
d'un autre domaine sont refusées, page et action comprises, et la production refuse un compte hors
liste (capture faite par Déthié après le déploiement, `docs/mise-en-service.md`, §8.6).

---

## Lot 7 bis — Fiabilité des déclenchements pg_cron (ADR-003)

**But** : qu'une collecte horaire déclenchée par `pg_cron` sans jamais atteindre la route ne passe
plus inaperçue ni sans suite. Constat du 18/12/2026 : du 15/12 au 17/12, 37 collectes horaires sans
aucune ligne dans `collect_runs` (Airtable 16, Flunter 11, Aircall 10), toutes « succeeded » côté
`pg_cron` ; aucune sur la tâche « alertes » ; cause non prouvée (réponses pg_net gardées 6 h,
journaux Vercel 1 h).

**Contenu** (migration SQL seule, aucun code applicatif) : journal persistant `declenchements`
(une ligne par appel de `declencher_collecte` et `declencher_alertes`, réponse relevée, aucun
secret, RLS sans politique, sans purge) ; relevé des réponses toutes les 10 minutes, « sans
réponse » 10 minutes après le délai de 300 s ; rattrapage à la minute 30, une fois par source et
par heure, pour une source sans aucune ligne `collect_runs` depuis le début de l'heure ; mode de
la collecte gardé par `reprise_complete_due` (rattrapage de 3 h 30 complet) ; pas de rattrapage
des alertes.

**Terminé quand** : les tests PGlite du journal, du relevé et du rattrapage passent, chacun cassé
une fois ; en production, la requête de recette de `docs/mise-en-service.md`, §9, montre sur au
moins une nuit chaque déclenchement relevé, et chaque heure sans ligne avant la minute 30 rattrapée
et suivie d'une ligne dans `collect_runs`.

---

## Lot 8 — Année glissante des clients et conversion appel décroché → vente

**But** : que les clients « de l'année écoulée » suivent le calendrier sans intervention (dès le
01/01/2027, clients 2026 face à 2027), et livrer le KPI de priorité 1 resté en attente : le taux de
conversion appel décroché → vente. Décisions de Déthié du 18/12/2026.

**Contenu** : (A) C17 et C23 amendées : N = année de la date du jour à Paris ; client de N-1 =
somme des « Frais » de ses inscriptions datées de N-1 strictement positive, la définition exacte du
rollup « 2025 - Total inscriptions », recalculée depuis les inscriptions collectées (années N-1 et N,
plus celles liées à une transaction ou une désinscription) ; le schéma du rollup reste vérifié à
chaque collecte ; aucune année en dur (test dédié) ; libellés « Clients <N-1> » ; rapprochement des
inscriptions limité à la fenêtre lue, pour que le passage d'année ne supprime pas l'année sortante.
(B) ADR-006 amendée : numéros de tous les clients hachés. (C) C26 : base = contacts joints de l'écran
quotidien ; converti = vente C13 du même commercial au client du numéro, le jour J ou le jour ouvré
suivant ; maturité ; semaine et mois ; équipe hors « CA seulement », freelances à part. Le champ
Airtable « Type de client en 2026 » n'est pas touché (point en attente de la directrice commerciale).

**Terminé quand** : les tests PGlite (année, passage du 01/01/2027 à 0 h, conversion) passent,
chacun cassé une fois ; la recette locale (`npm run recette:lot8`) donne 0 écart sur la liste des
clients 2025 face au rollup et sur les taux de la semaine du 07/12/2026 et de novembre 2026, et
10 conversions sont vérifiées une par une dans Airtable ; après la migration en production, Déthié
constate la section à l'écran.

---

## Lot 8 bis — Absences des commerciaux et alertes d'activité

**But** : livrer les deux alertes d'activité restées en attente au lot 5 (premier appel après 11 h,
activité du jour en baisse de 30 %), sans fausses alertes les jours de congé. Décision de Déthié du
21/12/2026 : les absences, annoncées aujourd'hui en texte libre dans Slack, se saisissent dans le
dashboard.

**Contenu** : (A) C27 : saisie des absences dans la page Réglages (commercial actif hors « Hors
dashboard », du, au, dates incluses), ajout, modification et suppression dans le journal immuable
du lot 7, refus d'une fin avant le début ou d'un chevauchement, à l'écran et en base ; un jour
d'absence : ni alerte d'appels ni « sans appel », « En congé » avec la date de retour dans le
brief, jour exclu des moyennes de la vue semaine et de la série de l'alerte « jours sans vente »
(qui porte sur un commercial). (B) et (C) C18 amendée : premier appel tardif et activité en baisse
sur le dernier jour ouvré, bloc Équipe, groupés dans le brief, une ligne par règle, jour et
commercial ; heure limite, seuil et minimum de jours en réglage ; mêmes appels que l'écran
quotidien, égalité gardée par un test ; blocage si la collecte Aircall ou Flunter est en retard.

**Terminé quand** : les tests PGlite (seuils pile, heure d'été, férié, fenêtre de 28 jours,
minimum de jours, absence, retard de collecte, chevauchement, journal) passent, chacun cassé une
fois ; la recette locale (`npm run recette:lot8bis`) donne 0 écart sur les jours ouvrés du 07/12 au
18/12/2026 face à un recalcul indépendant, 3 cas sont vérifiés dans les appels bruts, et une
absence fictive supprime l'alerte et recalcule les moyennes ; après la migration en production,
Déthié saisit une absence de test, la voit au journal puis la supprime.

**Correctif du 24/12/2026 (brief non parti)** : `alertes_activite` rappelait `activite_jour` pour chacun des 28 jours, et
`activite_jour` recalculait le plus long trou pour chaque appel ; le moteur dépassait les 8 secondes accordées par l'API.
Une migration réécrit les deux fonctions, mêmes règles et mêmes résultats. **Terminé quand** : `npm run recette:brief` donne
0 écart avant et après sur chaque jour ouvré du 07/12 au 23/12/2026 et sur deux briefs complets ; `alertes_activite` sous
1 seconde et évaluation complète sous 3 secondes en production ; un test compte les lectures, sans chronomètre.

---

## Lot 8 ter — Qualité de ce que voit la directrice commerciale

**But** : que la page Alertes montre ce que la directrice commerciale a reçu, que tous les textes se lisent sans
connaître le projet, et que la vue détaillée accepte n'importe quelle période. Demande de Déthié du
22/12/2026.

**Contenu** : (A) un bloc par message reçu (brief ou alerte envoyée seule), les alertes d'un brief
seulement à l'intérieur, statuts exacts, évaluations sans alerte dans « Détail des évaluations »,
fermé à l'ouverture ; le journal en base n'est pas réécrit, ses anciens textes sont remis en
français courant à l'affichage. (B) ni tiret long, ni référence de règle, ni nom technique, ni
« (s) » dans l'écran, Slack et l'email de connexion ; heures « 11 h 41 », dates « lundi 21/12 »,
montants « 1 234,56 € » ; un test automatique le garde (code, base, pages rendues, messages,
email). (C) cinq périodes prêtes et une période du/au avec calendrier, dans l'adresse de la page,
bornée par l'historique disponible ; un indicateur qui ne sait pas traiter la période le dit.

**Terminé quand** : chaque règle est cassée une fois et son test tombe ; `npm run recette:lot8ter`
donne 0 écart, dont novembre 2026 identique par « Mois précédent » et par dates ; après la
migration, Déthié ouvre les pages Alertes et Vue détaillée en production.

---

## Lot 9 — Intégration de la maquette

**But** : la maquette au plus près, sans chiffre inventé : tout chiffre vient d'une fonction recettée,
toute phrase d'une règle testée. Demande et décisions de Déthié du 22/12/2026. Chaque tranche se livre
en deux PR : **a** (base et règles, sans effet visible), puis **b** (écrans).

| Tranche | Contenu |
|---|---|
| Partie A | Dépôt public nettoyé et contrôlé. Fusionnée. |
| 9.1 | Socle (jetons, polices, logo, navigation) et Aujourd'hui. **a** : règles C28 à C34, colonne « soir et week-end », devis archivés, journées spéciales. **b** : écrans, liste repliée des devis archivés, saisie des journées spéciales, affichage des nouveaux réglages, formats « 11 h 41 », « Comment c'est calculé ». |
| 9.2 | Semaine, Mois, Historique. **a** : règles C35 à C42 (objectifs mensuels et journal, jour par jour, statuts, à surveiller, chiffres de l'Historique, alerte de mi-mois, note de saisonnalité). **b** : écrans ; saisie des objectifs et quatre nouveaux réglages dans les Réglages. |
| 9.3.1 | Vue détaillée. **a** : règles C43 à C48, dates libres pour la signature (C16), spécialité du client collectée (ADR-006). **b** : écran ; les deux nouveaux réglages, et l'explication que « écart net » sert aussi à « Où ça décroche ». |
| Conformité | Cinq écrans repris au plus près de la maquette (ordinateur, téléphone, états) ; règles C49 à C51. |
| 9.3.2 | **a** : Vue détaillée plus rapide, mêmes chiffres, aucun écran modifié. **b** : fiches des commerciaux (C52 à C55) ; devis à relancer et clients à réinscrire quittent la Vue détaillée, pages numérotées. **c** : fiche plus rapide, mêmes chiffres, aucun écran modifié. |
| 9.4 | **a** : Réglages comme la maquette, un seul enregistrement pour tout l'écran (C57). **b** : Alertes et briefs. **c** : Connexion, Plus et états. **d**, après le 9.4c : seule la partie « Activité » du brief Slack est alignée sur la maquette (appels passés, temps au téléphone, décrochés avec leur part, devis en attente avec ceux de plus de 7 jours, absents avec leur date de retour), et le texte exact envoyé est enregistré pour être réaffiché. Chaque partie attend le feu vert de Déthié. |
| 9.5 | Contrôle du brief à 10 h 30 : Déthié est prévenu sur Slack quand le brief du jour n'est pas parti (C56). Décision de Déthié du 28/12/2026, option A. |
| 9.6 | Affichage allégé (C60) : traits soulignés retirés, 10 lignes par page, menu à la hauteur de l'écran sur ordinateur. Demande de Déthié du 29/12/2026. |
| 9.7 | Performance, mêmes chiffres, aucun écran modifié. **a** : la fiche d'un commercial ne lit que ce qu'elle affiche, une seule lecture lourde à la fois. **b**, après le feu vert de Déthié : toutes les vues (lectures ciblées, squelette puis cartes, résultats gardés côté serveur jusqu'à la collecte suivante, préchargement depuis le menu). |
| 9.8 | CA total (toutes les ventes) à côté du CA de l'équipe, avec ses pourcentages (C61). Aucun calcul existant modifié. Demande de la directrice commerciale, décision de Déthié du 30/12/2026. |
| 9.9 | Objectif mensuel total dans Réglages et son avancement (C62) ; une carte pour chaque CA ; CA total sur les courbes. Brief, alertes et calculs de l'équipe inchangés. Décisions de Déthié du 30/12/2026. |

**Reporté** : activation alerte par alerte ; comparaison d'activité à la même heure. **Attend la directrice commerciale** :
CA par heure, Direct DPC, type de client 2027 (« pas encore disponible »).

**9.3.1a terminée quand** : chaque règle cassée une fois ; aucun écran ne change ; `npm run recette:lot9-3-1a` donne 0 écart sur
novembre 2026 et sur 90 jours, face à Airtable, Aircall et Flunter.

**Conformité terminée quand** : chaque écran est comparé à la maquette en 1440 et 390 px ; chaque différence qui reste cite la
maquette, le brief ou une décision ; aucun chiffre existant ne change ; recettes existantes à 0 écart.

**9.3.2a terminée quand** : sur 90 jours, chaque lecture de la Vue détaillée passe sous 2 secondes et le constat sous 1 seconde ;
ancien et nouveau calcul comparés sur les mêmes données, brief du matin compris, sans différence ; aucun délai de la base modifié ;
après la fusion, `npm run recette:lot9-3-1a` et `npm run recette:lot9a` donnent 0 écart.

**9.3.2b terminée quand** : la fiche est comparée à la maquette en 1440 et 390 px, avec ses états ; chaque fiche ne montre que les devis
et les clients de son commercial ; chaque règle cassée une fois ; aucune fonction existante modifiée, donc ni le brief ni les alertes ;
`npm run recette:lot9-3-1a`, étendue aux fiches et à leurs listes page par page, donne 0 écart.

**9.3.2c terminée quand** : la fiche sur 90 jours passe sous 2 secondes en production ; mêmes lignes avant et après, prouvé par les tests ;
recette limitée aux fiches à 0 écart ; suite, types, lint et build au vert.

**9.4a terminée quand** : rien n'est écrit avant « Enregistrer » ; chaque borne contrôlée par le serveur ; une ligne d'historique par
valeur changée ; fonctions, contraintes et déclencheurs de la base identiques avant et après la migration, prouvé par un test ; aucun
réglage de production modifié ; écran comparé à la maquette en 1440 et 390 px.

**9.4b terminée quand** : alertes du jour, briefs et alertes passées viennent du journal, sans recalcul ; chaque alerte une seule fois ; un brief
non reçu sur Slack est dit et reste lisible ; chaque règle cassée une fois ; `npm run recette:alertes` donne 0 écart ; écran comparé à la
maquette en 1440 et 390 px, affiché en moins de 2 secondes ; ni le moteur, ni le message Slack, ni la base ne changent.

**9.4c terminée quand** : saisie, code et code refusé comme la maquette ; même réponse pour une adresse autorisée ou non ; l'adresse affichée est celle saisie ; un nom ouvre la
fiche sur chaque écran ; chaque écran a ses états (chargement, erreur, retard, vide) en 1440 et 390 px ; chaque règle cassée une fois ;
aucune migration, aucun chiffre modifié.

**9.4d terminée quand** : le texte exact envoyé sur Slack est enregistré et réaffiché mot pour mot dans l'écran Alertes (les briefs déjà
envoyés gardent l'affichage reconstitué, avec sa mention actuelle) ; `npm run recette:brief -- --migration <la nouvelle migration>` donne 0 écart hors de la partie « Activité » ; chaque
chiffre de cette partie est égal à la source brute sur au moins 5 jours ouvrés ; le calcul du brief reste sous 1 seconde en production ; ni
nom de client, ni tiret long, ni code technique dans le message.

**9.5 terminée quand** : brief parti, brief raté, jour férié, week-end et secret absent testés, chaque règle cassée une fois ; aucune
fonction lue par le brief modifiée ; en production, une ligne par jour dans `controles_brief` et la réponse relevée dans `declenchements`.

**9.6 terminée quand** : aucun calcul ni migration ; chaque règle cassée une fois ; recette limitée aux fiches, page par page, à 0 écart ;
« Se déconnecter » visible sans défiler sur ordinateur ; rien ne change sur téléphone hors traits, pages et accordéons.

**9.7a terminée quand** : chaque chiffre de la fiche est égal à l'ancien calcul, prouvé par des tests ; aucune fonction lue par le brief ou
les alertes ne change ; jamais deux lectures lourdes à la fois ; recette limitée aux fiches à 0 écart ; page complète sous 3 secondes sur
90 jours avec deux fiches ouvertes ensemble, mesurée en production.

**9.7b terminée quand** : chaque vue rend les mêmes chiffres et les mêmes textes qu'avant ; rien n'est lu pour un bloc replié ; une seule
demande de renouvellement de session à la fois ; l'accès est vérifié avant toute lecture, même gardée ; ce qui est gardé est effacé après
une collecte réussie ; du lundi au vendredi, de 9 h 00 à 9 h 20, le menu ne prépare aucune autre vue, pour laisser la base au brief ;
vue gardée affichée en moins d'une seconde, première ouverture en moins de 3 secondes. La Vue détaillée sur 90 jours
dépasse ce second objectif tant que « Où ça décroche » n'est pas préparé d'avance.

**9.8 terminée quand** : chaque CA de l'équipe affiché a le CA total à côté, et chaque pourcentage qui l'accompagne aussi ; chaque total
et chaque pourcentage ajouté est égal à Airtable sur une semaine passée, un mois passé et le mois en cours ; les chiffres déjà affichés
sont identiques ; aucune fonction lue par le brief ou les alertes ne change.

**9.9 terminée quand** : l'objectif mensuel total se saisit comme les autres objectifs ; l'avancement du total suit les mêmes
règles que l'équipe, 0 écart face à Airtable et à la règle réécrite (`npm run recette:ca-total`) ; les chiffres déjà affichés sont
identiques ; les fonctions du brief et des alertes n'ont pas changé.

**9.3.1b terminée quand** : la page s'affiche sans attendre « Où ça décroche » ; les lectures lourdes passent
deux par deux (la base coupe une lecture à 8 secondes) ; chaque chiffre affiché est égal aux sources sur novembre
2026 et sur 90 jours ; adresses et paramètres inchangés ; aucun nom de client à l'écran.

**9.2b terminée quand** : les trois écrans (ordinateur et téléphone, états normal, sans objectif, congé, retard, panne,
passé, à venir) n'affichent que des chiffres rendus par les fonctions de la base ; sans objectif saisi, « pas encore disponible »,
jamais zéro ; objectifs saisis, modifiés et supprimés dans les Réglages, avec le journal ; réponses à Q36 appliquées par une
migration ; chaque règle cassée une fois ; tests d'accès du lot 7 inchangés et verts ; `npm run recette:lot9-2b` donne 0 écart
et montre l'effet des réponses à Q36.

**9.2a terminée quand** : chaque règle cassée une fois ; aucun écran ne change ; `npm run recette:lot9-2a` (devenue `recette:lot9-2b`) donne 0 écart
sur une semaine et un mois réels, dont la somme des jours égale la semaine et le mois.

**9.1b terminée quand** : l'écran Aujourd'hui (ordinateur et téléphone, états matin, retard, panne, chargement)
n'affiche que des chiffres rendus par les fonctions de la base ; toutes les adresses existantes marchent ; tests d'accès du lot 7
inchangés et verts ; icônes servies sans connexion ; contrastes AA et cibles de 44 px gardés par un test ; aucune
police ni image chargée depuis un tiers. Onglets et titres de page : les titres du brief,
mot pour mot (KPI du jour, Semaine en cours, Mois en cours, Historique, Vue détaillée, Alertes), plus Devis, Réglages et Plus
(décision de Déthié du 23/12/2026). « Commerciaux » arrive en 9.3 avec les fiches.

**9.1a terminée quand** : chaque règle cassée une fois ; seuls changements visibles : les devis en attente (brief, page Devis et
clients) sans les devis archivés, et le plus long trou mesuré de 7:00 à 19:00 ; `npm run recette:lot9a`
donne 0 écart sur un jour et une semaine réels face à Airtable, Aircall et Flunter.

---

## Propositions reçues (à classer)

_Les remarques non bloquantes des rapports arrivent ici, puis sont rattachées à un lot._

- **Connexion locale à la base via un partage de connexion** (rapport du 09/12/2026) : la connexion
  TCP au port 5432 s'établit, puis le serveur la ferme (« Connection terminated unexpectedly »),
  sans cause donnée par `--debug`. Cause non prouvée. Pistes à vérifier, dans l'ordre : une
  interdiction réseau du projet (commande `supabase network-bans get` dans le dépôt lié, lecture seule ; la CLI 3.5.0 documente ces
  interdictions temporaires « e.g. multiple failed auth attempts »), la
  chaîne de connexion du pooler en mode session au lieu de la connexion directe IPv6, le mot de
  passe saisi. Sans urgence : la voie normale est la CI (ADR-007). Lot : supervision ou premier lot
  qui en aura besoin.
