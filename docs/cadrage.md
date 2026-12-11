# Cadrage — dashboard de pilotage commercial

État au 08/12/2026, complété le 11/12/2026 (lot 4 : règles C12 à C15, questions Q19 à Q21 ; Q21 close, D1 amendée). Source : brief de Laura du 02/12/2026 (fait foi), décisions de Déthié du 03/12/2026,
reconnaissance du lot 0 (`docs/reconnaissance.md`, 08/12/2026). Tout ce qui n'est pas daté et attribué
est « à confirmer ».

## 1. Le besoin

Pour suivre l'équipe, Laura jongle aujourd'hui entre Airtable, Aircall et Flunter. Elle veut **un
seul dashboard, pour elle uniquement**, qui lui permette de piloter les commerciaux au jour le jour
et à la semaine, et de comparer avec le mois précédent et l'année précédente pour **détecter les
chutes tôt**.

Objectif de CA en vigueur : **13 000 € minimum par semaine pour toute l'équipe**, plus un objectif
personnel par commercial, fixé chaque mois (aujourd'hui dans Notion).

Pas de classement visible par l'équipe : c'est un outil de pilotage privé.

## 2. Périmètre des personnes (décision de Déthié du 03/12/2026)

- Le dashboard lit **uniquement les commerciaux au statut « Actif »** de la table Airtable
  Commerciaux. Les lignes inactives sont ignorées, quelles que soient leurs incohérences.
- **Équipe des 8** (brief) : les 8 commerciaux actifs qui portent du CA en propre. **Vanessa** en fait
  partie mais travaille sur WhatsApp et n'a pas de données d'appel : périmètre « CA seulement », elle
  compte dans le CA et est **exclue des indicateurs d'activité et des moyennes d'activité** (brief).
- **Freelances** (brief) : **Sarah Smadja** et **Éric Attlane**. Exclus du CA de l'équipe des 8 et de
  ses objectifs, affichés dans un **bloc dédié**.
- CA sans commercial (« Direct DPC », deal_closer vide, ancien commercial) : **bloc « non attribué »**,
  hors équipe.
- Le périmètre de chaque personne (équipe, freelance, CA seulement) est un **champ de sa ligne
  Airtable** Commerciaux, pas une liste dans le code (règle « Où se règle quoi »). Le champ est à
  créer par Déthié (lot 0 en donne la spécification).

## 3. Ce que montre le dashboard

### Écran quotidien (ouvert le matin et en fin de journée)

Une ligne par commercial, une colonne par indicateur, plus une ligne total équipe.

| Indicateur | Définition | Source |
|---|---|---|
| Heure du premier appel | Premier appel sortant de la journée, Aircall et Flunter confondus | Aircall + Flunter |
| Heure du dernier appel | Dernier appel sortant de la journée | Aircall + Flunter |
| Nombre d'appels passés | Appels sortants, tous résultats | Aircall + Flunter |
| Durée totale au téléphone | Somme du temps en communication (hors sonnerie) | Aircall + Flunter |
| CA du jour | CA net du jour, par commercial et équipe | Airtable Transactions |
| Appels décrochés et taux | Appels avec conversation / appels passés | Aircall + Flunter |
| Contacts uniques joints | Personnes différentes avec qui il y a eu conversation | Aircall + Flunter |
| Plus long trou sans appel | Plus grande plage sans appel entre le premier et le dernier | Aircall + Flunter |
| Devis envoyés et signés du jour | Nombre et montant | Airtable Devis |

**Ce que chaque indicateur inclut et exclut (lot 3, 10/12/2026).** Une seule définition, en SQL
(fonctions `activite_jour` et `devis_jour`, migration `…_appels.sql`) ; l'écran ne fait qu'afficher.
Tous les indicateurs d'appels portent sur les **appels sortants** (C10) d'un jour de Paris (C5),
week-end et fériés compris (C6), **après dédoublonnage C3**, Aircall et Flunter confondus.

| Indicateur | Inclus | Exclu |
|---|---|---|
| Premier / dernier appel | début du premier / du dernier appel sortant, tous résultats | entrants, doublons C3 |
| Appels passés | tous les sortants, quel que soit le résultat (sans réponse, occupé, annulé, échec compris) | entrants, doublons C3 |
| Durée totale | Aircall : de la réponse à la fin (sonnerie exclue) ; Flunter : `callDuration` **telle quelle** (Q2 ouverte, mention à l'écran) ; arrondie à la seconde | entrants, doublons C3 |
| Décrochés et taux | conversation **strictement** supérieure au seuil (C4) ; taux = décrochés ÷ appels passés, une décimale | taux vide un jour sans appel |
| Contacts uniques joints | numéros hachés distincts parmi les décrochés ; au total d'un bloc, un numéro joint par deux personnes compte une fois | numéros illisibles ou anonymes, appels non décrochés |
| Plus long trou | plus grande plage entre la fin d'un appel (la plus tardive des fins précédentes) et le début du suivant, entre le premier et le dernier appel ; 0 si les appels se chevauchent | vide avec moins de deux appels, et sur les lignes de total |
| Devis envoyés | devis **créés** ce jour-là (heure de création d'Airtable, heure de Paris), quel que soit leur statut actuel | — |
| Devis signés | statut « Signé » et date de signature ce jour-là | devis signés sans date de signature |

Blocs : « Équipe » (périmètre Équipe), « Freelances » (C8), et une ligne « non rattaché » pour les
appels d'un utilisateur Flunter ou Aircall (ou d'un propriétaire HubSpot) sans commercial (jamais attribués au hasard, ADR-005). Le
périmètre « Équipe - CA seulement » est exclu de l'activité (C7) ; pour les **devis**, il est compté
dans l'équipe, comme pour le CA (voir Q17).

### Vue semaine, mois et comparaisons

Le CA se lit toujours face à trois repères : l'objectif, la même période du mois précédent, la même
période de l'année précédente. **Comparaisons à périmètre égal** (même nombre de jours ouvrés écoulés).

- **Semaine en cours** : CA équipe vs 13 000 € avec reste à faire et projection au rythme actuel (règle C11) ;
  CA par commercial vs son objectif ramené à la semaine ; évolution vs semaine précédente et même
  semaine N-1 ; moyennes d'activité par commercial (appels/jour, temps au téléphone/jour, heure
  moyenne du premier appel).
- **Mois en cours** : CA par commercial et équipe vs objectif mensuel, % d'atteinte, reste à faire,
  projection ; comparaison M-1 et N-1 à date équivalente ; nombre de ventes et panier moyen ; CA par
  jour ouvré en courbe.
- **Historique** : courbe hebdomadaire du CA par commercial sur 12 mois glissants, superposée à N-1.
  Décembre et janvier sont gonflés par l'ouverture des budgets DPC mi-décembre : sur cette période,
  N-1 est plus parlant que M-1.

### KPI complémentaires (vue détaillée, pour comprendre une chute et préparer les 1-1)

| Priorité | Indicateur | Source |
|---|---|---|
| 1 | Taux de conversion appel décroché → vente le jour même (J+1 de marge) | Appels + Transactions |
| 1 | Devis en attente : nombre, montant, ancienneté | Devis |
| 1 | Taux de signature des devis et délai moyen | Devis |
| 1 | Clients 2025 pas encore réinscrits en 2026, par commercial | Clients + Inscriptions |
| 2 | Part du CA issue du Direct DPC attribué | Inscriptions (`Source`) |
| 2 | Taux de désinscription par commercial | Désinscriptions |
| 2 | CA par heure au téléphone | Transactions + appels |
| 2 | Clients non appelés depuis plus de 60 jours (seuil à ajuster) | Clients + appels |
| 3 | Répartition du CA par format et spécialité | Transactions |
| 3 | Nouveaux clients vs clients récurrents | Clients |
| 3 | Jours sans vente consécutifs | Transactions |
| 3 | Variable estimé (5,5 % du CA) | Transactions |

### Alertes (Slack perso de Laura, avec le brief CA du matin)

Seuils de départ, **modifiables par Laura dans l'interface** :

- équipe sous 50 % des 13 000 € le mercredi soir ;
- commercial sous 50 % de son objectif mensuel à mi-mois ;
- premier appel après 11 h (prise de poste à 10 h) ;
- activité du jour inférieure de 30 % à sa moyenne des 4 dernières semaines ;
- CA de la semaine inférieur de 20 % à la même semaine N-1 ;
- devis non signé depuis plus de 7 jours ;
- 3 jours ouvrés consécutifs sans vente.

## 4. Règles de calcul

Fixées **avant** de construire, sinon les chiffres ne correspondront pas à ceux d'Airtable.

| # | Règle | État |
|---|---|---|
| C1 | **CA** = CA net (inscriptions moins désinscriptions), daté par la `Date de comptabilisation CA`. Airtable fait foi en cas d'écart avec Notion. | Brief |
| C2 | **Attribution** : un CA revient au commercial du champ `deal_closer`. | Brief |
| C3 | **Appels** : Aircall et Flunter additionnés, en dédoublonnant un même numéro appelé **à la même minute** par le même commercial. Lecture retenue au lot 3 : même commercial, même numéro haché, même **début d'appel tronqué à la minute, heure de Paris** ; une paire Aircall + Flunter garde la ligne Aircall (durée vérifiée comme temps de conversation). Deux appels à 10:41:59 et 10:42:01 ne fusionnent pas. | Brief ; lecture du lot 3 |
| C4 | **Appel décroché** : appel avec un temps de conversation supérieur à un seuil (30 secondes au départ), pour exclure les messageries. Le seuil est un champ de l'interface, modifiable par Laura. Lot 3 : seuil stocké dans la table des réglages (`seuil_decroche_secondes` = 30), affiché à l'écran ; modifiable à l'écran au lot 7 (accès restreint), comme l'objectif. | Brief |
| C5 | **Fuseau** : heure de Paris pour toutes les heures d'appel. | Brief |
| C6 | **Jours ouvrés** : lundi au vendredi, jours fériés exclus, pour les moyennes et les comparaisons à date équivalente. Les appels et ventes du soir et du week-end sont comptés, rattachés à leur jour réel et visibles dans une colonne dédiée. | Brief ; fériés sourcés au lot 0 |
| C7 | **Vanessa** : exclue des indicateurs et moyennes d'activité, incluse dans le CA. | Brief |
| C8 | **Freelances** (Sarah Smadja, Éric Attlane) : hors CA et objectifs de l'équipe des 8, bloc dédié. | Brief |
| C9 | **Rafraîchissement** : au minimum toutes les heures, 7 jours sur 7, y compris tard le soir. | Brief |
| C10 | **Appels sortants** : le brief définit les indicateurs d'appels sur les appels sortants ; les appels entrants sont exclus. | Brief (définitions de l'écran quotidien) |
| C11 | **Projection de fin de semaine** (équipe, semaine du lundi au dimanche, heure de Paris). Le jour en cours n'est pas terminé et ne compte pas comme jour ouvré écoulé. n = nombre de jours ouvrés de la semaine strictement avant aujourd'hui (fériés et week-end exclus) ; rythme = CA des jours ouvrés terminés ÷ n ; projection = CA de tous les jours terminés de la semaine (ouvrés, fériés et week-end compris) + rythme × nombre de jours ouvrés non terminés (aujourd'hui compris s'il est ouvré). Si n = 0 : aucune projection ; l'écran affiche la date à partir de laquelle elle le sera, le lendemain du premier jour ouvré de la période (lot 4 : « demain » était faux pour une semaine à venir ou un lundi férié). Le CA à date et le reste à faire (objectif moins CA à date, borné à 0) restent sur le CA réel, aujourd'hui compris : seule la projection ignore la journée en cours. Calcul en centimes entiers, un seul arrondi au centime à la fin, demi vers le haut, dans une seule fonction SQL. | Décision de Déthié, 09/12/2026 |
| C12 | **Projection de fin de mois** (équipe, mois calendaire, heure de Paris) : la règle C11 appliquée au mois. n = jours ouvrés du mois strictement avant aujourd'hui ; rythme = CA des jours ouvrés terminés du mois ÷ n ; projection = CA de tous les jours terminés du mois (ouvrés, fériés, week-end) + rythme × jours ouvrés non terminés du mois (aujourd'hui compris s'il est ouvré). n = 0 : aucune projection. Centimes entiers, un seul arrondi à la fin, demi vers le haut. Une seule fonction SQL pour C11 et C12 (`projection_equipe`). | Décision de Déthié, 11/12/2026 |
| C13 | **Ventes et panier moyen** : une vente = une transaction de type Inscription ou Devis dont le montant final est strictement positif (type lu par ID d'option, jamais par nom). Panier moyen = CA net de la période (désinscriptions déduites, C1) ÷ nombre de ventes, arrondi au centime, demi vers le haut. Aucune vente : panier non affiché (ni division par zéro, ni 0 €). | Décision de Déthié, 11/12/2026 |
| C14 | **Même semaine N-1** : même numéro de semaine ISO, année ISO précédente. Si cette semaine n'existe pas en N-1 (semaine 53), N-1 non disponible. | Décision de Déthié, 11/12/2026 |
| C15 | **Comparaisons à périmètre égal** (brief, précisé le 11/12/2026) : CA des k premiers jours ouvrés **terminés** de la période en cours (aujourd'hui n'est pas écoulé) face au CA des k premiers jours ouvrés de la période de référence (semaine précédente, même semaine ISO N-1, mois précédent, même mois N-1). Le CA du week-end et des fériés n'entre d'aucun côté ; il reste visible dans sa colonne. k = 0 : pas de comparaison, libellé explicite. Référence de moins de k jours ouvrés : comparée à tous ses jours ouvrés, et l'écran le dit. Écarts en euros et en % (une décimale, demi vers le haut) ; référence à 0 € : écart en euros seulement. Une référence qui commence avant la couverture (D1 amendée : la plus tardive entre le réglage « début de couverture N-1 », au 01/02/2026, et le jour de Paris de la plus ancienne création lue dans les données) affiche « N-1 non disponible » (ou « référence non disponible ») : jamais de comparaison sur une référence tronquée. Équipe = périmètre du lot 2 ; freelances à part ; non attribué hors équipe. | Brief ; décision de Déthié, 11/12/2026 |

## 5. Ordre de livraison (brief de Laura)

1. Écran quotidien et vue semaine sur le CA (données déjà dans Airtable).
2. Intégration de Flunter et fusion avec Aircall pour les indicateurs d'appels.
3. Objectifs rapatriés, comparaisons M-1 et N-1.
4. KPI complémentaires de priorité 1, puis alertes.
5. KPI de priorité 2 et 3.

La feuille de route (`docs/roadmap.md`) suit cet ordre, précédé d'une reconnaissance et d'un socle.

## 6. Risques

| Risque | Parade |
|---|---|
| Un chiffre du dashboard diffère d'Airtable et Laura perd confiance | Recettes chiffrées contre la source à chaque lot ; un écart est bloquant |
| Une source change sans prévenir (libellé, propriété) | Collecte directe à la source (ADR-001), filtres sur des champs système, contrôle de volume à chaque collecte |
| Une collecte échoue et le dashboard affiche des chiffres vieux sans le dire | Date de dernière collecte réussie affichée par source, alerte si retard > 2 h |
| Appels comptés deux fois (Aircall + Flunter) | Règle C3, mesurée au lot 0 avant d'être codée |
| Fuite des performances nominatives | Accès restreint (ADR-004), **reporté** au lot « Accès restreint » par décision de Déthié du 08/12/2026 : risque accepté pendant la construction |
| Données personnelles de PS hors de leurs outils | Numéros hachés, aucun nom ni résumé d'appel stocké (ADR-006) |
| Le flux Aircall → Airtable existant tombe (constructeur inconnu) | Sans effet sur ce projet : Aircall est lu à la source |

## 7. Décisions prises après le lot 0 (08/12/2026)

| # | Constat du lot 0 | Décision | Qui |
|---|---|---|---|
| D1 | La table Transactions existe depuis le 10/12/2025 : pas de N-1 du CA avant cette date. | Le N-1 du CA vient **uniquement** de Transactions (« Airtable fait foi », brief). Avant la date de création, le dashboard affiche « N-1 non disponible ». Aucune reconstitution estimée depuis Inscriptions, qui ne reproduit pas Transactions au centime. **Amendée le 11/12/2026 (Q21, Déthié)** : Transactions est incomplète en décembre 2025 et janvier 2026 (docs/reconnaissance.md §6) ; la couverture N-1 commence au **01/02/2026**. Cette date est un réglage en base (table des réglages, « Début de couverture des comparaisons N-1 », format AAAAMMJJ), et la couverture effective est la plus tardive entre ce réglage et la plus ancienne création lue dans les données. Une référence qui commence avant affiche « N-1 non disponible : Transactions incomplète avant le 01/02/2026 », jamais un chiffre avec un simple avertissement. | Architecte, à annoncer à Laura |
| D2 | L'API Aircall ne rend que 6 mois d'historique ; HubSpot garde les appels Aircall depuis décembre 2024. | Reprise **unique** de l'historique Aircall depuis HubSpot (les trois libellés de source), puis collecte Aircall directe pour la suite (ADR-001 amendée). | Architecte |
| D3 | 14 transactions de 2026 portent le nom d'un actif avec une autre casse que « hubspot_name ». | Rapprochement de `deal_closer` **sans tenir compte de la casse** ni des espaces en trop ; tout le reste part en « non attribué » (ADR-005 amendée). | Architecte |
| D4 | `deal_closer` dépend de `TODAY()` : vide le jour même, « Direct DPC » le lendemain. | Le jour même, un CA sans `deal_closer` s'affiche « en attente d'attribution » ; la reprise nocturne des 7 derniers jours (ADR-003) le rattache. | Architecte |
| D5 | Q6 : aucun double comptage Devis + Inscription sur les cas réels. | Question close. | Lot 0 |
| D6 | Budget Supabase non encore validé (Q14). | Supabase sur le **plan gratuit pendant la construction**, passage au **plan Pro une fois tout déployé** (ADR-002 amendée : pause possible après une semaine d'inactivité, pas de sauvegarde automatique tant que le plan est gratuit). | Déthié, 08/12/2026 |
| D7 | L'accès restreint (ADR-004) ralentit la construction. | Les données s'affichent **sans restriction d'accès** pour avancer ; ADR-004 reportée, reprise par le lot « Accès restreint » en fin de feuille de route. Les routes de collecte restent protégées par `CRON_SECRET`. | Déthié, 08/12/2026 |

## 8. Questions ouvertes

Les règles de calcul, les objectifs et les exclusions sont ceux du brief : ils ne se rediscutent pas.
Seuls restent les points que le brief laisse explicitement ouverts, et ce qu'il faut pour appliquer
ses règles. Les numéros des questions retirées sont gardés pour ne pas casser les renvois.

| # | Question | Qui tranche | Bloque |
|---|---|---|---|
| Q1 | ~~Définition de « décroché »~~ — **retirée** : règle C4 du brief. | — | — |
| Q2 | Le `callDuration` de l'API Flunter inclut-il la sonnerie ? Il faut le savoir pour appliquer « hors sonnerie » (brief). En attendant, la durée est utilisée **telle quelle**, sans correction, et l'écran affiche « durée Flunter non confirmée (Q2) ». Protocole réécrit pour l'API au §3 de `docs/reconnaissance.md` (appel test vers un numéro interne Médéré, jamais un PS). | Déthié | Ouverte depuis le lot 3 |
| Q3 | ~~Appels entrants~~ — **retirée** : le brief compte les appels sortants. | — | — |
| Q4 | ~~Fenêtre de dédoublonnage~~ — **retirée** : règle C3 du brief. | — | — |
| Q5 | ~~Date d'une désinscription~~ — **retirée** : règle C1 du brief. | — | — |
| Q6 | ~~Devis comptés deux fois~~ — **close** (D5). | — | — |
| Q7 | Où sont les objectifs mensuels dans Notion, et qui peut y donner accès ? | Laura | Lot 4 |
| Q8 | ~~Statuts de devis supplémentaires~~ — **retirée** : personne ne l'a demandé. | — | — |
| Q9 | ~~Définition de « nouveau client »~~ — **retirée** : le brief prend le champ « Type de client en 2026 ». | — | — |
| Q10 | ~~Équipe des 8 et freelances~~ — **retirée** : le brief les nomme. | — | — |
| Q11 | ~~Flunter a-t-il une API ou des webhooks ?~~ — **close le 10/12/2026** : API publique, pas de webhooks ; Flunter est lu directement par son API (ADR-001 amendée). | — | — |
| Q12 | Qui est administrateur Aircall pour créer la clé API ? Tant qu'elle manque, la collecte Aircall s'inscrit « non configurée » (jamais « succès, 0 ligne ») et la recette Aircall ne peut pas être faite. | Harry / Justine | Recette Aircall du lot 3 |
| Q13 | D'où vient le champ « Commercial performance score » ? (point du brief pour Déthié) | Déthié | Non bloquant |
| Q14 | Budget : Supabase Pro (~25 $/mois, à reconfirmer sur la page de tarifs). **Plus bloquant pour le lot 1** : plan gratuit pendant la construction (D6) ; la validation de Harry est requise avant le passage au plan Pro, une fois tout déployé. | Harry | Passage au plan Pro |
| Q15 | Faut-il tirer des données de pipe de HubSpot en plus des devis Airtable ? (point du brief pour Déthié) | Déthié | Non bloquant |
| Q16 | ~~Champ « aircall_user_id » à créer dans la table Commerciaux~~ — **close le 10/12/2026** sans champ Airtable : Aircall est rattaché par l'email de l'utilisateur de l'appel, comme Flunter (ADR-005 amendée). | — | — |
| Q17 | Les devis de la personne au périmètre « Équipe - CA seulement » : comptés dans l'équipe (lecture du lot 3 : les devis sont un résultat commercial, comme le CA) ou exclus comme l'activité (C7) ? | Laura | Non bloquant |
| Q18 | Flunter compose en parallèle : 94 % des appels « annulés » sont des appels lancés en même temps qu'un autre (lot 0). Appliquant C10 telle quelle, ils comptent comme appels passés (ex. sur les jours de recette, jusqu'à 51 annulés pour un commercial sur 89 appels). Faut-il les exclure ? | Laura | Non bloquant ; la règle du brief est appliquée telle quelle |
| Q19 | Colonne « du soir » (C6) : à partir de quelle heure un appel ou une vente est-il « du soir » ? Aucun seuil n'est fixé. Au lot 4, les appels du soir d'un jour ouvré restent dans leur jour réel et donc dans les moyennes d'activité ; seuls le week-end et les fériés sont à part. Le seuil, une fois fixé, sera un réglage modifiable par Laura. | Laura | Non bloquant |
| Q20 | Écart en % face à une référence **négative** (désinscriptions supérieures aux ventes) : le lot 4 n'affiche alors que l'écart en euros, comme pour une référence à 0 €. À confirmer. | Laura | Non bloquant |
| Q21 | ~~Transactions incomplète en décembre 2025 et janvier 2026 : faut-il repousser la couverture N-1 ?~~ — **close le 11/12/2026** : couverture N-1 au 01/02/2026, en réglage (D1 amendée). Source : docs/reconnaissance.md §6 (écarts de 82 939,92 € et 22 849,40 € avec Inscriptions en décembre 2025 et janvier 2026 ; de −480,62 € à +494,00 € par mois de février à novembre 2026). | — | — |
