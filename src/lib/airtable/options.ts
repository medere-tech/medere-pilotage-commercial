import type { SchemaTable } from './schema.ts';
import type { ConfigChamp, ConfigTable } from './types.ts';

/**
 * Airtable renvoie le NOM d'une option de select, et ce nom peut changer.
 * Ce traducteur rend l'ID de l'option correspondante, d'après le schéma lu à
 * l'exécution (jamais d'après un nom écrit dans le code) ; `null` pour une
 * cellule vide ou une option inconnue, que l'appelant compte à part.
 */
export function creerTraducteurOptions(
  schema: SchemaTable[],
  table: ConfigTable,
  champ: ConfigChamp,
): (valeur: unknown) => string | null {
  const champReel = schema.find((t) => t.id === table.id)?.fields.find((f) => f.id === champ.id);
  if (!champReel) throw new Error(`Airtable : champ « ${table.nom} › ${champ.nom} » absent du schéma`);
  const idParNom = new Map((champReel.options?.choices ?? []).map((c) => [c.name, c.id]));
  return (valeur) => (typeof valeur === 'string' ? (idParNom.get(valeur) ?? null) : null);
}
