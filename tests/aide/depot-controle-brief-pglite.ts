import type { PGlite } from '@electric-sql/pglite';

import { lireControle, type DepotControleBrief } from '../../src/lib/alertes/controle-brief.ts';

/**
 * Dépôt du contrôle du brief sur une base PGlite migrée, sous le rôle du serveur : mêmes
 * fonctions SQL et mêmes droits qu'en production. L'horloge est celle du test.
 */
export function creerDepotControleBriefPglite(base: PGlite, maintenant: string): DepotControleBrief {
  const enServeur = async (sql: string, valeurs: unknown[]): Promise<Record<string, unknown>[]> => {
    await base.exec('set role service_role');
    try {
      return (await base.query<Record<string, unknown>>(sql, valeurs)).rows;
    } finally {
      await base.exec('reset role');
    }
  };
  return {
    async controler(configure) {
      return lireControle(await enServeur('select * from public.controler_brief($1, $2::timestamptz)', [configure, maintenant]));
    },
    async marquer(id, statut, erreur) {
      await enServeur('select public.marquer_controle_brief($1, $2, $3, $4::timestamptz)', [id, statut, erreur, maintenant]);
    },
  };
}
