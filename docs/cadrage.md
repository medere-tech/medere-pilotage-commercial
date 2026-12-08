# Cadrage — dashboard de pilotage commercial

État au 03/12/2026. Source : brief de Laura du 02/12/2026, reconnaissance des données du 03/12/2026
et décisions de Déthié du 03/12/2026. Tout ce qui n'est pas daté et attribué est « à confirmer ».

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
- **Équipe des 8** (constat du 03/12, à confirmer par Laura) : les 8 commerciaux actifs qui portent
  du CA en propre. Une commerciale en fait partie mais n'a pas de données d'appel (elle travaille sur
  WhatsApp) : périmètre « CA seulement », elle compte dans le CA et en est **exclue des indicateurs d'activité et des moyennes
  d'activité** de l'équipe.
- **Freelances** (deux personnes) : exclus du CA de l'équipe des 8 et de ses
  objectifs, affichés dans un **bloc dédié**.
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

### Vue semaine, mois et comparaisons

Le CA se lit toujours face à trois repères : l'objectif, la même période du mois précédent, la même
période de l'année précédente. **Comparaisons à périmètre égal** (même nombre de jours ouvrés écoulés).

- **Semaine en cours** : CA équipe vs 13 000 € avec reste à faire et projection au rythme actuel ;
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
| C3 | **Appels** : Aircall et Flunter additionnés, en dédoublonnant un même numéro appelé au même moment par le même commercial. | Brief ; fenêtre exacte à confirmer (Q4) |
| C4 | **Appel décroché** : voir Q1. | **À trancher** |
| C5 | **Fuseau** : heure de Paris pour toutes les heures d'appel. | Brief |
| C6 | **Jours ouvrés** : lundi au vendredi, jours fériés exclus, pour les moyennes et les comparaisons à date équivalente. Les appels et ventes du soir et du week-end sont comptés, rattachés à leur jour réel et visibles dans une colonne dédiée. | Brief ; liste des fériés à sourcer (lot 0) |
| C7 | **Périmètre « CA seulement »** (la commerciale sur WhatsApp) : exclue des indicateurs et moyennes d'activité, incluse dans le CA. | Brief |
| C8 | **Freelances** : hors CA et objectifs de l'équipe des 8, bloc dédié. | Brief |
| C9 | **Rafraîchissement** : au minimum toutes les heures, 7 jours sur 7, y compris tard le soir. | Brief |
| C10 | **Appels sortants seulement** dans les indicateurs d'appels ; les appels entrants Flunter (~3,5 %) sont exclus. | Recommandation du 03/12, à confirmer (Q3) |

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
| Fuite des performances nominatives | Accès restreint dès le premier déploiement (ADR-004) |
| Données personnelles de PS hors de leurs outils | Numéros hachés, aucun nom ni résumé d'appel stocké (ADR-006) |
| Le flux Aircall → Airtable existant tombe (constructeur inconnu) | Sans effet sur ce projet : Aircall est lu à la source |

## 7. Questions ouvertes

| # | Question | Qui tranche | Bloque |
|---|---|---|---|
| Q1 | Qu'est-ce qu'un appel décroché ? Recommandation : Flunter = qualification « Humain/Human » ; Aircall = conversation > 0 et tag sans « NRP » (règle actuelle d'Airtable). Le seuil de 30 s du brief compterait des messageries Flunter (jusqu'à 41 s observées). | Laura | Lot 3 |
| Q2 | La durée Flunter dans HubSpot inclut-elle la sonnerie ? (Aircall : non, vérifié) | Lot 0 (mesure sur un appel test) | Lot 3 |
| Q3 | Les appels entrants comptent-ils ? Recommandation : non. | Laura | Lot 3 |
| Q4 | Fenêtre de dédoublonnage Aircall/Flunter : la « même minute » du brief est fragile ; le lot 0 mesure les vrais cas. | Laura, après lot 0 | Lot 3 |
| Q5 | Une désinscription baisse le CA du jour où elle arrive (règle C1 actuelle) ou du jour de la vente d'origine ? | Laura | Lot 2 |
| Q6 | Une transaction « Devis » et l'inscription qui en découle : comptées deux fois ? | Lot 0 (cas réels) puis Laura | Lot 2 |
| Q7 | Où sont les objectifs mensuels dans Notion, et qui y a accès ? À terme, les saisir dans le dashboard ? | Laura | Lot 4 |
| Q8 | Devis : faut-il des statuts « Refusé » / « Expiré » et une vraie date d'envoi ? | Laura | Lot 5 |
| Q9 | « Nouveau client » : le champ Airtable compte comme nouveau tout premier achat après le 31/12/2024. Définition voulue ? | Laura | Lot 6 |
| Q10 | Confirmation de l'équipe des 8 et des périmètres (équipe, freelance, CA seulement). | Laura | Lot 2 |
| Q11 | Flunter a-t-il une API ou des webhooks ? | Arnaud (contact Flunter) | Non bloquant (HubSpot en attendant) |
| Q12 | Qui est administrateur Aircall pour créer la clé API ? | Harry / Justine | Lot 3 |
| Q13 | D'où vient le champ « Commercial performance score » d'Airtable ? Non utilisé tant que l'origine est inconnue. | Déthié | Non bloquant |
| Q14 | Budget : Supabase Pro (~25 $/mois). | Harry | Lot 1 |
| Q15 | Faut-il tirer des données de pipe de HubSpot en plus des devis Airtable ? (point ouvert du brief) | Laura | Non bloquant |
