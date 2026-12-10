# ADR-006 — Données personnelles des professionnels de santé

- Statut : accepté (03/12/2026), complété le 10/12/2026 au lot 3 (hachage, champs Flunter, rotation)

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
- Données de CA : montant, date, commercial, format, spécialité. Pas le nom du client.

## Conséquences

- Le dashboard ne peut pas afficher « qui » a été appelé. S'il le faut un jour (liste d'action de
  clients à rappeler), une nouvelle ADR définit ce qui est affiché, à qui, et la durée de conservation.
- La rotation de `PHONE_HASH_SECRET` impose de recalculer tous les hachages. Aucun numéro n'étant
  stocké en clair, le recalcul passe par une relecture des sources : procédure dans
  `docs/mise-en-service.md` (« Rotation de PHONE_HASH_SECRET »). Les anciens hachages sont effacés
  avant la relecture plutôt que mélangés aux nouveaux (fail-closed : un contact unique manquant
  plutôt qu'un même contact compté deux fois).
- La durée de conservation des données collectées est **à fixer** (point RGPD signalé, comme sur le
  projet des questionnaires).
