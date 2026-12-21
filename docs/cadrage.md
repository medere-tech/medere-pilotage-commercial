# Cadrage — dashboard de pilotage commercial

État au 08/12/2026, complété le 11/12/2026 et le 15/12/2026 (lot 4 : règles C12 à C15, questions Q19 à Q21 ; Q21 close, D1 amendée ; lot 5 : règles C16 à C21, questions Q22 à Q28 ; lot 6 : règles C22 à C24, questions Q29 à Q31, Q12 close ; correctif 6 bis : règle C25 ; lot 8 : C17 et C23 amendées, règle C26, question Q32, décisions de Déthié du 18/12/2026 ; lot 8 bis : C18 amendée, règle C27, question Q33, décision de Déthié du 21/12/2026). Source : brief de Laura du 02/12/2026 (fait foi), décisions de Déthié du 03/12/2026,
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

Blocs : « Équipe » (périmètre Équipe) et « Freelances » (C8). Depuis le correctif 6 bis (C25), les
appels d'un utilisateur Flunter ou Aircall (ou d'un propriétaire HubSpot) sans commercial actif ne sont
ni stockés ni affichés : plus de ligne « non rattaché » pour les appels. Le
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
| 1 | Clients de l'année écoulée (N-1) pas encore réinscrits dans l'année en cours (N), par commercial (année glissante, C17 amendée au lot 8 ; en décembre 2026 : clients 2025 face à 2026) | Inscriptions |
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
- premier appel après 11 h (prise de poste à 10 h) ; codée au lot 8 bis (C18 (e)) ;
- activité du jour inférieure de 30 % à sa moyenne des 4 dernières semaines ; codée au lot 8 bis (C18 (f)) ;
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
| C16 | **Taux de signature des devis et délai moyen**, par cohorte de création : parmi les devis **créés** dans la période (jour de Paris de l'heure de création native d'Airtable), signés ÷ créés, en %, une décimale, demi vers le haut. Délai moyen = date de signature − jour de création, en jours calendaires, moyenne sur les devis signés de la cohorte (une décimale, demi vers le haut). Aucun devis : pas de taux. Statut lu par ID d'option ; un devis sans statut n'est compté nulle part et va dans les anomalies ; un devis signé sans date de signature compte dans le taux, pas dans le délai, et est signalé. Périodes : semaine (lundi au dimanche), mois calendaire, 90 derniers jours aujourd'hui compris. Commercial = lien « Commercial » du devis, par ID d'enregistrement ; « Équipe - CA seulement » compte dans l'équipe (lecture du lot 3, Q17) ; commercial absent, inactif ou hors dashboard : non attribué. | Décision de Déthié, 11/12/2026 |
| C17 | **Client de l'année écoulée pas encore réinscrit dans l'année en cours** (amendée le 18/12/2026, lot 8 : année glissante). **N** = année civile de la date du jour, heure de Paris ; le dashboard compare toujours **N-1** à **N** : en décembre 2026, clients 2025 face à 2026 ; dès le 01/01/2027 à 0 h (Paris), clients 2026 face à 2027. Aucune année n'est écrite dans le code ni dans le SQL. **Client de N-1** = client dont la somme des « Frais » de ses inscriptions datées de N-1 est **strictement positive** : exactement la définition du rollup « 2025 - Total inscriptions » de la table Clients (relevée par l'API de schéma le 21/12/2026 : lien Clients › Inscriptions, champ agrégé « Frais », filtre « Date de l'email » du 1er janvier au 31 décembre inclus, heure de Paris, aucune condition sur le montant ; inscriptions désinscrites comprises ; somme vérifiée client par client par la recette du lot 8), recalculée depuis les inscriptions collectées. Le rollup n'est plus lu ; son schéma l'est toujours, à chaque collecte, pour vérifier que la définition n'a pas changé (champ de date, champ agrégé « Frais », filtre « date ≥ début ET date ≤ fin » sans autre condition) : sinon la liste est « en attente » avec le motif, jamais calculée sur une règle devinée. **Réinscrit** = au moins une inscription datée de N qui n'est pas désinscrite. Désinscrite = le lien « Désinscriptions » de l'inscription n'est pas vide. Client d'une inscription = son lien « RPPS » ; une inscription liée à zéro ou plusieurs clients n'est rattachée à aucun et est signalée (le rollup, lui, la compterait pour chacun : Q32). Commercial = « Propriétaire du contact » rapproché d'un commercial actif affiché avec la normalisation de deal_closer (ADR-005, D3) ; sinon « non rattaché », jamais au hasard. Libellés « Clients <N-1> » à l'écran. | Décision de Déthié, 11/12/2026 ; amendée le 18/12/2026 (lot 8) |
| C18 | **Alertes** (§3), sur les données Airtable (a à d) et d'appels (e et f, lot 8 bis), réglages en base (heures au format HHMM, heure de Paris) : **(a)** le mercredi, à partir de l'heure du réglage (20:00 provisoire, Q22), une fois par semaine : CA de l'équipe de la semaine à date, aujourd'hui compris (comme au lot 2), strictement sous le seuil en % de l'objectif d'équipe (50 %) ; un mercredi férié est évalué (Q23). **(b)** Au brief : CA de la semaine inférieur d'au moins le seuil (20 %) à la même semaine N-1, sur la comparaison C15 (jours ouvrés terminés) ; N-1 non disponible ou référence nulle : aucune alerte, motif au journal ; au plus une par semaine. **(c)** Au brief : devis « Envoyé » de l'équipe créé depuis **plus** de 7 × 24 heures (7 jours pile : non) ; une seule alerte par devis. **(d)** Au brief : commercial de l'équipe sans aucune vente (C13) sur les 3 derniers jours ouvrés terminés ; la série commence au premier jour ouvré après sa dernière vente d'un jour ouvré ; une seule alerte par série. Alertes par commercial : équipe des 8 seulement (Équipe et Équipe - CA seulement), freelances exclus. **Brief** : chaque jour ouvré à partir de l'heure du réglage (9:00 provisoire, Q22), dans la fenêtre de C20 ; il reprend le CA du dernier jour ouvré (C21), la semaine à date face à l'objectif, le reste à faire, la projection C11, la comparaison à la semaine précédente (C15), les devis en attente de l'équipe et les alertes du jour, par les fonctions existantes. **Fail-closed** : aucune alerte ni brief si la dernière collecte Airtable réussie est plus vieille que le réglage de retard ; le journal dit pourquoi. Le journal garde les valeurs du moment de l'évaluation ; une donnée corrigée après coup ne les réécrit pas. **Amendée le 21/12/2026 (lot 8 bis)** : **(e) premier appel tardif** et **(f) activité en baisse**, évalués au brief sur le **dernier jour ouvré** (le jour du CA du brief, C21), groupés dans le brief comme les devis (C19), jamais en message séparé. Périmètre : bloc Équipe de l'écran quotidien seulement, sans « Équipe - CA seulement » (C7) ni freelances (C8). Appels passés et heure du premier appel sortant : la fonction de l'écran quotidien (Aircall et Flunter, après C3), seule source des deux règles. **(e)** : premier appel strictement après l'heure du réglage (11:00), heure de Paris, à la seconde : 11:00:00 non, 11:00:01 oui ; le brief affiche l'heure réelle. **(f)** : appels passés du jour ≤ moyenne × (1 − seuil du réglage, 30 %) : une baisse d'exactement 30 % déclenche ; moyenne des appels passés du même commercial sur les jours ouvrés (C6) des 28 jours calendaires précédents, sans les jours d'absence (C27) ni les jours sans appel ; moins de jours retenus que le réglage (5) : non évaluée, motif au journal. Commercial présent sans aucun appel : ni (e) ni (f), listé à part « Sans appel ce jour-là » ; absent (C27) : ni l'un ni l'autre, listé « En congé ». Une ligne par règle, jour et commercial (déclenchée ou non, avec son motif). **Fail-closed** : collecte Aircall ou Flunter en retard (même réglage que pour Airtable) : aucune alerte d'appels, motif au journal et dans le brief ; le brief du CA part quand même. À la mise en service, seul le dernier jour ouvré est évalué, sans rattrapage. **(d)** porte sur **un commercial** : ses jours d'absence ne comptent pas dans la série (C27). | Décisions de Déthié, 11/12/2026 et 21/12/2026 ; lectures du lot 5 à confirmer (Q23), du lot 8 bis (Q33) |
| C20 | **Fenêtres horaires** (amende C18). Convention unique : **début inclus, fin exclue**, heure de Paris. **Brief du matin** : produit un jour ouvré de l'heure du réglage « heure du brief du matin » (9:00, incluse) à l'heure du réglage « fin de la fenêtre du brief » (12:00, exclue) ; 11:59 produit, 12:00 ne produit pas. La fin doit être postérieure au début (contrainte en base). Hors de la fenêtre, aucun brief n'est produit pour ce jour, même si la collecte en retard a bloqué toute la fenêtre ; après la fenêtre, le motif « brief non produit : fenêtre dépassée » est écrit dans les motifs de l'exécution. **Alerte du mercredi** : de l'heure du réglage (20:00, incluse) à la fin du mercredi (minuit exclu), puisque la règle porte sur le jour mercredi ; aucun réglage de fin ; 23:59 évalué, jeudi 0:00 et 0:10 non. Les lignes déjà au journal ne sont pas modifiées (immuables) : le brief du 11/12/2026, produit à 23:10 avant cette règle, reste « Slack non configuré » et ne partira jamais. | Décision de Déthié, constat en production du 11/12/2026 ; convention de bornes du 15/12/2026 |
| C21 | **CA du dernier jour ouvré dans le brief** (amende C18). Le brief n'affiche plus « CA d'hier » mais « CA du dernier jour ouvré (<jour de la semaine> <JJ/MM>) » : le CA de l'équipe du dernier jour ouvré **strictement avant** aujourd'hui (lundi → vendredi précédent ; mardi après un lundi férié → vendredi ; lundi 04/01/2027 → jeudi 31/12/2026, le vendredi 1er janvier étant férié ; sinon la veille). Même calendrier des jours ouvrés et fériés (C6) et même fonction de CA du jour que partout ailleurs : aucun second calcul. Le CA du week-end et des fériés n'apparaît plus dans le brief ; il reste compté dans le CA de sa semaine et visible dans les colonnes dédiées des pages Jour et Semaine, qui ne changent pas. Les briefs déjà au journal (11, 14 et 15/12/2026) gardent leur texte « CA d'hier ». | Décision de Déthié, 15/12/2026 |
| C19 | **Envoi des alertes sans rafale** (amende C18). **(a) Devis non signés groupés** : la règle C18 (c) et la clé « une seule fois par devis » restent ; l'envoi est groupé en **un seul bloc du brief du matin** : nombre et montant des devis de l'équipe qui ont franchi les 7 jours depuis le brief précédent, avec un lien vers la page Devis et clients ; aucun message par devis. Le **stock existant à la mise en service** (devis déjà au-delà de 7 jours lors de la première évaluation en production) est inscrit au journal au statut « état initial », visible dans la page Alertes, **jamais envoyé**. Un devis vu pour la première fois après la mise en service mais déjà au-delà des 7 jours au brief précédent (collecte tardive) est lui aussi « état initial » (lecture à confirmer, Q28). **(b) Envoyable seulement si Slack était configuré** : une alerte ou un brief évalué sans les variables Slack naît « Slack non configuré » et ne part jamais, même après le branchement de Slack : aucun rattrapage. **(c) Expiration** : une alerte ou un brief non envoyé dans le délai du réglage « délai d'expiration de l'envoi » (24 h) après son évaluation passe « expirée » et ne part jamais (24 h pile : expirée). | Décisions de Déthié, 11/12/2026 |
| C22 | **Taux de désinscription par commercial**, deux taux affichés côte à côte et nommés : **« en montant »** = montant désinscrit ÷ montant inscrit ; **« en nombre »** = nombre de désinscriptions ÷ nombre d'inscriptions. Rattachement par la **date CA** de la transaction (une désinscription porte la date de la vente qu'elle annule ; vérifié le 15/12/2026 : 1 149 rapprochements sur 1 150) et par le commercial du CA (C2) : c'est un taux **par période de vente**. Le taux en montant est le **taux de pilotage**. Inscrit = transaction de type Inscription ; aucun inscrit : pas de taux. Une période est **provisoire** tant que son dernier jour a moins que le réglage « délai de maturité » (120 jours au départ), **mûre** ensuite (fin + délai : mûre). Semaine, mois et 90 jours : mêmes bornes que C16. | Décision de Déthié, 15/12/2026 ; délai mesuré au lot 6 (95 % des désinscriptions d'une cohorte mûre arrivent en 116 jours) |
| C23 | **Clients non appelés depuis plus de N jours** (N = 60 au départ, en réglage, « à ajuster »). Périmètre : les clients de N-1 de C17 (année glissante, amendée le 18/12/2026, lot 8 ; l'écran affiche « Clients <N-1> », l'année venant de la date du jour à Paris), par commercial (Propriétaire du contact, même rattachement que C17, sinon « non rattaché »). **Dernier appel** = le plus récent entre le champ Airtable « Last Aircall call timestamp » du client et les **appels sortants en base** vers son numéro haché (Aircall, historique Aircall repris de HubSpot, Flunter ; après dédoublonnage C3). Âge en jours de Paris : appelé il y a N jours = appelé ; N + 1 = non appelé. Client sans aucun appel connu : **« jamais appelé »**, compté à part ; sans numéro exploitable : compté à part. **Couverture** calculée depuis les données : pour chaque source (Aircall, Flunter), la date du plus ancien appel en base ; si la période de N jours commence avant la plus récente des deux (ou qu'une source n'a aucun appel), l'écran affiche « couverture incomplète : appels <source> en base depuis le JJ/MM/AAAA » et marque les « jamais appelés » non fiables ; l'avertissement disparaît seul quand la couverture dépasse N jours. Aucune lecture HubSpot (ADR-001). | Décisions de Déthié, 15/12/2026 ; amendée le 18/12/2026 (lot 8) |
| C24 | **Variable estimé** = taux du réglage (5,5 %) × CA net du mois à date (aujourd'hui compris ; mois passé : le mois entier), par commercial de l'**équipe des 8** (Équipe et Équipe - CA seulement), freelances exclus. CA net = celui de la vue Mois (même fonction). Arrondi au centime, demi vers le haut ; total équipe = somme des variables arrondies. Libellé « estimé » : le CA net du mois peut encore baisser (désinscriptions datées après coup). | Décision de Déthié, 15/12/2026 |
| C25 | **Appels d'un utilisateur sans commercial actif : ignorés partout** (amende C3, C10, ADR-005 ; minimisation, ADR-006). Un appel n'est gardé que si son utilisateur Aircall ou Flunter correspond, par l'email (sans casse ni espaces, unique parmi les actifs), à un commercial **actif** de la table Commerciaux ; l'historique Aircall repris de HubSpot, par `hubspot_id`. Sinon (utilisateur inconnu, ancien commercial, email partagé, appel sans utilisateur) : **pas stocké** à la collecte, aucun avertissement « utilisateurs sans correspondance », **aucun bloc « non rattaché »** pour les appels, absent de tout indicateur (C23 compris). Les appels déjà en base de ces utilisateurs sont supprimés par la migration du correctif 6 bis. Un commercial actif « Hors dashboard » ou au périmètre vide garde ses appels en base mais n'est affiché dans aucun bloc d'activité. Une personne ajoutée plus tard : ses appels arrivent à la collecte suivante, son historique par la reprise manuelle (`docs/mise-en-service.md`). | Décision de Déthié, 16/12/2026 |
| C26 | **Taux de conversion appel décroché → vente le jour même (J+1 de marge)**. **Base** : les contacts joints du commercial le jour J, au sens de l'écran quotidien : appels sortants, après dédoublonnage C3, décrochés au sens de C4 (durée de conversation strictement supérieure au réglage « appel décroché »), numéros hachés distincts, Aircall et Flunter confondus ; un numéro illisible n'est pas un contact. Un contact est le triplet (commercial, jour J, numéro). **Converti** : un client dont le numéro haché (table Clients, ADR-006 amendée) est celui du contact a une **vente** au sens de C13 attribuée au **même commercial** (deal_closer, C2), datée du jour J ou du **jour ouvré suivant** (C6 ; vendredi → lundi, veille d'un férié → jour ouvré d'après). Toute vente compte, réinscription comprise (le champ Airtable « premier achat sous 30 jours » n'est pas repris). Le client d'une vente vient des liens vérifiés transaction → inscription → client (lot 6) ; une vente de type Devis n'a pas de client lié et ne convertit jamais (Q32). **Numéro partagé** par plusieurs clients : converti si l'un d'eux remplit la condition ; nombre de cas affiché. **Contact sans client rapproché** : compté dans la base, jamais converti ; sa part est affichée. **Taux** = convertis ÷ contacts, en %, une décimale, demi vers le haut ; aucun contact : pas de taux. **Maturité** : un jour J n'entre dans le taux qu'une fois son jour ouvré suivant terminé (comme C22). **Affichage** : vue détaillée, semaine (lundi au dimanche) ou mois calendaire, par commercial et par bloc ; pas de taux au jour. Équipe hors « Équipe - CA seulement » (C7) ; freelances à part (C8) ; total d'un bloc = somme des contacts de ses commerciaux (Q32). **Fail-closed** : règle C17 ou liens transaction → client non vérifiés, ou aucun numéro de client haché en base : « non disponible » avec le motif, jamais « 0 % ». | Décision de Déthié, 18/12/2026 |
| C27 | **Absences des commerciaux** (aucune source fiable : les congés sont annoncés en texte libre dans Slack). **Saisie** dans la page Réglages : commercial actif hors « Hors dashboard » (Équipe, Équipe - CA seulement, Freelance), du, au, **dates incluses, jours entiers** ; ajout, modification des dates et suppression journalisés dans le journal des réglages (qui, quand, avant, après) ; refus si la fin précède le début ou si l'absence chevauche une autre absence du même commercial, à l'écran comme en base. **Effets d'un jour d'absence** : (a) aucune alerte d'appels ce jour-là (C18 (e) et (f)) ni ligne « sans appel » ; le brief affiche « En congé : <nom>, retour le <jour ouvré suivant la fin> » ; (b) le jour sort des moyennes d'activité de la vue semaine du commercial (appels par jour, temps par jour, heure moyenne du premier appel : le diviseur devient les jours ouvrés terminés moins ses jours d'absence) et de la moyenne de C18 (f) ; (c) il ne compte pas dans la série de C18 (d). **Rien d'autre ne change** : CA, appels du jour, conversion, objectifs ; la vue détaillée des jours sans vente non plus. L'effet sur les objectifs mensuels attend Laura. | Décision de Déthié, 21/12/2026 |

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
| Fuite des performances nominatives | Accès restreint (ADR-004) : reporté le 08/12/2026, livré au lot 7 (connexion par lien ou code, liste `DASHBOARD_EMAILS` et domaine `medere.fr`, ADR-004 amendée le 16/12/2026) |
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
| D7 | L'accès restreint (ADR-004) ralentit la construction. | Les données s'affichent **sans restriction d'accès** pour avancer ; ADR-004 reportée, reprise par le lot « Accès restreint » en fin de feuille de route. Les routes de collecte restent protégées par `CRON_SECRET`. **Levée au lot 7** (16/12/2026). | Déthié, 08/12/2026 |
| D8 | Lot 7 : mode de connexion et droits. | Connexion par lien ou code envoyé par email (Supabase Auth) au lieu de Google ; liste `DASHBOARD_EMAILS` en variable d'environnement **et** domaine `medere.fr` ; deux personnes, toutes deux autorisées à modifier les réglages (ADR-004 amendée). | Déthié, 16/12/2026 |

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
| Q12 | ~~Qui est administrateur Aircall pour créer la clé API ?~~ — **close le 15/12/2026** : clé fournie, variables ajoutées dans Vercel, collecte Aircall en production depuis le 08/12/2026 (Déthié). Restent : la recette Aircall du lot 3 et la reprise de l'historique de 6 mois (après le commit du lot 6). | — | — |
| Q13 | D'où vient le champ « Commercial performance score » ? (point du brief pour Déthié) | Déthié | Non bloquant |
| Q14 | Budget : Supabase Pro (~25 $/mois, à reconfirmer sur la page de tarifs). **Plus bloquant pour le lot 1** : plan gratuit pendant la construction (D6) ; la validation de Harry est requise avant le passage au plan Pro, une fois tout déployé. | Harry | Passage au plan Pro |
| Q15 | Faut-il tirer des données de pipe de HubSpot en plus des devis Airtable ? (point du brief pour Déthié) | Déthié | Non bloquant |
| Q16 | ~~Champ « aircall_user_id » à créer dans la table Commerciaux~~ — **close le 10/12/2026** sans champ Airtable : Aircall est rattaché par l'email de l'utilisateur de l'appel, comme Flunter (ADR-005 amendée). | — | — |
| Q17 | Les devis de la personne au périmètre « Équipe - CA seulement » : comptés dans l'équipe (lecture du lot 3 : les devis sont un résultat commercial, comme le CA) ou exclus comme l'activité (C7) ? | Laura | Non bloquant |
| Q18 | Flunter compose en parallèle : 94 % des appels « annulés » sont des appels lancés en même temps qu'un autre (lot 0). Appliquant C10 telle quelle, ils comptent comme appels passés (ex. sur les jours de recette, jusqu'à 51 annulés pour un commercial sur 89 appels). Faut-il les exclure ? | Laura | Non bloquant ; la règle du brief est appliquée telle quelle |
| Q19 | Colonne « du soir » (C6) : à partir de quelle heure un appel ou une vente est-il « du soir » ? Aucun seuil n'est fixé. Au lot 4, les appels du soir d'un jour ouvré restent dans leur jour réel et donc dans les moyennes d'activité ; seuls le week-end et les fériés sont à part. Le seuil, une fois fixé, sera un réglage modifiable par Laura. | Laura | Non bloquant |
| Q20 | Écart en % face à une référence **négative** (désinscriptions supérieures aux ventes) : le lot 4 n'affiche alors que l'écart en euros, comme pour une référence à 0 €. À confirmer. | Laura | Non bloquant |
| Q21 | ~~Transactions incomplète en décembre 2025 et janvier 2026 : faut-il repousser la couverture N-1 ?~~ — **close le 11/12/2026** : couverture N-1 au 01/02/2026, en réglage (D1 amendée). Source : docs/reconnaissance.md §6 (écarts de 82 939,92 € et 22 849,40 € avec Inscriptions en décembre 2025 et janvier 2026 ; de −480,62 € à +494,00 € par mois de février à novembre 2026). | — | — |
| Q22 | Heures des alertes : brief du matin à 9:00 et alerte « mercredi soir » à 20:00, heure de Paris, **provisoires**. Ce sont des réglages en base ; Laura tranche. | Laura | Non bloquant |
| Q23 | Lectures du lot 5 à confirmer : brief les seuls jours ouvrés (pas le samedi, le dimanche ni un férié) ; un mercredi férié évalué comme un autre mercredi ; une vente du week-end ou d'un férié ne coupe pas une série de jours ouvrés sans vente ; « inférieur de 20 % » compris comme une baisse d'au moins 20 % (−20,0 % déclenche, −19,9 % non) ; alerte « devis non signé » limitée aux devis de l'équipe des 8. | Laura | Non bloquant |
| Q24 | Liste des clients à réinscrire : elle n'affiche que le commercial, le montant des inscriptions 2025 et un lien vers la fiche Airtable (aucun nom, aucun numéro, ADR-006). Suffit-elle pour agir ? Afficher un nom de client exige une nouvelle ADR (ADR-006, conséquences). | Laura | Non bloquant |
| Q25 | Destinataire Slack des alertes : le brief du lot 5 la fixe par la variable d'environnement SLACK_DESTINATAIRE_ID. La règle maison range les identifiants Slack des personnes dans l'annuaire Airtable (table Commerciaux, « slack_user_id »). Faut-il, à terme, lire la destinataire dans l'annuaire ? | Déthié | Non bloquant |
| Q26 | « Devis du jour » (lot 3) compte aussi les devis sans statut créés ce jour-là, alors que le lot 5 les exclut de tous ses indicateurs. Aligner le lot 3 ? Comportement du lot 3 inchangé en attendant. | Laura | Non bloquant |
| Q28 | Devis collecté en retard (vu pour la première fois après la mise en service, déjà au-delà des 7 jours au brief précédent) : lu à la lettre de C19, il n'a pas « franchi les 7 jours depuis le brief précédent » ; il est inscrit « état initial », hors du bloc du brief. Le compter plutôt dans le bloc du brief suivant ? | Laura | Non bloquant |
| Q27 | ~~Seuils et heures des alertes modifiables dans l'interface~~ — **close au lot 7 (16/12/2026)** : page Réglages, tous les réglages de la table, modifiables par les personnes autorisées, journal immuable des modifications. | — | — |
| Q29 | **Part du CA issue du Direct DPC attribué** (KPI de priorité 2, non codé au lot 6) : deux lectures possibles des données Airtable de la table Inscriptions. **(a)** le champ « Direct DPC avec propriétaire HS ? » vaut 1 ; **(b)** le champ « Source » vaut « Inbound ». Laquelle ? | Laura | KPI Direct DPC |
| Q30 | **CA par heure au téléphone** : Aircall est collecté depuis le 08/12/2026, mais la règle n'est pas écrite (CA de quelle période ÷ quelles heures : durée de conversation des appels sortants décrochés ? sonnerie exclue ? Aircall et Flunter ensemble, après C3 ?). En attendant, l'écran affiche « non disponible » ; aucun calcul sur Flunter seul. | Laura | KPI CA par heure |
| Q31 | Lectures du lot 6 à confirmer : (a) taux de désinscription : le dénominateur « inscrit » compte toutes les transactions de type Inscription, y compris celles à 0 € (156 sur 6 638 au 15/12/2026) ; (b) variable estimé d'un mois au CA net négatif : affiché négatif, tel quel ; (c) spécialité regroupée sur le texte exact d'Airtable (espaces de début et de fin retirés) ; (d) « Type de client en 2026 » : la formule Airtable classe « Nouveau » tout client dont la **date du premier achat** est postérieure au 31/12/2024, donc **un client 2025 est « Nouveau »** en 2026 ; le dashboard affiche la valeur Airtable telle quelle. | Laura | Non bloquant |
| Q32 | Lectures du lot 8 à confirmer : (a) **total d'un bloc** du taux de conversion (C26) = somme des contacts des commerciaux : un même numéro joint le même jour par deux commerciaux compte deux contacts, chacun jugé sur ses propres ventes ; (b) une **inscription liée à plusieurs clients** n'est rattachée à aucun (règle C17 gardée), alors que le rollup Airtable la compterait pour chacun : aucun cas en 2025 au 21/12/2026, un écart possible plus tard ; (c) une **vente de type Devis** n'a pas de lien vers un client dans Airtable : elle ne convertit jamais un appel (C26) ; (d) un appel du **week-end ou d'un férié** est un jour J comme un autre, son jour ouvré suivant est le prochain jour ouvré. | Laura | Non bloquant |
| Q33 | Lectures du lot 8 bis à confirmer : (a) « **En congé** » dans le brief ne liste que le bloc Équipe, périmètre des alertes d'appels ; un freelance ou un commercial « CA seulement » absent n'y figure pas ; (b) collecte Aircall ou Flunter **en retard** : seules les alertes d'appels sont suspendues, le brief du CA part avec le motif ; (c) la **fenêtre de 28 jours** est fixe (règle de Laura « 4 dernières semaines »), sans réglage ; (d) la **vue détaillée « jours sans vente »** garde sa définition, seule l'alerte C18 (d) retire les absences ; (e) une absence saisie **après coup** au début d'une série sans vente déplace le début de la série : la série peut alors être signalée une seconde fois ; (f) un appel passé un jour d'absence reste compté partout ailleurs (appels du jour, conversion) ; (g) la vue semaine n'a pas de moyenne d'équipe aujourd'hui : rien à exclure à ce niveau ; (h) fréquence observée du 07/12 au 18/12/2026 : 15 premiers appels tardifs et 37 activités en baisse sur 70 évaluations, à mettre en regard des seuils. | Laura | Non bloquant |
