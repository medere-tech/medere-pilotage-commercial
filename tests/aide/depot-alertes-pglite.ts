import type { PGlite } from '@electric-sql/pglite';

import type { AlerteAEnvoyer, DepotAlertes } from '../../src/lib/alertes/depot-alertes.ts';

/** Dépôt du moteur d'alertes sur une base PGlite migrée : mêmes fonctions SQL que la production. */
export function creerDepotAlertesPglite(base: PGlite): DepotAlertes {
  return {
    async ouvrir(maintenant, slackConfigure) {
      const { rows } = await base.query<{ id: number }>('select ouvrir_alertes($1::timestamptz, $2) as id', [maintenant.toISOString(), slackConfigure]);
      return Number(rows[0]!.id);
    },
    async evaluer(execution, maintenant) {
      const { rows } = await base.query<{ bloquee: boolean; nb_creees: number; motifs: string[] }>(
        'select bloquee, nb_creees, motifs from evaluer_alertes($1, $2::timestamptz)',
        [execution, maintenant.toISOString()],
      );
      return { bloquee: rows[0]!.bloquee, nbCreees: rows[0]!.nb_creees, motifs: rows[0]!.motifs };
    },
    async aEnvoyer(maintenant) {
      const { rows } = await base.query<AlerteAEnvoyer>(
        'select id, regle, cle, commercial_record_id, valeurs from alertes_a_envoyer($1::timestamptz)',
        [maintenant.toISOString()],
      );
      return rows.map((r) => ({ ...r, id: Number(r.id) }));
    },
    async marquer(id, statut, erreur, maintenant) {
      await base.query('select marquer_envoi($1, $2, $3, $4::timestamptz)', [id, statut, erreur, maintenant.toISOString()]);
    },
    async terminer(execution, statut, message, nbEnvoyees, maintenant) {
      await base.query('select terminer_alertes($1, $2, $3, $4, $5::timestamptz)', [execution, statut, message, nbEnvoyees, maintenant.toISOString()]);
    },
  };
}
