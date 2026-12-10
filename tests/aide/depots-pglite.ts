import type { PGlite } from '@electric-sql/pglite';

import type { DepotAirtable, TableBrute } from '../../src/lib/collecte/airtable/depot-airtable.ts';
import type { DepotCollectes, IssueCollecte, ModeCollecte } from '../../src/lib/collecte/depot.ts';
import type { Source } from '../../src/lib/collecte/sources.ts';

/*
 * Dépôts réels sur une base Postgres en mémoire (PGlite) migrée comme la
 * production : mêmes fonctions SQL (ouvrir_collecte, rapprocher_ids…), mêmes
 * contraintes. Servent aux tests de collecte et à la recette locale
 * (scripts/recette-ca.ts). Imports relatifs : utilisables par Node directement.
 */

export function creerDepotCollectesPglite(base: PGlite): DepotCollectes {
  return {
    async ouvrirExecution(source: Source, mode?: ModeCollecte) {
      const { rows } = await base.query<{ id: number }>('select ouvrir_collecte($1, $2) as id', [source, mode ?? null]);
      return rows[0]!.id;
    },
    async terminerExecution(id: number, issue: IssueCollecte) {
      await base.query('select terminer_collecte($1, $2, $3, $4, $5)', [
        id,
        issue.statut,
        issue.statut === 'succes' ? issue.lignes : null,
        issue.statut === 'echec' ? issue.message : null,
        issue.statut === 'succes' ? (issue.avertissement ?? null) : null,
      ]);
    },
    async dernieresReussites() {
      const { rows } = await base.query<{ source: string; finished_at: Date }>('select source, finished_at from derniere_collecte_reussie');
      return rows.map((r) => ({ source: r.source, termineeLe: r.finished_at }));
    },
  };
}

const COLONNES: Record<TableBrute, string[]> = {
  airtable_commerciaux: ['record_id', 'hubspot_id', 'hubspot_name', 'statut', 'perimetre'],
  airtable_transactions: ['record_id', 'date_ca', 'montant_final', 'type', 'deal_closer', 'modifie_le'],
  airtable_devis: ['record_id', 'statut', 'cree_le', 'date_signature', 'montant_final', 'commercial_record_id'],
};

export function creerDepotAirtablePglite(base: PGlite, maintenant: () => Date = () => new Date()): DepotAirtable {
  return {
    async repriseCompleteDue() {
      const { rows } = await base.query<{ d: boolean }>(`select reprise_complete_due('airtable', $1::timestamptz) as d`, [maintenant().toISOString()]);
      return rows[0]!.d;
    },
    async filigrane() {
      const { rows } = await base.query<{ f: Date | null }>('select filigrane_transactions() as f');
      return rows[0]?.f ? rows[0].f.toISOString() : null;
    },
    async enregistrer(table: TableBrute, lignes: readonly object[]) {
      const colonnes = COLONNES[table];
      for (const ligne of lignes) {
        const inconnues = Object.keys(ligne).filter((c) => !colonnes.includes(c));
        if (inconnues.length > 0) throw new Error(`dépôt PGlite, ${table} : colonnes inattendues ${inconnues.join(', ')}`);
      }
      const liste = colonnes.join(', ');
      const maj = colonnes.filter((c) => c !== 'record_id').map((c) => `${c} = excluded.${c}`).join(', ');
      for (let i = 0; i < lignes.length; i += 500) {
        await base.query(
          `insert into ${table} (${liste})
           select ${liste} from json_populate_recordset(null::public.${table}, $1::json)
           on conflict (record_id) do update set ${maj}, collected_at = now()`,
          [JSON.stringify(lignes.slice(i, i + 500))],
        );
      }
    },
    async rapprocher(table: TableBrute, ids: readonly string[]) {
      const { rows } = await base.query<{ n: number }>('select rapprocher_ids($1, $2::text[]) as n', [table, [...ids]]);
      return rows[0]!.n;
    },
  };
}
