import { AIRTABLE } from '@/lib/airtable/ids';
import type { SchemaTable } from '@/lib/airtable/schema';
import type { ConfigAirtable } from '@/lib/airtable/types';

const CL = AIRTABLE.tables.clients.champs;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;
const T = AIRTABLE.tables.transactions;

/**
 * Options des champs de lien et du rollup « 2025 - Total inscriptions », dans la forme
 * relevée sur la vraie API de schéma le 11/12/2026 (`options.linkedTableId`,
 * `inverseLinkFieldId`, `recordLinkFieldId`, `fieldIdInLinkedTable`, `filters`).
 * Les IDs viennent du module d'IDs ; le filtre porte sur la date de l'inscription.
 */
export function optionsReelles(): Record<string, Record<string, unknown>> {
  return {
    [CL.totalInscriptions2025.id]: {
      isValid: true,
      recordLinkFieldId: CL.inscriptions.id,
      fieldIdInLinkedTable: I.champs.frais.id,
      referencedFieldIds: [],
      filters: {
        operator: 'and',
        operands: [
          { operator: '>=', operands: [I.champs.dateEmail.id, { mode: 'exactDate', exactDate: '2025-01-01T00:00:00.000Z', timeZone: 'Europe/Paris' }] },
          { operator: '<=', operands: [I.champs.dateEmail.id, { mode: 'exactDate', exactDate: '2025-12-31T00:00:00.000Z', timeZone: 'Europe/Paris' }] },
        ],
      },
      result: { type: 'currency', options: { precision: 1, symbol: '€' } },
    },
    [CL.inscriptions.id]: { linkedTableId: I.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: I.champs.rpps.id },
    [I.champs.rpps.id]: { linkedTableId: AIRTABLE.tables.clients.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: CL.inscriptions.id },
    [I.champs.desinscriptions.id]: { linkedTableId: DS.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: DS.champs.lienInscriptions.id },
    [DS.champs.lienInscriptions.id]: { linkedTableId: I.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: I.champs.desinscriptions.id },
    // Lot 6 : liens transaction → inscription / désinscription, avec leurs inverses (relevés le 15/12/2026).
    [T.champs.inscriptions.id]: { linkedTableId: I.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: I.champs.transactions.id },
    [I.champs.transactions.id]: { linkedTableId: T.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: T.champs.inscriptions.id },
    [T.champs.desinscriptions.id]: { linkedTableId: DS.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: DS.champs.transactions.id },
    [DS.champs.transactions.id]: { linkedTableId: T.id, isReversed: false, prefersSingleRecordLink: false, inverseLinkFieldId: T.champs.desinscriptions.id },
  };
}

/**
 * Schéma tel que le rendrait l'API de schéma pour les tables du module d'IDs :
 * mêmes IDs, mêmes noms, mêmes options. `renommer` simule un renommage d'option
 * (l'ID reste), pour prouver que la conversion ne dépend jamais d'un nom écrit
 * dans le code. Les liens et le rollup portent leurs options réelles (lot 5).
 */
export function schemaDepuisConfig(renommer: Record<string, string> = {}): SchemaTable[] {
  const config: ConfigAirtable = AIRTABLE;
  const reelles = optionsReelles();
  return Object.values(config.tables).map((table) => ({
    id: table.id,
    name: table.nom,
    fields: Object.values(table.champs).map((champ) => ({
      id: champ.id,
      name: champ.nom,
      type: champ.type,
      ...(champ.options
        ? { options: { choices: Object.values(champ.options).map((o) => ({ id: o.id, name: renommer[o.id] ?? o.nom })) } }
        : reelles[champ.id]
          ? { options: reelles[champ.id] }
          : {}),
    })),
  }));
}

/** Copie du schéma où `modifier` change les options d'un champ (par ID). */
export function schemaModifie(champId: string, modifier: (options: Record<string, unknown>) => Record<string, unknown> | undefined): SchemaTable[] {
  return schemaDepuisConfig().map((t) => ({
    ...t,
    fields: t.fields.map((f) => (f.id === champId ? { ...f, options: modifier(structuredClone((f.options ?? {}) as Record<string, unknown>)) } : f)),
  })) as SchemaTable[];
}
