/**
 * Module UNIQUE des identifiants Airtable (CLAUDE.md, interdit 7 : aucun ID ailleurs).
 *
 * FICHIER GÉNÉRÉ par `npm run ids:generer` depuis `exports/ids-releves.json`
 * (relevé par l'API de schéma le 2026-12-09T15:53:07.901Z). Ne pas modifier à la main :
 * changer la sélection dans `scripts/ids-generer.ts`, régénérer, puis
 * revérifier contre l'API avec `npm run ids:verify`.
 */
import type { ConfigAirtable } from './types.ts';

export const AIRTABLE = {
  "base": {
    "id": "app3GnMOzJn7VHMji",
    "nom": "Médéré"
  },
  "tables": {
    "transactions": {
      "id": "tblMAxgNNsruv7qM4",
      "nom": "Transactions",
      "champs": {
        "dateCa": {
          "id": "fldFfvQKWMFo0kQuA",
          "nom": "Date de comptabilisation CA",
          "type": "date"
        },
        "montantFinal": {
          "id": "fldGO8aebuTz98AvP",
          "nom": "Montant final",
          "type": "formula"
        },
        "montantTemp": {
          "id": "fldUjbhtjkDIhW6m2",
          "nom": "Montant temp.",
          "type": "currency"
        },
        "type": {
          "id": "fldVUAOSREG1pm4XJ",
          "nom": "Type",
          "type": "singleSelect",
          "options": {
            "inscription": {
              "id": "selGeU3wVIEvcuQJS",
              "nom": "Inscription"
            },
            "desinscription": {
              "id": "selo9XiX04sSxGq8U",
              "nom": "Désinscription"
            },
            "devis": {
              "id": "selvHbO2c4yvH3KGs",
              "nom": "Devis"
            }
          }
        },
        "dealCloser": {
          "id": "fldkWLwJg3A1i9e40",
          "nom": "deal_closer",
          "type": "formula"
        },
        "format": {
          "id": "fldWYf4rKfvnXTG6d",
          "nom": "Format",
          "type": "singleSelect",
          "options": {
            "eLearning": {
              "id": "selL7UfRnoAeMbBtS",
              "nom": "E-Learning"
            },
            "classeVirtuelle": {
              "id": "selMc4REiXB8L2w9T",
              "nom": "Classe virtuelle"
            },
            "presentiel": {
              "id": "seluBzIn2qV9fBDCe",
              "nom": "Présentiel"
            },
            "hybride": {
              "id": "sel0aGKAK8mqJQYzE",
              "nom": "Hybride"
            },
            "classeVirtuelleEnDouble": {
              "id": "selgjhqWYbR93woYY",
              "nom": "Classe virtuelle, Classe virtuelle"
            }
          }
        },
        "specialite": {
          "id": "fldTMJjbDxBQJcqiu",
          "nom": "Spécialité",
          "type": "singleLineText"
        },
        "createdAt": {
          "id": "fldOvnOb1pDmC4DKQ",
          "nom": "Created_at",
          "type": "formula"
        },
        "heureTransaction": {
          "id": "fld7VI3zeXBMNyTfM",
          "nom": "Heure de la transaction",
          "type": "formula"
        },
        "derniereModification": {
          "id": "fldmDk2MH8YWP8o5c",
          "nom": "Dernière modification",
          "type": "lastModifiedTime"
        },
        "inscriptions": {
          "id": "fldmJAPSVrB1HbFX6",
          "nom": "Inscriptions",
          "type": "multipleRecordLinks"
        },
        "desinscriptions": {
          "id": "fldB3Sshyr4tvaLmd",
          "nom": "Désinscriptions",
          "type": "multipleRecordLinks"
        }
      }
    },
    "inscriptions": {
      "id": "tblTOJHEwCQhibcMM",
      "nom": "Inscriptions",
      "champs": {
        "dealCloser": {
          "id": "fldFeUeVhYCFzdwt1",
          "nom": "deal_closer",
          "type": "formula"
        },
        "source": {
          "id": "fldtpO3McH1Bxf4b7",
          "nom": "Source",
          "type": "singleLineText"
        },
        "directDpcAvecProprietaireHs": {
          "id": "flder39qkcCEDIO1o",
          "nom": "Direct DPC avec propriétaire HS ?",
          "type": "formula"
        },
        "hubspotOwnerId": {
          "id": "fldKJ6Q27ezMnvi3B",
          "nom": "hubspot_owner_id",
          "type": "singleLineText"
        },
        "dateEmail": {
          "id": "fldwu9AvANiQGNPH2",
          "nom": "Date de l'email",
          "type": "date"
        },
        "frais": {
          "id": "fld3sP2gGSfV2Wx6o",
          "nom": "Frais",
          "type": "currency"
        },
        "rpps": {
          "id": "fldNbzUCQruf1B33y",
          "nom": "RPPS",
          "type": "multipleRecordLinks"
        },
        "desinscriptions": {
          "id": "fld6cCF7tZfbcr7Um",
          "nom": "Désinscriptions",
          "type": "multipleRecordLinks"
        },
        "transactions": {
          "id": "flddoeUiG76L3cG69",
          "nom": "Transactions",
          "type": "multipleRecordLinks"
        }
      }
    },
    "desinscriptions": {
      "id": "tblVGI9YQnUvYKqLC",
      "nom": "Désinscriptions",
      "champs": {
        "dealCloser": {
          "id": "fldo9wCGjbWvMECIH",
          "nom": "deal_closer",
          "type": "multipleLookupValues"
        },
        "dealCloserRetraite": {
          "id": "fldH8xtQYF64uE4NO",
          "nom": "deal_closer_retraité",
          "type": "formula"
        },
        "frais": {
          "id": "fld5uNsBSqokDPUXz",
          "nom": "Frais",
          "type": "formula"
        },
        "dateEmail": {
          "id": "fldym82PUym4mm3GS",
          "nom": "Date de l'email",
          "type": "date"
        },
        "lienInscriptions": {
          "id": "fld6fzLoUTlfZ0frF",
          "nom": "Lien Inscriptions",
          "type": "multipleRecordLinks"
        },
        "transactions": {
          "id": "fldC9OoASM2hD2nrY",
          "nom": "Transactions",
          "type": "multipleRecordLinks"
        }
      }
    },
    "devis": {
      "id": "tblWKIjNPnxwcehuh",
      "nom": "Devis",
      "champs": {
        "statut": {
          "id": "fldrGcyHhfW8iSiTF",
          "nom": "Statut",
          "type": "singleSelect",
          "options": {
            "envoye": {
              "id": "selEIoMYXEyH0Tpbl",
              "nom": "Envoyé"
            },
            "signe": {
              "id": "selRepKUU7Fq5nFhc",
              "nom": "Signé"
            }
          }
        },
        "createdAt": {
          "id": "fldyCrxcO9009eLcJ",
          "nom": "Created_at",
          "type": "createdTime"
        },
        "dateSignature": {
          "id": "fldaKaguDgav8rnus",
          "nom": "Date de signature du devis",
          "type": "date"
        },
        "montantFinal": {
          "id": "fldRYrCQg5VHCP4Mi",
          "nom": "Montant final du devis",
          "type": "currency"
        },
        "commercial": {
          "id": "fldISt6EDA1lJPLlB",
          "nom": "Commercial",
          "type": "multipleRecordLinks"
        },
        "nomCommercial": {
          "id": "fld00BEhlYsdhV5AT",
          "nom": "Nom du commercial",
          "type": "multipleLookupValues"
        }
      }
    },
    "clients": {
      "id": "tbln6mEwZqHPXVylG",
      "nom": "Clients",
      "champs": {
        "dernierAppelAircall": {
          "id": "fldeiGNzoDJf9CVV1",
          "nom": "Last Aircall call timestamp",
          "type": "dateTime"
        },
        "typeClient2026": {
          "id": "fldpTFPshSjqSL5eI",
          "nom": "Type de client en 2026",
          "type": "formula"
        },
        "totalInscriptions2025": {
          "id": "fldk1MDkYTGm84j2G",
          "nom": "2025 - Total inscriptions",
          "type": "rollup"
        },
        "proprietaireContact": {
          "id": "fldx2YnwTQXilIonn",
          "nom": "Propriétaire du contact",
          "type": "singleLineText"
        },
        "specialite": {
          "id": "fldY7uFzlzmn8H7AI",
          "nom": "Spécialité",
          "type": "multipleLookupValues"
        },
        "numeroTelephone": {
          "id": "fld3Isexvt098wPsm",
          "nom": "Numéro de téléphone",
          "type": "phoneNumber"
        },
        "inscriptions": {
          "id": "flddP0P3CX4bEpI6y",
          "nom": "Inscriptions",
          "type": "multipleRecordLinks"
        }
      }
    },
    "commerciaux": {
      "id": "tblaDpXcgiNZfcJiO",
      "nom": "Commerciaux",
      "champs": {
        "hubspotId": {
          "id": "fldd5MNWIf2uAhT3r",
          "nom": "hubspot_id",
          "type": "singleLineText"
        },
        "email": {
          "id": "fldLeVuw8xOKAXXAa",
          "nom": "email",
          "type": "singleLineText"
        },
        "hubspotName": {
          "id": "fldqL6GltlCdw16ur",
          "nom": "hubspot_name",
          "type": "singleLineText"
        },
        "slackUserId": {
          "id": "fldSXmJ0ZQytalyGt",
          "nom": "slack_user_id",
          "type": "singleLineText"
        },
        "statut": {
          "id": "fldxi89ZfmHRj2CF4",
          "nom": "Statut",
          "type": "singleSelect",
          "options": {
            "actif": {
              "id": "selL6zT24wBf7KSiK",
              "nom": "Actif"
            },
            "plusActif": {
              "id": "selwFExFm8zdeqrpD",
              "nom": "Plus actif"
            }
          }
        },
        "perimetre": {
          "id": "fldgD4VP7tFOJ27HZ",
          "nom": "Périmètre dashboard",
          "type": "singleSelect",
          "options": {
            "equipe": {
              "id": "sel1LBKiiK4kiQ4fy",
              "nom": "Équipe"
            },
            "equipeCaSeulement": {
              "id": "selpQ47dlSqi8O2TH",
              "nom": "Équipe - CA seulement"
            },
            "freelance": {
              "id": "sel5c12Nxpcol74QI",
              "nom": "Freelance"
            },
            "horsDashboard": {
              "id": "sel1LAeKVNyb2ZCFi",
              "nom": "Hors dashboard"
            }
          }
        }
      }
    },
    "appelsCommerciaux": {
      "id": "tblPAqg7ORvHg1gzn",
      "nom": "Appels commerciaux",
      "champs": {
        "callUuid": {
          "id": "fldMPcbf9CSGDbcza",
          "nom": "call_uuid",
          "type": "singleLineText"
        },
        "startedAt": {
          "id": "fldPlWRqRX4Z7BF9q",
          "nom": "started_at",
          "type": "dateTime"
        },
        "answeredAt": {
          "id": "fldvzl1BZSKnm6yRK",
          "nom": "answered_at",
          "type": "dateTime"
        },
        "endedAt": {
          "id": "fld1TSEuYlktlKUhI",
          "nom": "ended_at",
          "type": "dateTime"
        },
        "tag": {
          "id": "fld10scDZcwff9r4L",
          "nom": "Tag",
          "type": "singleLineText"
        },
        "inCallDuration": {
          "id": "fldhRC0GBEB2WTpDs",
          "nom": "in_call_duration",
          "type": "formula"
        },
        "isAnswered": {
          "id": "fldq29EGgCStwdX8M",
          "nom": "is_answered",
          "type": "formula"
        },
        "commercial": {
          "id": "fldr6jA8PocXS8AFE",
          "nom": "Commercial",
          "type": "singleSelect"
        }
      }
    }
  }
} as const satisfies ConfigAirtable;
