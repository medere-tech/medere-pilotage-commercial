import type { SchemaTable } from './schema.ts';
import type { ConfigAirtable } from './types.ts';

export type ResultatVerification = { erreurs: string[]; avertissements: string[] };

/**
 * Compare la configuration au schéma réel, ID par ID, et désigne chaque écart
 * par son nom, jamais par son ID.
 *  - ÉCHEC : un ID disparu (table, champ, option) ou un type de champ changé ;
 *    la lecture ne peut plus être juste.
 *  - AVERTISSEMENT : un renommage (même ID, nouveau nom) — la lecture, faite par
 *    ID, n'est pas touchée — ou une option nouvelle, que la collecte comptera à part.
 * Une table ou un champ que la configuration ne référence pas est ignoré.
 */
export function verifierIds(config: ConfigAirtable, schema: SchemaTable[]): ResultatVerification {
  const erreurs: string[] = [];
  const avertissements: string[] = [];
  for (const table of Object.values(config.tables)) {
    const tableReelle = schema.find((t) => t.id === table.id);
    if (!tableReelle) {
      erreurs.push(`table « ${table.nom} » absente du schéma`);
      continue;
    }
    if (tableReelle.name !== table.nom) avertissements.push(`table « ${table.nom} » renommée en « ${tableReelle.name} »`);

    for (const champ of Object.values(table.champs)) {
      const chemin = `${table.nom} › ${champ.nom}`;
      const champReel = tableReelle.fields.find((f) => f.id === champ.id);
      if (!champReel) {
        erreurs.push(`champ « ${chemin} » absent du schéma`);
        continue;
      }
      if (champReel.name !== champ.nom) avertissements.push(`champ « ${chemin} » renommé en « ${champReel.name} »`);
      if (champReel.type !== champ.type) {
        erreurs.push(`champ « ${chemin} » : type « ${champ.type} » attendu, « ${champReel.type} » trouvé`);
      }
      if (!champ.options) continue;

      const choix = champReel.options?.choices ?? [];
      const idsConfigures = new Set<string>();
      for (const option of Object.values(champ.options)) {
        idsConfigures.add(option.id);
        const choixReel = choix.find((c) => c.id === option.id);
        if (!choixReel) erreurs.push(`option « ${chemin} › ${option.nom} » absente du schéma`);
        else if (choixReel.name !== option.nom) {
          avertissements.push(`option « ${chemin} › ${option.nom} » renommée en « ${choixReel.name} »`);
        }
      }
      for (const c of choix) {
        if (!idsConfigures.has(c.id)) avertissements.push(`option nouvelle « ${chemin} › ${c.name} » non référencée`);
      }
    }
  }
  return { erreurs, avertissements };
}

/** Lignes à afficher et code de sortie de `ids:verify` : 1 dès qu'il y a une erreur, sinon 0. */
export function conclureVerification(resultat: ResultatVerification): { code: 0 | 1; lignes: string[] } {
  return {
    code: resultat.erreurs.length > 0 ? 1 : 0,
    lignes: [
      ...resultat.erreurs.map((e) => `ÉCHEC ${e}`),
      ...resultat.avertissements.map((a) => `AVERTISSEMENT ${a}`),
    ],
  };
}
