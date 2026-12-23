# ADR-006 — Données personnelles des professionnels de santé

- Statut : accepté (03/12/2026), complété le 10/12/2026 au lot 3 (hachage, champs Flunter, rotation),
  amendé le 18/12/2026 par Déthié au lot 8 (numéros de tous les clients), amendé le 22/12/2026 par
  Déthié au lot 9 (spécialité et date du dernier appel par client)

## Contexte

Les appels contiennent des données personnelles de PS : numéro appelé, nom dans le titre HubSpot,
résumé de la conversation par l'IA de Flunter, lien vers l'enregistrement. Le dashboard n'a besoin
d'aucune de ces données en clair : il compte des appels, des durées et des contacts uniques.

## Décision

- Le numéro appelé est stocké **haché** : HMAC-SHA256 du numéro normalisé au format E.164, avec le
  secret `PHONE_HASH_SECRET` (au moins 32 caractères), par le module `crypto` natif de Node, sans
  dépendance (`src/lib/appels/hachage.ts`). Normalisation : séparateurs retirés, préfixe « 00 »
  lu « + » ; un numéro sans indicatif, « anonymous » ou illisible donne un hachage nul — on ne
  devine jamais un indicatif (l'appel compte, mais pas comme contact unique). Le hachage permet de dédoublonner, de compter les contacts uniques et
  de rapprocher un appel d'un client (même hachage appliqué au numéro de la table Clients), sans
  stocker le numéro.
- **Jamais stockés** : nom du PS, titre de l'appel, résumé, transcription, lien d'enregistrement,
  tags libres autres que ceux qui servent une règle (ex. « NRP »). Pour Flunter (lot 3) : ni
  `transcript`, ni `transcriptResume`, ni `recordingUrl`, ni `voiceMailMessageUrl`, ni `contact`,
  ni nom de campagne ; seuls `uuid`, numéro haché, `isIncoming`, `callStatus`, `callOutcome`,
  `callDuration`, `createdAt` (UTC) et l'utilisateur (`uuid` ; email pour le rattachement,
  table `flunter_utilisateurs`) sont gardés.
- Les tables brutes ne gardent que les champs nécessaires aux indicateurs, listés dans la migration.
- **Minimisation des appels (C25, décision de Déthié du 16/12/2026)** : seuls sont stockés les
  appels d'un utilisateur Aircall ou Flunter rattaché à un commercial **actif** de la table
  Commerciaux (email, ADR-005), et l'historique Aircall de HubSpot d'un propriétaire rattaché par
  `hubspot_id`. Les appels des autres utilisateurs (standard, support, anciens commerciaux, lignes
  partagées) et les appels sans utilisateur ne sont ni stockés, ni comptés, ni signalés ; leur
  email non plus. Ceux déjà en base ont été supprimés par la migration du correctif 6 bis.
- **Numéros des clients (lot 6, amendé au lot 8, décision de Déthié du 18/12/2026)** : le numéro de
  **tous** les clients de la table Clients est haché à la lecture, avec la même normalisation E.164 et
  le même HMAC que les appels, et n'est jamais stocké ni journalisé en clair (au lot 6, seuls les
  clients 2025 l'étaient). Il sert au rapprochement d'un appel avec un client : clients non appelés
  (C23) et conversion appel décroché → vente (C26). Un numéro vide ou illisible donne un hachage nul ;
  plusieurs clients peuvent partager un même numéro (cas compté par la recette et à l'écran). Le
  secret absent, aucun numéro n'est lu : la collecte le dit et C26 est « non disponible ».
- Données de CA : montant, date, commercial, format, spécialité. Pas le nom du client. Inscriptions
  (lot 8) : date, montant (« Frais »), client lié (identifiant d'enregistrement), désinscrite.
- **Listes de clients (lot 9, décision de Déthié du 22/12/2026)** : une liste d'action (clients à
  réinscrire) peut afficher, par client, sa **spécialité** et la **date de son dernier appel**, en plus
  du commercial, du montant et du lien vers la fiche Airtable. **Jamais de nom, de téléphone ni
  d'email.** Spécialité collectée au lot 9.3.1a (23/12/2026), affichée en
  9.3.1b ; accès du lot 7 inchangé.

## Conséquences

- Le dashboard ne peut pas afficher « qui » a été appelé. Les listes
  d'action se limitent aux champs ci-dessus. Pour en afficher davantage, une nouvelle ADR définit ce qui est affiché, à qui, et la durée de conservation.
- La rotation de `PHONE_HASH_SECRET` impose de recalculer tous les hachages. Aucun numéro n'étant
  stocké en clair, le recalcul passe par une relecture des sources : procédure dans
  `docs/mise-en-service.md` (« Rotation de PHONE_HASH_SECRET »). Les anciens hachages sont effacés
  avant la relecture plutôt que mélangés aux nouveaux (fail-closed : un contact unique manquant
  plutôt qu'un même contact compté deux fois).
- Une personne ajoutée plus tard à la table Commerciaux n'a pas d'historique d'appels en base : ses
  appels arrivent à la collecte suivante, son historique se recharge par la reprise manuelle
  (`docs/mise-en-service.md`, « Reprises manuelles »). Une personne qui quitte l'équipe (statut
  « Plus actif ») garde ses appels déjà stockés, exclus de tous les indicateurs ; leur suppression
  n'est pas automatique (durée de conservation ci-dessous).
- La durée de conservation des données collectées est **à fixer** (point RGPD signalé, comme sur le
  projet des questionnaires).
