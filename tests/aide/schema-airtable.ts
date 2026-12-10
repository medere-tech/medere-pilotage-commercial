import { AIRTABLE } from '@/lib/airtable/ids';
import type { SchemaTable } from '@/lib/airtable/schema';
import type { ConfigAirtable } from '@/lib/airtable/types';

/**
 * Schéma tel que le rendrait l'API de schéma pour les tables du module d'IDs :
 * mêmes IDs, mêmes noms, mêmes options. `renommer` simule un renommage d'option
 * (l'ID reste), pour prouver que la conversion ne dépend jamais d'un nom écrit
 * dans le code.
 */
export function schemaDepuisConfig(renommer: Record<string, string> = {}): SchemaTable[] {
  const config: ConfigAirtable = AIRTABLE;
  return Object.values(config.tables).map((table) => ({
    id: table.id,
    name: table.nom,
    fields: Object.values(table.champs).map((champ) => ({
      id: champ.id,
      name: champ.nom,
      type: champ.type,
      ...(champ.options
        ? { options: { choices: Object.values(champ.options).map((o) => ({ id: o.id, name: renommer[o.id] ?? o.nom })) } }
        : {}),
    })),
  }));
}
