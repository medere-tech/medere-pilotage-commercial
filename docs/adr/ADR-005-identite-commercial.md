# ADR-005 — Identifier un commercial d'un outil à l'autre

- Statut : accepté (03/12/2026), amendé le 08/12/2026 après le lot 0, amendé le 10/12/2026 au lot 3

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
  - Flunter (amendement du 10/12/2026 : lu par son API, ADR-001) → email de l'utilisateur Flunter
    de l'appel, comparé **sans tenir compte de la casse** ni des espaces en trop à l'email de la
    ligne Commerciaux, lu dans Airtable à l'exécution. Aucune adresse dans le dépôt. Un utilisateur
    Flunter sans correspondance n'est jamais rattaché au hasard : ses appels sont comptés « non
    rattachés » et l'anomalie (nombre d'utilisateurs, nombre d'appels sur 30 jours) est affichée à
    l'écran et inscrite dans l'avertissement de la collecte.
  - Aircall (amendement du 10/12/2026, Q16 close, décision de Déthié) → email de l'utilisateur
    Aircall de l'appel, **exactement comme Flunter** : comparé sans tenir compte de la casse ni des
    espaces en trop à l'email de la ligne Commerciaux, lu dans Airtable à l'exécution. L'API Aircall
    rend cet email dans `user` de chaque appel (« Full User object who took or made the Call »,
    documentation officielle, objet Call ; l'exemple de « List all Calls » contient `email`) ;
    `user` peut être nul (appel entrant manqué). **Aucun champ Airtable à créer** : le champ
    « aircall_user_id » prévu au lot 0 est abandonné. Un utilisateur Aircall sans correspondance
    est compté et signalé, jamais rattaché au hasard. L'identifiant Aircall de l'utilisateur ne
    sert que de clé technique (table `aircall_utilisateurs`, anomalies affichées sans email).
  - Historique Aircall repris de HubSpot (reprise unique) → `hubspot_owner_id` de l'appel, comparé
    au « hubspot_id » de la ligne Commerciaux.
- Le périmètre de chaque personne (Équipe, Équipe — CA seulement, Freelance, Hors dashboard) est un
  champ de sa ligne Commerciaux, modifiable sans Déthié.

## Conséquences

- Un commercial qui arrive ou part se gère dans Airtable, sans déploiement.
- Un appel ou une vente qu'on ne sait pas rattacher n'est jamais attribué « au plus proche » :
  il est compté à part et visible (fail-closed).
