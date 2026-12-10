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
| Équipe | 7 | Aircall pour tous ; Flunter pour 5 d'entre eux (de 7 à 523 appels Flunter en novembre) |
| Équipe — CA seulement | 1 | Travaille sur WhatsApp : 4 appels Aircall en novembre |
| Freelance | 2 | Aircall pour l'une, aucun pour l'autre |

L'email d'un commercial dans Airtable est aussi la valeur du select « Commercial » de la table
Appels commerciaux.

**Champs à ajouter à la ligne Commerciaux** (spécifiés au lot 0, créés par Déthié) :
- « Périmètre dashboard » (select : Équipe, Équipe - CA seulement (tiret simple, nom relevé par l’API de schéma le 09/12/2026), Freelance, Hors dashboard) ;
- « aircall_user_id » (identifiant de l'utilisateur dans Aircall, relevé au lot 0).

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
| Created_at | texte « JJ/MM/AAAA hh:mm:ss » heure de Paris |
| Heure de la transaction | « 14h » |

Sur 30 jours : 796 transactions. Valeurs de deal_closer rencontrées : les noms des actifs (forme
« hubspot_name » d'Airtable), « Direct DPC », vide, et le nom d'un ancien commercial inactif → bloc
« non attribué ».

### Inscriptions
| Champ | Remarque |
|---|---|
| deal_closer | emoji du bot DPC → sinon le freelance si session marquée pour lui → sinon propriétaire HubSpot → sinon « Direct DPC » (après le 01/09/2025) |
| Source | texte |
| Direct DPC avec propriétaire HS ? | 1/0 |
| hubspot_owner_id | texte |
| Date de l'email | date |
| Frais | € |

### Désinscriptions
deal_closer (lookup), deal_closer_retraité, Frais, Date de l'email.

### Devis
| Champ | Remarque |
|---|---|
| Statut | seulement « Envoyé » et « Signé » |
| Created_at | seule date d'envoi disponible |
| Date de signature du devis | date |
| Montant final du devis | € |
| Commercial | lien vers Commerciaux |
| Nom du commercial | lookup |

### Clients
| Champ | ⚠️ Ce que le champ contient vraiment |
|---|---|
| Date du dernier appel | **Rollup de la « Date de l'email » des Inscriptions = date de la dernière inscription, PAS d'un appel. Ne jamais l'utiliser** : le dernier appel se calcule depuis nos propres appels collectés |
| Last Aircall call timestamp | vrai dernier appel Aircall (importé de HubSpot), sans Flunter |
| Type de client en 2026 | « Nouveau » = premier achat après le 31/12/2024 (donc 2025 inclus) |
| 2025 - Total inscriptions | rollup |
| Propriétaire du contact | texte |
| Numéro de téléphone | haché à la lecture pour le rapprochement avec les appels (ADR-006), jamais stocké en clair |
| RPPS | clé de la table |

### Appels commerciaux — Aircall uniquement
33 850 enregistrements. Arrive ~30 s après la fin de l'appel. Aucun appel Flunter dedans (vérifié sur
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
| Saisie manuelle | vide (`hs_object_source_label` = CRM_UI) | 35 en nov., sans durée |

Volumes : nov. 2026 = 6 380 Aircall / 880 Flunter. Juillet 2026 = 5 718 / 3 640.

**Appel Flunter** — les données utiles sont dans le texte `hs_call_body`, à parser :
- `Campagne:`, `Qualification:`, `Effectué par:`, `De … A …`, `Résumé de l'appel:`
- Qualification en **deux langues mélangées** : Human/Humain, Voicemail/Messagerie vocale,
  Gate Keeper/Réceptionniste, AI Filter/Filtre IA, IVR (+ quelques vides)
- `hs_call_disposition` vaut « Connecté » pour 199 appels sur 200 → inutilisable
- Le propriétaire HubSpot de l'appel est cohérent avec « Effectué par » sur l'échantillon
- ~3,5 % d'appels entrants ; `hs_call_direction` et `hs_call_to_number` sont fiables (lot 0) : inutile de parser le texte pour la direction ou le numéro
- Enregistrement : `hs_call_recording_url` (hébergé chez Flunter), jamais stocké (ADR-006)

Durées Flunter : sur 200 appels (03/12), messageries jusqu'à 41 s ; sur 1 163 appels (lot 0, 08/12),
messageries **jusqu'à 233 s**. 26 % des appels n'ont pas de ligne « Qualification » et une ligne
« Résultat » non documentée apparaît (détail dans `docs/reconnaissance.md`).

**Appel Aircall** : `hs_call_duration` = temps de conversation (vérifié sur un appel : même durée
dans HubSpot et dans Airtable, answered→ended). L'identifiant d'appel dans le texte HubSpot est
numérique, différent du call_uuid d'Airtable.

Libellés de `hs_call_disposition` : Connecté, Aucune réponse, Occupé, A laissé un message vocal,
A laissé un message en direct, Mauvais numéro, Refus, Converti, Converti sans appel, Conversion en cours.
Leurs identifiants sont relevés au lot 0.

---

## 4. Ce qui reste à obtenir

- **Aircall en direct** : il faut une clé API Aircall, créée par un administrateur du compte.
- **Flunter en direct** : aucune doc d'API publique trouvée (Q11).
- **Le flux Aircall → Airtable** : constructeur et maintenance inconnus. Sans effet ici : Aircall est
  lu à la source (ADR-001).
- **Objectifs mensuels Notion** : aucune page trouvée dans le Notion accessible (Q7).
