import { AIRTABLE } from '../../airtable/ids.ts';
import type { SchemaTable } from '../../airtable/schema.ts';

import { lienVerifie } from './regle-reinscription.ts';

/*
 * Lot 6 : rattachement d'une transaction à son client, par les liens Airtable SEULEMENT
 * (brief : « si un lien manque, tu le dis et ce KPI reste en attente ») :
 *   Transactions › Inscriptions       ↔ Inscriptions › Transactions
 *   Transactions › Désinscriptions    ↔ Désinscriptions › Transactions
 *   Désinscriptions › Lien Inscriptions ↔ Inscriptions › Désinscriptions
 * Le lien inscription → client (Inscriptions › RPPS ↔ Clients › Inscriptions) est vérifié
 * par la règle C17. Chaque lien est contrôlé dans le schéma lu à l'exécution, avec son
 * inverse ; le premier écart rend la règle « en attente » avec un motif nommé.
 */

export type RegleLiensClients = { etat: 'ok' } | { etat: 'en_attente'; motif: string };

const T = AIRTABLE.tables.transactions;
const I = AIRTABLE.tables.inscriptions;
const DS = AIRTABLE.tables.desinscriptions;

export function lireRegleLiensClients(schema: SchemaTable[]): RegleLiensClients {
  const liens = [
    { table: T, lien: T.champs.inscriptions, cible: I, inverse: I.champs.transactions.id },
    { table: T, lien: T.champs.desinscriptions, cible: DS, inverse: DS.champs.transactions.id },
    { table: DS, lien: DS.champs.lienInscriptions, cible: I, inverse: I.champs.desinscriptions.id },
  ];
  for (const l of liens) {
    const ecart = lienVerifie(schema, l.table, l.lien, l.cible, l.inverse);
    if (ecart) {
      const nom = `« ${l.table.nom} › ${l.lien.nom} »`;
      return { etat: 'en_attente', motif: ecart.startsWith('absent') ? `lien ${nom} absent du schéma` : `lien ${ecart}` };
    }
  }
  return { etat: 'ok' };
}
