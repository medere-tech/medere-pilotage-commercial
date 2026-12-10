# Reconnaissance — Lot 0

Relevé du 08/12/2026, en **lecture seule** : API de schéma et d'enregistrements Airtable, API CRM
HubSpot (app privée), documentation officielle d'Aircall (aucune clé Aircall disponible), dépôt public
`medere-tech/medere-quiz-commerciaux`. Aucune écriture dans aucune source.

Règles de ce document : aucun identifiant (base, table, champ, option, enregistrement, propriétaire),
aucune donnée personnelle. Les identifiants relevés sont dans `exports/ids-releves.json` (ignoré par
git), qui alimentera le module de configuration du lot 1. Les commerciaux actifs sont désignés par
un **pseudonyme technique C1…C10** (ordre de l'identifiant d'enregistrement Airtable) ; la
correspondance est dans le même fichier d'export.

Scripts de mesure : `scripts/explore-*.mjs` (ignorés par git), lancés avec
`node --env-file=.env.local`. Les numéros de téléphone sont hachés en mémoire (HMAC avec une clé
aléatoire jetable) ; aucun nom, résumé ni titre d'appel n'est écrit sur disque.

---

## 1. Airtable : schéma confirmé

Sortie de l'API de schéma (`GET meta/bases/{base}/tables`, script `explore-airtable-schema.mjs`) :
base « Médéré », 13 tables, seule base visible par le jeton. Le niveau de permission renvoyé pour
l'utilisateur du jeton est « create » : c'est le droit de l'utilisateur, pas le scope du jeton. Les
scopes (lecture seule attendue) ne sont **pas vérifiables sans tenter une écriture** : à confirmer par
Déthié dans la page des jetons Airtable.

**Les 49 champs nommés dans `docs/donnees.md` existent tous, sous leur nom exact** (script
`explore-airtable-ids.mjs` : « Total : 49 confirmés, 0 absents »). Types relevés :

| Table | Champ | Type API | Remarque vérifiée |
|---|---|---|---|
| Transactions | Date de comptabilisation CA | date | sans heure |
| Transactions | Montant final | formule → currency | `IF(Type = "Désinscription", -1 × Montant temp., Montant temp.)` |
| Transactions | Type | select | Inscription, Désinscription, Devis |
| Transactions | deal_closer | formule → texte | inscriptions_deal_closer, sinon désinscription_deal_closer, sinon devis_deal_closer |
| Transactions | Format | select | 5 options dont la valeur parasite « Classe virtuelle, Classe virtuelle » |
| Transactions | Created_at | formule → texte | `CREATED_TIME()` en Europe/Paris, « JJ/MM/AAAA HH:mm:ss » |
| Transactions | Heure de la transaction | formule → texte | heure de création, Paris |
| Inscriptions | deal_closer | formule → texte | voir constat A3 |
| Désinscriptions | Frais | formule | l'API la renvoie sous forme de **tableau** d'un nombre, pas d'un nombre |
| Devis | Created_at | createdTime | |
| Devis | Statut | select | Envoyé, Signé (mais 9 devis sans statut, §5) |
| Clients | Date du dernier appel | rollup | de « Date de l'email » des Inscriptions : **confirmé, ce n'est pas un appel** |
| Appels commerciaux | in_call_duration | formule | heures, answered→ended, 30 s forcées si égal |
| Appels commerciaux | is_answered | formule | durée > 0 et Tag sans « NRP » |
| Appels commerciaux | Commercial | select | 19 options (emails, non reproduites) |

Champs utiles **non cités** par `donnees.md` : Transactions « Dernière modification »
(lastModifiedTime, utile à la collecte incrémentale), « Inscriptions » et « Désinscriptions » (liens),
« devis_deal_closer » (texte saisi) ; table **« Devis normalisé »** (une ligne par formation d'un
devis), absente de `donnees.md`.

**Commerciaux** : 20 lignes, 10 « Actif », 10 « Plus actif ». Les deux champs à créer
(« Périmètre dashboard », « aircall_user_id ») n'existent pas encore (attendu, §8).
Pour les 10 actifs : hubspot_id rempli et correspondant à un propriétaire HubSpot **actif** (10/10),
email identique à celui du propriétaire HubSpot (10/10), hubspot_name rempli (10/10),
slack_user_id rempli 9/10 (vide pour C7). Pour C2 et C9, le nom du propriétaire HubSpot ne diffère
de hubspot_name que par la casse.

### Constats Airtable

- **A1 — Casse de deal_closer.** 14 transactions de 2026 (juin, juillet, octobre ; 8 pour C4, 6 pour
  C9) portent le nom d'un actif écrit avec une autre casse que hubspot_name. La règle « à l'identique »
  d'ADR-005 les enverrait au bloc « non attribué ». Elles arrivent toutes par le lien Inscriptions ou
  Désinscriptions (`explore-transactions-attrib.mjs`). Aucune dans la semaine du §5.
- **A2 — Valeurs de deal_closer** sur 7 853 transactions : 7 046 nom d'actif exact, 14 casse
  différente, 428 « Direct DPC », 266 nom d'un inactif, 21 inconnues de la table Commerciaux
  (3 valeurs distinctes, dont 1 issue de deux inscriptions liées jointes par une virgule), 78 vides.
- **A3 — deal_closer des Inscriptions dépend de `TODAY()`.** Sans propriétaire HubSpot, la formule
  rend une chaîne vide le jour même de « Date de l'email », puis « Direct DPC » à partir du lendemain
  (si la date est après le 01/09/2025). Une collecte du jour voit donc « vide », la reprise de nuit
  « Direct DPC » : les deux sont hors équipe, sans effet sur le CA de l'équipe, mais la reprise de
  nuit (ADR-003) est nécessaire pour que le libellé se stabilise.
- **A4 — Noms de personnes codés en dur dans des formules** (Inscriptions : deal_closer et « Direct
  DPC avec propriétaire HS ? »). Ils servent à repérer les freelances. Constat seulement : ce projet ne
  les reprend pas.
- **A5 — Qualité des montants** : Montant final conforme à sa formule sur 7 852 lignes sur 7 852
  numériques, aucun montant hors centime, aucun montant négatif hors désinscription ; 1 ligne sans
  Type, sans date et sans montant (à ignorer, et à compter dans le rapport de collecte).
- **A6 — Dates** : pour 6 799 transactions la création a lieu le jour de la date de comptabilisation ;
  489 sont créées plus de 30 jours après leur date (rattrapages), ce qui justifie la reprise de nuit
  et l'usage de « Dernière modification » plutôt que de la date de création.

---

## 2. Aircall (sans clé : documentation officielle seulement)

Source : référence de l'API publique, `https://developers.aircall.io/api-references` (l'ancienne
adresse `developer.aircall.io` redirige en 301). Les citations ci-dessous ont été retrouvées
textuellement dans la page téléchargée le 08/12/2026.

| Sujet | Ce que dit la doc | URL |
|---|---|---|
| Authentification | Basic Auth `api_id:api_token` (clients Aircall) ; OAuth réservé aux partenaires du Marketplace. Clé créée depuis la page Settings de la société ; le token n'est plus affichable ensuite | `#basic-auth-aircall-customers`, `#oauth-technology-partners` |
| Racine | `https://api.aircall.io/v1` ; test `GET /v1/ping` | `#rest-api` |
| Liste des appels | `GET /v1/calls`, paramètres `from`, `to` (timestamp UNIX, « creation date »), `order` (asc/desc sur `created_at`), `page`, `per_page`, `fetch_contact`… | `#list-all-calls` |
| Recherche | `GET /v1/calls/search` : `direction`, `user_id`, `phone_number`, `tags` (ET), `from`, `to` | `#search-calls` |
| Plafond | « you can retrieve up to 10,000 Calls » par requête paginée : découper par fenêtres `from`/`to` | `#list-all-calls` |
| Pagination | `meta` : count, total, current_page, per_page, next_page_link, previous_page_link ; `per_page` max **50** | `#pagination` |
| Débit | « **120 requests per minute** » par société ; en-têtes `X-AircallApi-Limit`, `-Remaining`, `-Reset` ; HTTP 429 au-delà | `#rate-limiting`, `#errors` |
| **Historique** | « **Only six months of history is available.** » ; au-delà, export ponctuel par le support | `#list-all-calls`, `#search-calls` |
| Champs d'un appel | `id` (Int64), `started_at`, `answered_at` (null si non décroché), `ended_at` (UNIX, UTC), `duration`, `direction` (inbound/outbound), `status`, `missed_call_reason`, `raw_digits` (numéro au format international ou « anonymous »), `user` (objet avec `email`), `number`, `tags`, `comments`, `recording`, `voicemail`, `archived` | `#call-overview` |
| **Durée** | `duration` = `ended_at - started_at` : « the ringing time is included in it, use the `ended_at - answered_at` calculation to get the talking time » | `#call-overview` |
| Utilisateurs | `GET /v1/users` (annoncé déprécié au profit de `GET /v2/users`) : `id`, `name`, `email`, `availability_status`… ; `GET /v1/users/{email}` accepté | `#list-all-users`, `#retrieve-a-user` |
| Webhooks | call.created, call.answered, call.hungup, call.ended, call.tagged… | `#call-events` |

**À confirmer avec une clé** : qui peut créer une clé (la doc ne dit pas « administrateur
seulement ») ; si `from`/`to` filtrent sur la création ou sur `started_at` ; la profondeur réelle
d'historique sur ce compte ; l'identifiant Aircall de chaque actif (champ « aircall_user_id ») ;
la présence des en-têtes de débit sur les réponses non limitées.

**Conséquence majeure** : l'API Aircall ne donne que 6 mois. Le N-1 des indicateurs d'appels (il faut
remonter à janvier 2025) ne peut pas venir d'Aircall en direct. Alternatives mesurées :

| Source d'historique Aircall | Profondeur mesurée |
|---|---|
| HubSpot, appels Aircall (`hs_object_source_detail_1` contenant « Aircall ») | 6 445 appels en décembre 2024, 9 491 en janvier 2025, 5 820 en novembre 2025 |
| Table Airtable « Appels commerciaux » | premier `started_at` le 01/05/2026 : insuffisant |

**Charge de collecte (ADR-003)** : sur Vercel Hobby, une fonction Node dure au plus **300 s** avec
Fluid compute, activé par défaut (`https://vercel.com/docs/functions/configuring-functions/duration`,
`https://vercel.com/docs/functions/limitations`). Une heure d'appels Aircall (90 au maximum mesuré dans HubSpot du 01/11 au 07/12
2026) tient en 2 pages de 50 ; la reprise de 7 jours (1 882 au maximum mesuré) en
38 requêtes, sous la limite de 120 par minute. La lecture complète de Transactions (7 853 lignes)
prend 33 s. La collecte tient donc dans 300 s ; à revérifier au lot 1 sur Vercel. Les cron Vercel
Hobby sont bien limités à une exécution par jour, une expression horaire fait échouer le déploiement
(`https://vercel.com/docs/cron-jobs/usage-and-pricing`) : confirme ADR-003.

---

## 3. Flunter dans HubSpot

Échantillon : **1 163 appels Flunter** du 02/11 au 07/12/2026 (filtre
`hs_object_source_detail_1 = "Flunter"`, script `explore-hubspot-calls-dump.mjs` puis
`explore-flunter.mjs`). Volume de novembre : 880, identique à `donnees.md`.

### Grammaire de `hs_call_body` (HTML, libellés dans l'ordre)

| Nb | Structure |
|---|---|
| 797 | texte d'en-tête, Campagne, Qualification, Effectué par, De … A …, Résumé de l'appel |
| 127 | texte, Campagne, **Résultat**, Effectué par, De … A …, Résumé de l'appel |
| 108 | texte, Campagne, Effectué par, De … A …, Résumé de l'appel |
| 59 | texte, Campagne, Résultat, Qualification, Effectué par, De … A …, Résumé de l'appel |
| 46 | texte, Campagne, Effectué par, De … A … (sans résumé) |
| 26 | texte, Campagne, Résultat, Effectué par, De … A … (sans résumé) |

- **Variante non documentée : la ligne « Résultat »** (212 appels), en français (« Pas de réponse »,
  « Pas intéressé », « Déjà équipé », « À recontacter plus tard », « Envoyer mail/info », « Rendez-vous
  pris », « Inscription », « Plus dans l'entreprise », « Intermédiaire / standard », « Messagerie
  vocale ») ou sous forme de **code brut** (`outcome.refusal.hang_up`, `outcome.unreachable.bad_number`).
- « Campagne » toujours présente (5 vides). « Effectué par » toujours présent. « De … A … » toujours
  présent, au format international.
- Le parseur doit tolérer : ligne Qualification absente, ligne Résultat présente ou non, résumé absent.

### Qualifications (liste complète observée)

| Valeur | Nb | Groupe | Durée (s) min / médiane / p90 / max |
|---|---|---|---|
| Voicemail | 325 | Messagerie | 1 / 12 / 22 / 233 |
| Messagerie vocale | 64 | Messagerie | 3 / 7 / 18 / 126 |
| Human | 252 | Humain | 1 / 38 / 160 / 729 |
| Humain | 65 | Humain | 2 / 34 / 193 / 1 055 |
| AI Filter | 51 | Filtre IA | 3 / 15 / 46 / 77 |
| Filtre IA | 9 | Filtre IA | 3 / 19 / 42 / 50 |
| Gate Keeper | 41 | Réceptionniste | 1 / 41 / 127 / 201 |
| Réceptionniste | 10 | Réceptionniste | 4 / 12 / 84 / 110 |
| IVR | 39 | Serveur vocal | 1 / 12 / 31 / 158 |
| *(ligne absente)* | 307 | — | 0 / 10 / 87 / 2 383 |

Parmi les 307 sans qualification, 153 ont une ligne Résultat ; **154 n'ont ni l'une ni l'autre**
(144 sortants, 10 entrants). Q1 doit dire comment les compter. La messagerie va jusqu'à **233 s**
(et non 41 s comme relevé le 03/12) : le seuil de 30 s du brief est confirmé inutilisable pour Flunter.

### Autres champs

- `hs_call_direction` : 1 117 OUTBOUND, 46 INBOUND (4,0 %). Concorde avec « sortant » / « entrant » du
  titre sur 1 162 appels sur 1 163 : **filtrer sur `hs_call_direction`**, pas sur le titre.
- `hubspot_owner_id` renseigné sur 1 163/1 163. « Effectué par » = nom du propriétaire : 1 070
  identiques, **93 identiques à la casse près**, 0 différent. Le propriétaire est fiable (ADR-005).
- « De » = `hs_call_from_number` et « A » = `hs_call_to_number` sur 1 163/1 163 (comparaison des hachés) :
  le numéro appelé se lit dans la propriété, **pas besoin de parser le corps pour le numéro**.
- `hs_call_status` = COMPLETED partout ; `hs_call_disposition` toujours renseigné (inutilisable, déjà
  noté) ; durée en millisecondes, toujours ronde à la seconde ; 4 durées nulles.
- Délai de création dans HubSpot : moins de 2 min pour 1 079, 2 à 10 min pour 76, 10 à 60 min pour 8.
- Les **dispositions** HubSpot sont 16 (et non 10) ; l'API rend les libellés standard en anglais
  (Busy, Connected, Left live message, Left voicemail, No answer, Wrong number) et les libellés
  maison en français (Conversion en cours, Converti, Converti sans appel, Refus, Intéressé(e),
  Concurrence, NRP, Rappel, Refus de répondre, Quota DPC dépassé). Identifiants dans l'export.
- 6 actifs ont du Flunter en novembre (C1 : 45, C3 : 7, C4 : 448, C5 : 19, C8 : 65, C9 : 296), et non 5.

### Q2 — la durée Flunter inclut-elle la sonnerie ? Protocole (réécrit au lot 3 pour l'API Flunter, non exécuté)

Depuis le lot 3, Flunter est lu par son API (`GET /v1/calls`), plus par HubSpot. La spécification
dit seulement « Call duration in seconds » pour `callDuration`. En attendant le test, le dashboard
utilise `callDuration` **telle quelle** et affiche « durée Flunter non confirmée (Q2) ».

À faire par **Déthié**, depuis un poste Flunter, vers un **numéro interne à Médéré** (une ligne de
bureau ou le portable professionnel d'un collègue prévenu), **jamais un PS** :

1. Préparer un chronomètre et noter l'heure de Paris à la seconde au lancement de chaque appel.
2. **Appel A** — sonnerie seule : laisser sonner 20 s sans décrocher, puis raccrocher côté appelant.
3. **Appel B** — sonnerie courte : faire décrocher après environ 10 s de sonnerie, parler **60 s**
   chronométrées à partir du décroché, raccrocher.
4. **Appel C** — sonnerie longue : faire décrocher après environ 25 s, parler **30 s**, raccrocher.
5. Pour chaque appel, noter : heure de lancement, durée de sonnerie, durée de conversation
   chronométrée, et la durée affichée par le téléphone qui reçoit (son journal compte la conversation).
6. Le lendemain, Claude Code lit en lecture seule les trois appels par l'API Flunter
   (`GET /v1/calls` du jour, filtré sur l'utilisateur de Déthié et sur l'heure notée) et relève, pour
   chacun : `createdAt`, `callDuration`, `callStatus` (enum de la spécification : 4 No Answer,
   6 Canceled, 7 Completed…) et `callOutcome`. Aucun numéro ni nom n'est recopié dans le rapport.

Lecture :

| Appel | `callDuration` si la sonnerie est **exclue** | si elle est **incluse** | `callStatus` attendu |
|---|---|---|---|
| A (20 s de sonnerie, pas de décroché) | ≈ 0 | ≈ 20 | 4 (No Answer) ou 6 (Canceled) |
| B (10 s + 60 s) | ≈ 60 | ≈ 70 | 7 (Completed) |
| C (25 s + 30 s) | ≈ 30 | ≈ 55 | 7 (Completed) |

L'écart entre `createdAt` et l'heure notée dit si l'horodatage est le **lancement** de l'appel (ce
que suppose la lecture de C3, « début tronqué à la minute ») ou sa fin. Si la sonnerie est incluse,
la correction est une **règle à faire trancher par Laura** : aucune n'est inventée d'ici là. L'appel
C dit aussi où tombe un appel d'environ 30 s face au seuil « décroché » (strictement supérieur, C4).

---

## 4. Doublons Aircall / Flunter (Q4)

Fenêtre : 30 jours, du 07/11/2026 00:00 UTC au 07/12/2026 00:00 UTC. Les deux côtés sont lus dans
HubSpot (Aircall : 6 261 appels ; Flunter : 971), rapprochés par **propriétaire HubSpot + numéro du
correspondant haché** (`explore-doublons.mjs`, `explore-doublons2.mjs`). L'API Aircall directe n'étant
pas accessible, les horodatages Aircall sont ceux de HubSpot.

| Écart maximal entre Flunter et l'Aircall le plus proche | Paires |
|---|---|
| ≤ 1 min | 282 |
| ≤ 2 min | 373 |
| ≤ 5 min | 388 |
| ≤ 1 h | 403 |
| ≤ 24 h | 419 |

- Sur les 388 paires à moins de 5 min : écart Flunter − Aircall médian **+46 s** (p10 +28 s, p90 +87 s),
  12 négatifs ; 235 entre 30 et 59 s, 70 entre 60 et 89 s, 35 entre 0 et 29 s.
  Directions (Flunter/Aircall) : 382 sortant/sortant, 3 entrant/sortant, 2 entrant/entrant, 1 sortant/entrant.
- **Concentration sur un seul commercial** : C4 a 381 paires sur ses 497 appels Flunter (77 %) ;
  C9 : 5 sur 278 (2 %), C8 : 2 sur 62 (3 %), C1, C3 et C5 : 0.
- Aucun Flunter n'a d'Aircall au même numéro **chez un autre propriétaire** dans les 5 min (0).
- Bruit de fond : 434 appels Aircall sont suivis d'un autre Aircall même propriétaire + même numéro à
  moins de 60 s (rappels immédiats réels), 16 pour Flunter.

**Conclusion chiffrée** : le doublon n'est pas un phénomène général ; il touche **un poste** (C4).
L'écart régulier de 30 à 90 s et la concentration sur un seul commercial suggèrent que, sur ce poste,
un même appel est journalisé par les deux outils (à confirmer par le protocole Q2 avec C4 et un
échange avec lui sur son usage). Une fenêtre de **2 minutes** capte 366 des 381 paires de C4 (96 %),
contre 276 (72 %) pour la « même minute » du brief. Une fenêtre large aurait un coût : avec 434
rappels réels Aircall à moins de 60 s, on fusionnerait aussi de vrais rappels. Recommandation à faire
trancher par Laura : dédoublonner Flunter contre Aircall, même propriétaire, même numéro, **écart de
0 à 120 s**, en gardant une seule ligne (et la durée de laquelle des deux : à trancher après Q2).

---

## 5. CA (Q6 et semaine de référence)

### Q6 — une transaction « Devis » et l'inscription qui en découle

- Aucun lien technique : 0 transaction « Devis » n'a de lien Inscriptions ; la table Devis n'est pas
  liée à Transactions.
- Rapprochement par client (haché) et formation sur 264 transactions « Devis » : **0** a une
  transaction « Inscription » du même client pour la même formation ; 5 ont le même client pour une
  **autre** formation. Trois de ces cas réels (dates et montants seulement) :
  1. devis du 13/05/2026 (551 €) ; inscriptions du même client le 16/02/2026 (950 € et 351,50 €),
     autres formations ;
  2. devis du 30/10/2026 (105,60 €) ; inscription du même client le même jour (422,40 €), autre
     formation ;
  3. devis du 10/04/2026 (750 €) ; inscription du même client la veille (528 €), autre formation.
- Les transactions « Devis » (par date CA) suivent les devis signés (par date de signature) :
  **même montant** en juillet (26 410,50 €), août (20 213,10 €), septembre (17 824,50 €) et décembre
  (12 892,20 €) ; même nombre en août (19) et décembre (17), une transaction de plus que de devis
  signés en juillet (24 contre 23) et septembre (29 contre 28) ; montants différents de janvier à juin
  et en octobre–novembre (ex. novembre : 25 transactions / 16 715,00 € contre 22 devis / 16 473,00 €).
- **Conclusion (à confirmer par Laura)** : sur les données, pas de double comptage observé ; un devis
  est une vente distincte d'une inscription DPC.
- Table Devis : 548 devis (297 Envoyé, 242 Signé, **9 sans statut**), 409 « Praticien de santé »,
  139 « Société ».

### CA de la semaine du lundi 23 au dimanche 29 novembre 2026

**Méthode** (`explore-ca-semaine.mjs`) : somme du champ « Montant final » de toutes les transactions
dont « Date de comptabilisation CA » est comprise entre le 23/11/2026 et le 29/11/2026 inclus, tous
types confondus (Inscription positive, Désinscription négative, Devis positive) ; somme en centimes
entiers ; attribution par égalité exacte de deal_closer avec le hubspot_name d'un actif. Lecture du
08/12/2026 ; dernière modification d'une ligne de la période : 07/12/2026 07:27 UTC (le chiffre peut
donc encore bouger).

| Clé | Transactions | Inscriptions | Désinscriptions | Devis | **CA net** |
|---|---|---|---|---|---|
| C1 | 18 | 16 / 6 729,40 € | 2 / −246,40 € | 0 | **6 483,00 €** |
| C2 | 9 | 6 / 2 921,60 € | 2 / −915,20 € | 1 / 400,00 € | **2 406,40 €** |
| C3 | 21 | 21 / 10 210,40 € | 0 | 0 | **10 210,40 €** |
| C4 | 12 | 12 / 7 148,40 € | 0 | 0 | **7 148,40 €** |
| C5 | 9 | 7 / 2 756,50 € | 0 | 2 / 765,50 € | **3 522,00 €** |
| C6 | 0 | 0 | 0 | 0 | **0,00 €** |
| C7 | 15 | 15 / 10 184,00 € | 0 | 0 | **10 184,00 €** |
| C8 | 25 | 22 / 10 174,30 € | 1 / 0,00 € | 2 / 1 168,50 € | **11 342,80 €** |
| C9 | 24 | 22 / 12 545,90 € | 2 / −456,00 € | 0 | **12 089,90 €** |
| C10 | 22 | 21 / 9 824,40 € | 1 / 0,00 € | 0 | **9 824,40 €** |
| Direct DPC (non attribué) | 3 | 3 / 1 605,50 € | 0 | 0 | **1 605,50 €** |
| **Total des 158 transactions** | 158 | | | | **74 816,80 €** |

Par jour : lun. 13 008,00 € ; mar. 13 250,90 € ; mer. 15 197,70 € ; jeu. 13 911,30 € ;
ven. 10 574,60 € ; sam. 3 002,00 € ; dim. 5 872,30 €.

Selon le périmètre proposé au §8 (C7 freelance ; C2 **ou** C6 seconde freelance, à confirmer) :

| Agrégat | Si C2 est freelance | Si C6 est freelance |
|---|---|---|
| Équipe des 8 | 60 620,90 € | 63 027,30 € |
| Bloc freelances | 12 590,40 € | 10 184,00 € |
| Non attribué | 1 605,50 € | 1 605,50 € |

**Incohérence à signaler** : le CA de l'équipe est d'environ 60 000 € sur cette semaine, et de
~293 000 € nets sur novembre, alors que le cadrage fixe un objectif d'équipe de **13 000 € par
semaine**. Soit l'objectif est mal recopié, soit il porte sur autre chose (un commercial, une marge,
un type de vente) : à faire préciser par Laura avant le lot 2.

---

## 6. Profondeur d'historique

| Table | Plage | Constat |
|---|---|---|
| Transactions | dates CA du 26/02/2025 au 08/12/2026 ; table **créée le 10/12/2025** (plus ancien `createdTime`) | 39 lignes seulement avant décembre 2025 ; décembre 2025 et janvier 2026 incomplets (voir ci-dessous). **N-1 impossible depuis Transactions avant décembre 2026** |
| Inscriptions | « Date de l'email » du 10/07/2019 au 08/12/2026 ; 27 919 lignes, de 128 à 1 059 par mois en 2024-2025 | seule source d'un CA brut antérieur |
| Désinscriptions | du 31/12/2022 au 08/12/2026 ; 2 667 lignes ; 4 sans date | |
| Appels Aircall (HubSpot) | au moins depuis décembre 2024 | voir §2 |
| Appels commerciaux (Airtable) | depuis le 01/05/2026 | insuffisant pour N-1 |

Comparaison mois par mois, Σ Inscriptions « Frais » (par « Date de l'email ») contre Σ transactions
« Inscription » (par date CA) : écart de 82 939,92 € en décembre 2025 et de 22 849,40 € en janvier
2026 (Transactions incomplet), puis de −480,62 € à +494,00 € de février à novembre 2026. Au centime :
0,00 € seulement en février ; ailleurs, des écarts de quelques centimes à quelques centaines d'euros.
Sur 6 249 inscriptions liées à une seule transaction, la date est identique 6 247 fois, mais le
montant diffère 128 fois. **Un N-1 reconstruit depuis Inscriptions ne serait donc pas juste au
centime** : décision à prendre avant le lot 4 (§10).

---

## 7. Jours fériés

Source juridique : Code du travail, article L3133-1, en vigueur depuis le 10/08/2016
(`https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006902611`) : 1er janvier, lundi de
Pâques, 1er mai, 8 mai, Ascension, lundi de Pentecôte, 14 juillet, Assomption, Toussaint, 11 novembre,
Noël. L'Alsace-Moselle ajoute le Vendredi saint et le 26 décembre
(`https://www.service-public.gouv.fr/particuliers/vosdroits/F2405`). Le lundi de Pentecôte est férié ;
la journée de solidarité peut le rendre travaillé selon l'entreprise (même page).

Source des dates : API officielle de la DINUM, `https://calendrier.api.gouv.fr/jours-feries/metropole/{année}.json`
(fiche `https://www.data.gouv.fr/dataservices/672cf9c286ab0cda58d92dc4`), lue le 08/12/2026 :

| Année | Lundi de Pâques | Ascension | Lundi de Pentecôte | Fêtes fixes |
|---|---|---|---|---|
| 2024 | 01/04 | 09/05 | 20/05 | 1/1, 1/5, 8/5, 14/7, 15/8, 1/11, 11/11, 25/12 |
| 2025 | 21/04 | 29/05 | 09/06 | idem |
| 2026 | 06/04 | 14/05 | 25/05 | idem |
| 2027 | 29/03 | 06/05 | 17/05 | idem |

**Règle pour les années suivantes** : 8 dates fixes, plus 3 dates mobiles calculées depuis Pâques
(lundi = Pâques + 1, Ascension = Pâques + 39, Pentecôte = Pâques + 50). Recommandation : une table
`jours_feries` dans la base, alimentée depuis l'API (zone métropole), avec un test qui recalcule les
dates mobiles par l'algorithme de Pâques et doit retomber sur l'API. Deux questions pour Laura :
le lundi de Pentecôte est-il chômé chez Médéré (journée de solidarité) ? Une commerciale en
Alsace-Moselle ou outre-mer ?

---

## 8. Champs à ajouter à la table Commerciaux (créés par Déthié)

| Champ | Type Airtable | Valeurs | Règle de lecture par le dashboard |
|---|---|---|---|
| Périmètre dashboard | Sélection unique | « Équipe », « Équipe — CA seulement », « Freelance », « Hors dashboard » | Obligatoire pour un actif. Vide ou valeur inconnue : la personne n'est affichée nulle part, son CA part en « non attribué » et la collecte le signale (fail-closed) |
| aircall_user_id | Texte sur une ligne | identifiant numérique de l'utilisateur Aircall (Int64, gardé en texte pour ne rien arrondir) | Vide : les appels Aircall de la personne ne sont pas rattachés et sont comptés à part. `ids:verify` contrôle, avec la clé Aircall, que l'email de l'utilisateur Aircall est celui de la ligne |

Valeur proposée pour chaque actif (à confirmer par Laura, Q10) :

| Actif | Proposition | Fondement mesuré |
|---|---|---|
| C1, C3, C4, C5, C8, C9 | Équipe | appels Aircall et Flunter en novembre, CA propre |
| C10 | Équipe — CA seulement | 3 appels Aircall en novembre, 173 transactions, 67 232,40 € net en novembre |
| C7 | Freelance | cité nommément dans la formule deal_closer des Inscriptions ; 0 appel ; pas de slack_user_id |
| C2 et C6 | l'un « Équipe », l'autre « Freelance » | **à confirmer** : aucun des deux n'a de Flunter ; la donnée ne permet pas de dire lequel est freelance |

aircall_user_id : **à relever** dès que la clé Aircall existe (`GET /v1/users`, rapprochement par
email). *Abandonné le 10/12/2026 (lot 3, Q16 close) : chaque appel Aircall porte l'email de son
utilisateur, rattaché directement à l'email de la table Commerciaux (ADR-005).* Les appels Aircall de novembre dans HubSpot montrent une activité pour 9 actifs sur 10
(C7 : aucun appel).

---

## 9. Conventions de `medere-quiz-commerciaux` à reprendre

Lu sur un clone en lecture (`--depth 1`, commit `ec8d5a3` du 05/12/2026), hors de ce dépôt.

| Sujet | Convention relevée | Fichier |
|---|---|---|
| Node | `engines.node` = « 22.x » et `engine-strict=true` | `package.json`, `.npmrc` |
| Scripts npm | `lint` = `eslint .` ; `typecheck` = `tsc --noEmit` ; scripts métier lancés par `node --env-file=.env.local scripts/….ts` | `package.json` |
| CI | un workflow « Vérification » sur push et PR : `npm ci`, lint, typecheck, build, tests ; Node lu depuis `engines` ; **aucun secret réel**, variables factices conformes pour que le build teste le contrat d'environnement ; `permissions: contents: read` ; annulation des poussées remplacées sauf sur main | `.github/workflows/verification.yml` |
| Contrôle de production séparé | un workflow quotidien sur main, seul à porter un secret, compare le déployé au dépôt | `.github/workflows/regles-publiees.yml` |
| Lint | `eslint-config-next` (core-web-vitals + typescript), config plate | `eslint.config.mjs` |
| TypeScript | `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, alias `@/*` | `tsconfig.json` |
| Vitest | `tests/**/*.test.ts(x)`, environnement node, alias `server-only` vers son module vide, `fileParallelism: false` | `vitest.config.ts` |
| Structure des tests | `tests/<domaine>/…test.ts`, aides dans `tests/aide/`, tests de configuration (`tests/configuration/environnement.test.ts`, `vercel.test.ts`) | `tests/` |
| Environnement | validation centralisée : `src/lib/env/serveur.ts`, `publiques.ts`, `validation.ts` | `src/lib/env/` |
| Fins de ligne | `* text=auto eol=lf`, `*.ps1` en CRLF | `.gitattributes` |
| Règles Claude | règles par chemin dans `.claude/rules/*.md` (airtable, sécurité, mesure-et-tests…) | `.claude/rules/` |
| Airtable | jeton aux scopes `data.records:read` et `schema.bases:read`, en-tête Bearer, lecture seule | `.claude/rules/airtable.md` |

**gitleaks n'apparaît nulle part dans ce dépôt** (ni workflow, ni hook, ni document) : il n'existe
que sur le poste de Déthié (cf. `CLAUDE.md`, rechargement du PATH). À reprendre au lot 1 comme
étape de CI, voir §10.

---

## 10. Constats bloquants et propositions

### Bloquants (à trancher avant le lot concerné)

1. **Objectif de 13 000 €/semaine incohérent avec les données** (§5) : l'équipe fait ~60 000 € net
   par semaine. Laura doit préciser ce que couvre l'objectif. Bloque le lot 2 (affichage vs objectif).
2. **N-1 du CA** (§6) : Transactions commence en décembre 2025. Options : (a) N-1 reconstruit depuis
   Inscriptions et Désinscriptions, écart connu de quelques euros par mois, affiché comme « estimé » ;
   (b) pas de N-1 avant décembre 2026, M-1 seulement. Recommandation : (a), avec la mention, décidée
   par Laura. Bloque le lot 4.
3. **N-1 des appels** (§2) : l'API Aircall ne donne que 6 mois. Options : (a) reprise unique de
   l'historique Aircall depuis HubSpot, ce qui demande une ADR complétant ADR-001 ; (b) export
   ponctuel demandé au support Aircall. Recommandation : (a), seule mesurée ici. Bloque les lots 3 et 4.
4. **Doublons concentrés sur C4** (§4) : comprendre l'usage de C4 avant de coder C3 (protocole Q2).
   Bloque le lot 3.
5. **Durée Aircall** : le champ `duration` de l'API inclut la sonnerie ; la durée au téléphone devra
   être `ended_at − answered_at`. Pas bloquant si c'est écrit dans la spec du lot 3.
6. **Casse de deal_closer** (A1) : 14 transactions en 2026 seraient « non attribuées » par la règle
   exacte d'ADR-005. Options : (a) comparaison insensible à la casse seulement (amendement d'ADR-005) ;
   (b) corriger les noms dans HubSpot ou Airtable. Recommandation : (a). Bloque la recette au centime
   par commercial du lot 2.
7. **Seconde freelance** (§8) : C2 ou C6, à confirmer par Laura (Q10).

### Propositions pour la roadmap (non codées)

- Lot 1 : ajouter gitleaks à la CI (aucune trace dans le dépôt de référence).
- Lot 1 : la commande `ids:verify` contrôle aussi l'existence des options de select utilisées
  (Type, Statut, Format) et des dispositions HubSpot.
- Lot 2 : collecte incrémentale de Transactions sur « Dernière modification », pas sur la date CA.
- Lot 2 : normaliser la valeur parasite « Classe virtuelle, Classe virtuelle » vers « Classe
  virtuelle » à l'affichage par format (lot 6).
- Lot 3 : lire le numéro appelé Flunter dans `hs_call_to_number`, pas dans le corps ; filtrer la
  direction sur `hs_call_direction`.
- Lot 3 : table de correspondance des qualifications FR/EN et des valeurs de « Résultat », y compris
  les codes `outcome.*`, avec un compteur des valeurs inconnues.
- Lot 5 : demander à Laura si les 9 devis sans statut doivent apparaître.
- Notion (Q7) : non lu dans ce lot (absent de la liste « Autorisé » du lot 0) ; à rouvrir au lot 4.
