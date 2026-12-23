/**
 * Génère `src/lib/airtable/ids.ts`, le module unique des IDs Airtable, depuis
 * `exports/ids-releves.json` (relevé du lot 0 par l'API de schéma, ignoré par git).
 *
 *   npm run ids:generer
 *
 * Seuls les champs listés ici sont repris : ceux que `docs/donnees.md` nomme
 * comme utiles. Ni ID d'enregistrement, ni nom de personne. Après génération,
 * `npm run ids:verify` revérifie chaque ID contre l'API de schéma.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type ChampReleve = { id: string; type: string; options?: Record<string, string> };
type Releve = {
  airtable: {
    base: { id: string; name: string };
    relevé_le: string;
    tables: Record<string, { id: string; fields: Record<string, ChampReleve> }>;
  };
};

/** clé de code → nom Airtable ; pour un select, clé de code → nom de chaque option. */
type Selection = Record<string, { nom: string; champs: Record<string, string | { nom: string; options: Record<string, string> }> }>;

const SELECTION: Selection = {
  transactions: {
    nom: 'Transactions',
    champs: {
      dateCa: 'Date de comptabilisation CA',
      montantFinal: 'Montant final',
      montantTemp: 'Montant temp.',
      type: { nom: 'Type', options: { inscription: 'Inscription', desinscription: 'Désinscription', devis: 'Devis' } },
      dealCloser: 'deal_closer',
      format: {
        nom: 'Format',
        options: {
          eLearning: 'E-Learning',
          classeVirtuelle: 'Classe virtuelle',
          presentiel: 'Présentiel',
          hybride: 'Hybride',
          classeVirtuelleEnDouble: 'Classe virtuelle, Classe virtuelle',
        },
      },
      specialite: 'Spécialité',
      createdAt: 'Created_at',
      heureTransaction: 'Heure de la transaction',
      derniereModification: 'Dernière modification',
      // Lot 6 : liens vers l'inscription ou la désinscription d'origine (client de la
      // transaction), vérifiés à l'exécution dans le schéma avec leurs inverses.
      inscriptions: 'Inscriptions',
      desinscriptions: 'Désinscriptions',
    },
  },
  inscriptions: {
    nom: 'Inscriptions',
    champs: {
      dealCloser: 'deal_closer',
      source: 'Source',
      directDpcAvecProprietaireHs: 'Direct DPC avec propriétaire HS ?',
      hubspotOwnerId: 'hubspot_owner_id',
      dateEmail: "Date de l'email",
      frais: 'Frais',
      // Lot 5 (règle C17) : lien vers le client et lien vers les désinscriptions,
      // vérifiés à l'exécution dans le schéma (inverses l'un de l'autre).
      rpps: 'RPPS',
      desinscriptions: 'Désinscriptions',
      // Lot 6 : inverse de « Transactions › Inscriptions ».
      transactions: 'Transactions',
    },
  },
  desinscriptions: {
    nom: 'Désinscriptions',
    champs: {
      dealCloser: 'deal_closer',
      dealCloserRetraite: 'deal_closer_retraité',
      frais: 'Frais',
      dateEmail: "Date de l'email",
      // Lot 5 : inverse du lien « Désinscriptions » des Inscriptions (C17).
      lienInscriptions: 'Lien Inscriptions',
      // Lot 6 : inverse de « Transactions › Désinscriptions ».
      transactions: 'Transactions',
    },
  },
  devis: {
    nom: 'Devis',
    champs: {
      statut: { nom: 'Statut', options: { envoye: 'Envoyé', signe: 'Signé' } },
      createdAt: 'Created_at',
      dateSignature: 'Date de signature du devis',
      montantFinal: 'Montant final du devis',
      commercial: 'Commercial',
      nomCommercial: 'Nom du commercial',
    },
  },
  clients: {
    nom: 'Clients',
    champs: {
      // « Date du dernier appel » est volontairement absent : c'est la date de la
      // dernière inscription (docs/donnees.md). Le dernier appel se calcule.
      dernierAppelAircall: 'Last Aircall call timestamp',
      typeClient2026: 'Type de client en 2026',
      totalInscriptions2025: '2025 - Total inscriptions',
      proprietaireContact: 'Propriétaire du contact',
      // Lot 9.3.1a (ADR-006 amendée) : recherche limitée à la dernière inscription du client.
      specialite: 'Spécialité',
      numeroTelephone: 'Numéro de téléphone',
      // Lot 5 (C17) : lien dont le rollup « 2025 - Total inscriptions » fait la somme.
      inscriptions: 'Inscriptions',
    },
  },
  commerciaux: {
    nom: 'Commerciaux',
    champs: {
      hubspotId: 'hubspot_id',
      email: 'email',
      hubspotName: 'hubspot_name',
      slackUserId: 'slack_user_id',
      statut: { nom: 'Statut', options: { actif: 'Actif', plusActif: 'Plus actif' } },
      // Créé par Déthié le 09/12/2026 (lot 2) : périmètre de chaque personne dans le dashboard.
      perimetre: {
        nom: 'Périmètre dashboard',
        options: {
          equipe: 'Équipe',
          equipeCaSeulement: 'Équipe - CA seulement',
          freelance: 'Freelance',
          horsDashboard: 'Hors dashboard',
        },
      },
    },
  },
  appelsCommerciaux: {
    // Référence de recette du lot 3, pas une source (ADR-001). Le select
    // « Commercial » est repris SANS ses options (ce sont des emails, qui n'ont pas
    // leur place dans le code) : la recette compare sa valeur, en mémoire, à l'email
    // de la table Commerciaux, et n'affiche jamais ni l'une ni l'autre.
    nom: 'Appels commerciaux',
    champs: {
      callUuid: 'call_uuid',
      startedAt: 'started_at',
      answeredAt: 'answered_at',
      endedAt: 'ended_at',
      tag: 'Tag',
      inCallDuration: 'in_call_duration',
      isAnswered: 'is_answered',
      commercial: 'Commercial',
    },
  },
};

function construire(releve: Releve) {
  const tables: Record<string, unknown> = {};
  for (const [cleTable, { nom, champs }] of Object.entries(SELECTION)) {
    const tableReleve = releve.airtable.tables[nom];
    if (!tableReleve) throw new Error(`ids:generer : table « ${nom} » absente du relevé`);
    const sortie: Record<string, unknown> = {};
    for (const [cleChamp, spec] of Object.entries(champs)) {
      const nomChamp = typeof spec === 'string' ? spec : spec.nom;
      const champ = tableReleve.fields[nomChamp];
      if (!champ) throw new Error(`ids:generer : champ « ${nom} › ${nomChamp} » absent du relevé`);
      const entree: Record<string, unknown> = { id: champ.id, nom: nomChamp, type: champ.type };
      if (typeof spec !== 'string') {
        const options: Record<string, { id: string; nom: string }> = {};
        for (const [cleOption, nomOption] of Object.entries(spec.options)) {
          const idOption = champ.options?.[nomOption];
          if (!idOption) throw new Error(`ids:generer : option « ${nom} › ${nomChamp} › ${nomOption} » absente du relevé`);
          options[cleOption] = { id: idOption, nom: nomOption };
        }
        const nonSelectionnees = Object.keys(champ.options ?? {}).filter((o) => !Object.values(spec.options).includes(o));
        if (nonSelectionnees.length > 0) {
          throw new Error(`ids:generer : ${nonSelectionnees.length} option(s) de « ${nom} › ${nomChamp} » non reprise(s)`);
        }
        entree.options = options;
      }
      sortie[cleChamp] = entree;
    }
    tables[cleTable] = { id: tableReleve.id, nom, champs: sortie };
  }
  return { base: { id: releve.airtable.base.id, nom: releve.airtable.base.name }, tables };
}

const racine = process.cwd();
const releve = JSON.parse(readFileSync(join(racine, 'exports', 'ids-releves.json'), 'utf8')) as Releve;
const config = construire(releve);

const contenu = `/**
 * Module UNIQUE des identifiants Airtable (CLAUDE.md, interdit 7 : aucun ID ailleurs).
 *
 * FICHIER GÉNÉRÉ par \`npm run ids:generer\` depuis \`exports/ids-releves.json\`
 * (relevé par l'API de schéma le ${releve.airtable.relevé_le}). Ne pas modifier à la main :
 * changer la sélection dans \`scripts/ids-generer.ts\`, régénérer, puis
 * revérifier contre l'API avec \`npm run ids:verify\`.
 */
import type { ConfigAirtable } from './types.ts';

export const AIRTABLE = ${JSON.stringify(config, null, 2)} as const satisfies ConfigAirtable;
`;

writeFileSync(join(racine, 'src', 'lib', 'airtable', 'ids.ts'), contenu, 'utf8');
console.log(`ids:generer : ${Object.keys(config.tables).length} tables écrites dans src/lib/airtable/ids.ts`);
