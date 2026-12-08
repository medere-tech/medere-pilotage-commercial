# ADR-005 — Identifier un commercial d'un outil à l'autre

- Statut : accepté (03/12/2026), amendé le 08/12/2026 après le lot 0

## Contexte

Chaque outil désigne un commercial différemment : un nom de ligne dans Aircall, « Effectué par » en
texte libre dans Flunter, un numéro de propriétaire dans HubSpot, un nom dans le champ `deal_closer`
d'Airtable. Les mêmes noms s'écrivent différemment d'un outil à l'autre (nom de famille en
majuscules ou non, casse variable). Les numéros de téléphone de la table Commerciaux ne correspondent pas
aux lignes réellement utilisées.

## Décision

- L'identifiant pivot est l'**identifiant de propriétaire HubSpot**, porté par la ligne Airtable
  Commerciaux (champ « hubspot_id »).
- Seules les lignes au statut **« Actif »** sont lues (décision de Déthié du 03/12/2026).
- Correspondances :
  - Airtable Transactions → `deal_closer` comparé au `hubspot_name` de la même table Commerciaux,
    **sans tenir compte de la casse** ni des espaces en trop (amendement du 08/12/2026 : 14 transactions
    de 2026 portent le nom d'un actif avec une autre casse). Aucune autre normalisation. Une valeur sans correspondance part dans
    le bloc « non attribué » et est comptée dans le rapport de collecte.
  - Flunter (via HubSpot) → `hubspot_owner_id` de l'appel. « Effectué par » sert seulement de contrôle.
  - Aircall → champ « aircall_user_id » à ajouter à la ligne Commerciaux (lot 0 relève les valeurs).
- Le périmètre de chaque personne (Équipe, Équipe — CA seulement, Freelance, Hors dashboard) est un
  champ de sa ligne Commerciaux, modifiable sans Déthié.

## Conséquences

- Un commercial qui arrive ou part se gère dans Airtable, sans déploiement.
- Un appel ou une vente qu'on ne sait pas rattacher n'est jamais attribué « au plus proche » :
  il est compté à part et visible (fail-closed).
