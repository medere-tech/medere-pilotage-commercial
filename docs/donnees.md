# Données — sources, champs et pièges

Relevé le 03/12/2026 directement dans Airtable et HubSpot. Ce document nomme les tables et les champs
**par leur nom**, sans aucun identifiant (règle de `CLAUDE.md`). Les IDs sont relevés au lot 0 par
l'API de schéma et vivent uniquement dans le module de configuration du code.

---

## 1. Référentiel commerciaux (la clé de tout)

Décision de Déthié (03/12/2026) : on ne lit que les lignes **au statut « Actif »** de la table
Commerciaux. Les lignes inactives sont ignorées.

Clé de jointure : l'**identifiant de propriétaire HubSpot**, champ « hubspot_id » de la ligne
Commerciaux (ADR-005). Les noms s'écrivent différemment selon l'outil (nom de famille en majuscules
ou non) : ne jamais joindre sur un nom, sauf pour `deal_closer` d'Airtable, rapproché du champ
« hubspot_name » de la même table (voir §2).

Champs utiles de la table **Commerciaux** : hubspot_id, email, hubspot_name, slack_user_id, Statut
(options « Actif » et « Plus actif »).

Actifs au 03/12/2026 (relevé, à revérifier au lot 0) : **10 personnes**.

| Périmètre proposé | Nombre | Appels |
|---|---|---|
| Équipe | 7 | Aircall pour tous ; Flunter pour une partie d'entre eux, avec un usage très inégal |
| Équipe — CA seulement | 1 | Travaille sur WhatsApp, presque aucun appel |
| Freelance | 2 | Aircall pour l'une, aucun pour l'autre |

L'email d'un commercial dans Airtable est aussi la valeur du select « Commercial » de la table
Appels commerciaux.

**Champs à ajouter à la ligne Commerciaux** (spécifiés au lot 0, créés par Déthié) :
- « Périmètre dashboard » (select : Équipe, Équipe - CA seulement (tiret simple, nom relevé par l’API de schéma le 09/12/2026), Freelance, Hors dashboard) ;
- ~~« aircall_user_id »~~ : **abandonné le 10/12/2026** (Q16 close) ; Aircall est rattaché par l'email
  de l'utilisateur de l'appel, comme Flunter (ADR-005).

Les numéros de téléphone de la table ne correspondent pas aux lignes réellement utilisées par Aircall
ou Flunter : ne jamais s'en servir pour identifier un commercial.

---

## 2. Airtable — base « Médéré »

### Transactions — source du CA (fait foi)
| Champ | Type / remarque |
|---|---|
| Date de comptabilisation CA | date (sans heure) |
| Montant final | formule : négatif si Type = Désinscription |
| Montant temp. | montant brut saisi |
| Type | select : Inscription / Désinscription / Devis |
| deal_closer | formule texte = **nom** du commercial (inscription → désinscription → devis) |
| Format | E-Learning, Classe virtuelle, Présentiel, Hybride, + une valeur parasite « Classe virtuelle, Classe virtuelle » |
| Spécialité | texte |
| Inscriptions | lien vers Inscriptions (inverse : « Transactions » des Inscriptions) ; lot 6 : client d'une vente |
| Désinscriptions | lien vers Désinscriptions (inverse : « Transactions » des Désinscriptions) ; lot 6 : client d'une désinscription |
| Created_at | texte « JJ/MM/AAAA hh:mm:ss » heure de Paris |
| Heure de la transaction | « 14h » |

Liens relevés le 15/12/2026 (lot 6) : 99 % des transactions Inscription ont une inscription liée (un
seul cas à deux), 98 % des Désinscription ont une désinscription liée ; les Devis n'ont **aucun lien
vers un client** (aucun champ de lien Transactions → Devis). Montant à 0 € : 2 % des inscriptions, 9 %
des désinscriptions, de rares devis. Une désinscription porte la date CA de la vente qu'elle annule :
tous les rapprochements sauf un (à −1 jour). Le lot 6 vérifie ces liens
et leurs inverses dans le schéma à chaque collecte ; un lien manquant met le KPI nouveaux / existants
« en attente ».

**Délai entre la date CA d'une désinscription et sa création** (heure de création native, mesure du
15/12/2026, en jours) :

| Population | Médiane | p75 | p90 | p95 | p99 | Max |
|---|---|---|---|---|---|---|
| Toutes les désinscriptions | 8 | 63 | 113 | 127 | 228 | 387 |
| Date CA depuis le 01/02/2026 (censurée à droite) | 2 | 25 | 62 | 89 | 147 | 212 |
| Cohorte mûre, ventes de février à juin 2026 | 5 | 43 | 84 | 116 | 172 | 212 |

Sur la cohorte mûre, part arrivée : 68,8 % en 30 jours, 76,5 % en 45, 82,4 % en 60, 91,9 % en 90,
95,2 % en 120. Aucun délai négatif. Réglage de maturité C22 : 120 jours (au-delà du p95 de la cohorte
mûre).

Valeurs de deal_closer rencontrées : les noms des actifs (forme
« hubspot_name » d'Airtable), « Direct DPC », vide, et le nom d'un ancien commercial inactif → bloc
« non attribué ».

### Inscriptions
| Champ | Remarque |
|---|---|
| deal_closer | emoji du bot DPC → sinon le freelance si session marquée pour lui → sinon propriétaire HubSpot → sinon « Direct DPC » (après le 01/09/2025) |
| Source | texte |
| Direct DPC avec propriétaire HS ? | 1/0 |
| hubspot_owner_id | texte |
| Date de l'email | date ; champ du filtre du rollup « 2025 - Total inscriptions » de Clients ; lot 8 : date de l'inscription pour les clients de N-1 et la réinscription en N (C17 amendée) |
| Frais | € ; champ agrégé par le rollup « 2025 - Total inscriptions » ; lot 8 : collecté, la somme par client sur N-1 remplace le rollup (C17 amendée) |
| RPPS | lien vers Clients (une inscription liée à zéro ou plusieurs clients n'est rattachée à aucun, C17) |
| Désinscriptions | lien vers Désinscriptions (inverse : « Lien Inscriptions ») ; non vide = inscription désinscrite (C17) |

Volumes du 11/12/2026 (lot 5) : quelques milliers de clients au rollup 2025 strictement positif et
d'inscriptions datées de 2026 ; lus à chaque collecte horaire (environ 95 pages, une cinquantaine de secondes).
Lot 6 : la collecte lit aussi les inscriptions liées à une transaction ou à une désinscription (formule
vérifiée sur la vraie API le 15/12/2026 : moins d'un tiers des inscriptions, exactement le compte attendu),
**tous** les clients et toutes les désinscriptions.

### Désinscriptions
deal_closer (lookup), deal_closer_retraité, Frais, Date de l'email, Lien Inscriptions (lien vers Inscriptions, inverse de « Désinscriptions »), Transactions (lien, inverse de « Désinscriptions » des Transactions).
Lot 6 : seule l'inscription annulée est stockée (lien unique, sinon aucune).

### Devis
| Champ | Remarque |
|---|---|
| Statut | seulement « Envoyé » et « Signé » |
| Created_at | formule texte, **jamais lue** : l'heure de création native d'Airtable (ISO, UTC) la remplace (lot 3) ; elle date la cohorte C16 et l'ancienneté |
| Date de signature du devis | date |
| Montant final du devis | € |
| Commercial | lien vers Commerciaux |
| Nom du commercial | lookup |

### Clients
| Champ | ⚠️ Ce que le champ contient vraiment |
|---|---|
| Date du dernier appel | **Rollup de la « Date de l'email » des Inscriptions = date de la dernière inscription, PAS d'un appel. Ne jamais l'utiliser** : le dernier appel se calcule depuis nos propres appels collectés |
| Last Aircall call timestamp | horodatage ; censé recopier la propriété HubSpot du même nom (« Date and time of last Aircall call »). **Vide pour tous les clients** (constat du 15/12/2026) alors que la propriété HubSpot est remplie pour des dizaines de milliers de contacts : le flux HubSpot → Airtable ne la recopie pas. La description HubSpot ne dit pas si elle compte les appels entrants : **à confirmer**. Lu tel quel par C23 |
| Type de client en 2026 | formule : « Nouveau » si « Date du premier achat » est postérieure au 31/12/2024, sinon « Existant » (formule relevée le 15/12/2026). « Date du premier achat » est un rollup de la « Date de l'email » des Inscriptions ; sa fonction d'agrégation n'est pas exposée par l'API (**à confirmer**). Un client 2025 est donc « Nouveau ». Le 15/12/2026 : environ un tiers « Nouveau », deux tiers « Existant » |
| 2025 - Total inscriptions | rollup : somme des « Frais » des inscriptions liées (lien « Inscriptions »), **filtrée** sur la « Date de l'email » du 01/01/2025 au 31/12/2025, heure de Paris (filtre relevé par l'API de schéma le 11/12/2026). Le lot 5 lit ce filtre à chaque collecte pour dater les inscriptions (C17). Lot 8 : la valeur du rollup n'est plus lue ; son schéma (lien, champ agrégé « Frais », filtre « date ≥ début ET date ≤ fin » sans autre condition) est toujours vérifié à chaque collecte, et la somme est recalculée pour l'année N-1 (recette du lot 8, 21/12/2026 : liste des clients de 2025 calculée par la base identique au rollup, 0 écart de liste ni de montant, total identique au centime ; fonction d'agrégation non exposée par l'API, somme constatée) |
| Propriétaire du contact | texte ; rapproché d'un commercial actif comme deal_closer (C17) |
| Inscriptions | lien vers Inscriptions (inverse : « RPPS » des Inscriptions) |
| Spécialité | recherche (lookup) sur les Inscriptions liées, limitée à la **dernière** inscription (relevé par l'API de schéma le 23/12/2026) ; lot 9.3.1a : collectée telle quelle pour la liste des clients à réinscrire (C46, ADR-006) ; plusieurs valeurs différentes : non renseignée |
| Numéro de téléphone | haché à la lecture pour le rapprochement avec les appels (ADR-006), jamais stocké en clair ; lot 6 : haché pour les seuls clients 2025 (C23) ; lot 8 : haché pour **tous** les clients (ADR-006 amendée, C26). Le 21/12/2026 : 14 % de numéros vides, de rares illisibles (non E.164), 86 % hachés ; environ 3 % des clients partagent leur numéro avec un autre. Le 15/12/2026, sur les clients 2025 : 6 % vides, aucun au format national, tous les autres normalisables en E.164 |
| RPPS | clé de la table |

### Appels commerciaux — Aircall uniquement
Arrive ~30 s après la fin de l'appel. Aucun appel Flunter dedans (vérifié sur
3 numéros).

**Usage dans ce projet** : ce n'est **pas** une source (ADR-001). Elle sert de **référence de recette**
pour vérifier que la collecte directe Aircall retrouve les mêmes appels et les mêmes durées.

| Champ | Remarque |
|---|---|
| call_uuid | identifiant de l'appel Aircall (commence par « CA ») |
| started_at / answered_at / ended_at | UTC. **answered_at est rempli même quand c'est une messagerie** |
| Tag | saisi par le commercial (NRP, PS - Refus…) |
| in_call_duration | heures, answered→ended ; force 30 s si égal |
| is_answered | 1 si durée > 0 **et tag sans « NRP »** |
| Commercial | select par email (19 valeurs) |
| lead_phone_number | format « +33 6 … » avec espaces |
| converti_30j | 1 si premier achat ≤ 30 j après l'appel |
| Commercial performance score | nombre simple, **aucune formule : rempli par un outil externe inconnu** |
| Call outcome classification | Successful / Unsuccessful / No Answer / Converted |

---

## 3. HubSpot — objet CALL

Filtre fiable par outil : **`hs_object_source_detail_1`** (rempli par l'intégration, pas par l'équipe).

| Outil | Valeur de hs_object_source_detail_1 | Période |
|---|---|---|
| Aircall | « Aircall for Calling & SMS » | jusqu'à avril 2026 |
| Aircall | « Aircall : AI-powered calling and SMS, built for HubSpot. » | avril–mai 2026 |
| Aircall | « Aircall : AI-powered calling and SMS » | depuis mai 2026 |
| Flunter | « Flunter » | depuis juin 2026 |
| Saisie manuelle | vide (`hs_object_source_label` = CRM_UI) | rare, sans durée |

Volumes : plusieurs milliers d'appels par mois, Aircall largement majoritaire en novembre 2026.

**Appel Flunter** — les données utiles sont dans le texte `hs_call_body`, à parser :
- `Campagne:`, `Qualification:`, `Effectué par:`, `De … A …`, `Résumé de l'appel:`
- Qualification en **deux langues mélangées** : Human/Humain, Voicemail/Messagerie vocale,
  Gate Keeper/Réceptionniste, AI Filter/Filtre IA, IVR (+ quelques vides)
- `hs_call_disposition` vaut « Connecté » pour presque tous les appels → inutilisable
- Le propriétaire HubSpot de l'appel est cohérent avec « Effectué par » sur l'échantillon
- ~3,5 % d'appels entrants ; `hs_call_direction` et `hs_call_to_number` sont fiables (lot 0) : inutile de parser le texte pour la direction ou le numéro
- Enregistrement : `hs_call_recording_url` (hébergé chez Flunter), jamais stocké (ADR-006)

Durées Flunter : sur 200 appels (03/12), messageries jusqu'à 41 s ; sur plus de 1 000 appels (lot 0, 08/12),
messageries **jusqu'à 233 s**. 26 % des appels n'ont pas de ligne « Qualification » et une ligne
« Résultat » non documentée apparaît (détail dans `docs/reconnaissance.md`).

**Appel Aircall** : `hs_call_duration` = temps de conversation (vérifié sur un appel : même durée
dans HubSpot et dans Airtable, answered→ended). L'identifiant d'appel dans le texte HubSpot est
numérique, différent du call_uuid d'Airtable.

Libellés de `hs_call_disposition` : Connecté, Aucune réponse, Occupé, A laissé un message vocal,
A laissé un message en direct, Mauvais numéro, Refus, Converti, Converti sans appel, Conversion en cours.
Leurs identifiants sont relevés au lot 0.

**Depuis le lot 3 (10/12/2026)**, HubSpot ne sert plus aux appels Flunter (lus par l'API Flunter,
§3 bis) ; il sert à la reprise **unique** de l'historique Aircall antérieur à la collecte directe
(D2 : les trois libellés Aircall ci-dessus, sortants, propriétaire rapproché par « hubspot_id ») et
à la recette Flunter. Constat de la recette : HubSpot ne reçoit de Flunter **que des appels aboutis**
(statut 7), et pas tous : du 01/11 au 10/12/2026, les appels Flunter de HubSpot sont tous
retrouvés dans l'API, mais une part importante des aboutis de l'API est absente de HubSpot (lot 3). `hs_timestamp` est **rendu en ISO 8601 UTC** (« 2026-11-03T08:00:00Z », sur tous
les appels relus) mais **filtré en millisecondes** ; le code n'accepte que l'ISO UTC strict.

---

## 3 bis. Appels lus à la source (lot 3)

### Flunter — API publique

Documentation `https://api.flunter.com/v1/api/doc` (spécification OpenAPI `doc.json`). Un seul
endpoint utilisé : `GET /v1/calls`, en-tête `x-api-key`.

| Point | Constat (10/12/2026) |
|---|---|
| Filtres | `search[dateRange][from]` / `[to]` (jours AAAA-MM-JJ, fuseau non documenté : le code demande un jour de plus de chaque côté et filtre ensuite sur `createdAt`), `search[isIncoming]=false` |
| Pagination | `limit` ≤ 1 000 selon la doc, mais le serveur plafonne à **500** par page ; `data.totalPages` |
| Limites | 10 requêtes/s, 2 500/h ; une réponse 429 est réessayée après une pause |
| Historique | accessible depuis le 11/06/2026 (début de l'usage) |
| `createdAt` | ISO 8601 avec fuseau (« +00:00 ») : heure de **début** de l'appel, stockée en UTC |
| `callStatus` | 0 Created, 1 Initiated, 2 Ringing, 3 Connected, 4 No Answer, 5 Busy, 6 Canceled, 7 Completed, 8 Failed (enum de la spécification) |
| `callDuration` | « Call duration in seconds » : la spécification ne dit pas si la sonnerie est incluse (**Q2**) ; utilisée telle quelle |
| `user` | `uuid`, `email`, nom : seul l'email sert au rattachement (ADR-005) ; le nom n'est pas gardé |

Gardés : `uuid`, numéro appelé (`to`) **haché**, `isIncoming`, `callStatus`, `callOutcome`,
`callDuration`, `createdAt`, utilisateur (`uuid`, email dans `flunter_utilisateurs`). Jamais
stockés : `transcript`, `transcriptResume`, `recordingUrl`, `voiceMailMessageUrl`, `contact`, nom
de campagne (ADR-006). Sur 31 jours d'appels sortants : `callDuration` médiane 0 s, 99 % ≤ 174 s,
max 2 383 s.

### Aircall — API publique

`GET /v1/calls` (authentification Basic `AIRCALL_API_ID` / `AIRCALL_API_TOKEN`, clé pas encore
fournie, Q12). Documentation officielle : « Only six months of history is available » (au-delà, un
export ponctuel par le support) ; `from` / `to` bornent la **date de création** (UNIX) ; `per_page`
50 au plus ; 10 000 appels au plus par pagination (le code découpe par jour et refuse un jour
au-delà) ; 120 requêtes par minute (en-têtes `X-AircallApi-Limit`, `-Remaining`, `-Reset`). La
`duration` d'Aircall **inclut la sonnerie** : le temps de conversation est `ended_at − answered_at`.
Aucun filtre de direction : les entrants sont écartés dans le code. Rapprochement par l'**email de
`user`** (« Full User object who took or made the Call », objet Call de la documentation ; l'exemple
de « List all Calls » contient `email` ; `user` peut être nul pour un entrant manqué), comparé à
l'email de la table Commerciaux comme pour Flunter (ADR-005, Q16 close) ; l'identifiant et l'email
de l'utilisateur sont gardés dans `aircall_utilisateurs`, jamais son nom. Code et tests écrits sur la
documentation, avec des réponses simulées.

### Fenêtre de relecture (mesure du 10/12/2026)

Les deux API filtrent sur l'heure de **début** de l'appel : un appel commencé avant la collecte
précédente et terminé après doit être relu. La collecte incrémentale relit donc **1 heure** avant le
début de la dernière collecte réussie.

| Mesure | Flunter | Aircall |
|---|---|---|
| Appel le plus long | 2 383 s (39,7 min), API Flunter, sortants sur 31 jours | 2 174 s (36,2 min), table « Appels commerciaux », depuis le 10/09/2026 |
| 99,9 % des appels | ≤ 729 s | ≤ 1 595 s |
| Délai d'apparition | ≤ 1,9 min après `createdAt` (7 instantanés de l'API toutes les 10 min, de 15:11 à 16:12, heure de Paris : très peu de nouveaux — mesure faible, la fenêtre repose sur la durée maximale) | ~30 s après la fin (§2) |
| Modification après coup | aucune sur les appels suivis pendant une heure | — |

Au-delà d'une heure, la reprise de la nuit (7 jours) rattrape tout.

### Contrôle de volume

Avant chaque écriture, le nombre d'appels rendus est comparé à ce que la base connaît déjà pour la
même fenêtre : moins de la moitié, avec au moins 20 appels connus, est **signalé** (avertissement de
l'exécution, affiché à l'écran). Rien n'est jamais supprimé : un appel disparu de la source reste en
base (fail-closed).

---

## 4. Ce qui reste à obtenir

- **Aircall en direct** : il faut une clé API Aircall, créée par un administrateur du compte.
- ~~**Flunter en direct**~~ : API publique trouvée, lue depuis le lot 3 (Q11 close).
- **Le flux Aircall → Airtable** : constructeur et maintenance inconnus. Sans effet ici : Aircall est
  lu à la source (ADR-001).
- **Objectifs mensuels Notion** : aucune page trouvée dans le Notion accessible (Q7).
