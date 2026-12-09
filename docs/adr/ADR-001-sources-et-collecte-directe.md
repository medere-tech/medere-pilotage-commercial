# ADR-001 — Sources de données et collecte directe

- Statut : accepté (03/12/2026, décision de Déthié), amendé le 08/12/2026 après le lot 0

## Contexte

Les données du dashboard vivent dans quatre outils. Plusieurs chemins existent pour la même donnée :
les appels Aircall arrivent à la fois dans HubSpot et dans une table Airtable alimentée par un flux
dont on ne connaît ni le constructeur ni la maintenance. Les données relayées par un outil
intermédiaire sont fragiles : le libellé de la source Aircall dans HubSpot a changé trois fois entre
avril et mai 2026, et un filtre sur l'ancien libellé aurait effacé sans bruit tout l'historique 2025.

## Décision

Chaque donnée est lue **à sa source d'origine**, quand elle en offre un accès :

| Donnée | Source | Accès |
|---|---|---|
| CA, inscriptions, désinscriptions, devis, clients | Airtable (fait foi) | API, jeton en lecture seule limité à la base Médéré |
| Annuaire des commerciaux (actifs) | Airtable, table Commerciaux | idem |
| Appels Aircall | **Aircall** | API publique, clé dédiée (6 derniers mois accessibles) |
| Historique Aircall plus ancien | **HubSpot**, reprise unique | app privée, lecture seule, les trois libellés de source Aircall (amendement du 08/12/2026) |
| Appels Flunter | **HubSpot** (faute d'API Flunter connue) | app privée, lecture seule, filtre `hs_object_source_detail_1 = "Flunter"` |
| Objectifs mensuels | Notion (lieu à confirmer, Q7) | à définir au lot 4 |

- Le filtre Flunter porte sur un champ **système** rempli par l'intégration, pas sur une propriété
  créée par l'équipe.
- Si Flunter ouvre une API ou des webhooks (Q11), une nouvelle ADR remplace la lecture HubSpot.
- La table Airtable « Appels commerciaux » n'est pas une source : elle sert de référence de recette.
- Aucune écriture dans aucune source. Toutes les écritures vont dans la base du projet (ADR-002).

## Conséquences

- Chaque collecte contrôle son volume : une source qui rend brutalement beaucoup moins de lignes que
  la veille déclenche un signalement au lieu d'être acceptée en silence.
- Le dashboard affiche, pour chaque source, l'heure de la dernière collecte réussie.
- Un changement de libellé côté HubSpot n'affecte que Flunter, et le contrôle de volume le détecte.
- **Résistance aux renommages (amendement du 08/12/2026, décision de Déthié).** Airtable est lu
  uniquement par ID de table et de champ (`returnFieldsByFieldId`). Une cellule de select arrive
  sous le nom de l'option : le code la traduit en ID d'option à l'aide du schéma lu à l'exécution,
  et ne compare jamais un nom d'option écrit en dur. HubSpot est lu par le **nom interne** des
  propriétés, jamais par leur libellé. `ids:verify` traite un renommage (même ID, nouveau nom)
  comme un avertissement et un ID disparu comme un échec. La valeur du filtre Flunter
  (`hs_object_source_detail_1`) reste une donnée saisie dans HubSpot : son changement relève du
  contrôle de volume ci-dessus.
- Les emails des commerciaux sont lus dans Airtable à l'exécution quand c'est utile ; aucun n'est
  écrit dans le dépôt (test « dépôt › ne contient aucune adresse email »).
