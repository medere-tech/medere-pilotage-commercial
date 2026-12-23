import type { PGlite } from '@electric-sql/pglite';

import type { DepotAirtable, TableBrute } from '../../src/lib/collecte/airtable/depot-airtable.ts';
import type { RegleLiensClients } from '../../src/lib/collecte/airtable/regle-liens-clients.ts';
import type { RegleReinscription } from '../../src/lib/collecte/airtable/regle-reinscription.ts';
import type { LigneAircall, UtilisateurAircall } from '../../src/lib/collecte/appels/aircall.ts';
import type { DepotAppels, SourceAppels } from '../../src/lib/collecte/appels/depot-appels.ts';
import type { LigneFlunter, UtilisateurFlunter } from '../../src/lib/collecte/appels/flunter.ts';
import type { DepotCollectes, IssueCollecte, ModeCollecte, TypeExecution } from '../../src/lib/collecte/depot.ts';
import { lireOuverture } from '../../src/lib/collecte/depot-collectes-client.ts';
import type { SourceJournal } from '../../src/lib/collecte/sources.ts';

/*
 * Dépôts réels sur une base Postgres en mémoire (PGlite) migrée comme la
 * production : mêmes fonctions SQL (ouvrir_collecte, rapprocher_ids…), mêmes
 * contraintes. Servent aux tests de collecte et à la recette locale
 * (scripts/recette-ca.ts). Imports relatifs : utilisables par Node directement.
 *
 * Horloge OBLIGATOIRE (lot 3) : chaque exécution est horodatée par `maintenant`,
 * jamais par l'heure réelle de la machine ; un test ne dépend donc plus du jour
 * où il tourne. Les scripts de recette passent `() => new Date()`.
 */

export function creerDepotCollectesPglite(base: PGlite, maintenant: () => Date): DepotCollectes {
  return {
    async ouvrirExecution(source: SourceJournal, mode?: ModeCollecte) {
      const { rows } = await base.query<{ id: number }>('select ouvrir_collecte($1, $2, $3::timestamptz) as id', [
        source,
        mode ?? null,
        maintenant().toISOString(),
      ]);
      return rows[0]!.id;
    },
    async ouvrirOuReporter(source: SourceJournal, mode: ModeCollecte, type: TypeExecution) {
      const { rows } = await base.query('select execution_id, reportee, motif from ouvrir_ou_reporter_collecte($1, $2, $3, $4::timestamptz)', [
        source,
        mode,
        type,
        maintenant().toISOString(),
      ]);
      return lireOuverture(rows, source);
    },
    async battre(id: number) {
      await base.query('select battre_collecte($1, $2::timestamptz)', [id, maintenant().toISOString()]);
    },
    async terminerExecution(id: number, issue: IssueCollecte) {
      await base.query('select terminer_collecte($1, $2, $3, $4, $5, $6::timestamptz)', [
        id,
        issue.statut,
        issue.statut === 'succes' ? issue.lignes : null,
        issue.statut === 'succes' ? null : issue.message,
        issue.statut === 'succes' ? (issue.avertissement ?? null) : null,
        maintenant().toISOString(),
      ]);
    },
    async dernieresReussites() {
      const { rows } = await base.query<{ source: string; finished_at: Date }>('select source, finished_at from derniere_collecte_reussie');
      return rows.map((r) => ({ source: r.source, termineeLe: r.finished_at }));
    },
  };
}

const COLONNES: Record<TableBrute, string[]> = {
  airtable_commerciaux: ['record_id', 'hubspot_id', 'hubspot_name', 'email', 'statut', 'perimetre'],
  airtable_transactions: [
    'record_id', 'date_ca', 'montant_final', 'type', 'deal_closer', 'modifie_le', 'cree_le', 'format', 'specialite',
    'inscription_record_id', 'desinscription_record_id',
  ],
  airtable_devis: ['record_id', 'statut', 'cree_le', 'date_signature', 'montant_final', 'commercial_record_id'],
  airtable_clients: ['record_id', 'proprietaire_contact', 'type_client_2026', 'dernier_appel_aircall', 'telephone_hache', 'specialite'],
  airtable_inscriptions: ['record_id', 'date_inscription', 'frais', 'client_record_id', 'desinscrite'],
  airtable_desinscriptions: ['record_id', 'inscription_record_id'],
};

export function creerDepotAirtablePglite(base: PGlite, maintenant: () => Date): DepotAirtable {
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
    async rapprocherInscriptions(ids: readonly string[], anneeMin: number) {
      try {
        const { rows } = await base.query<{ n: number }>('select rapprocher_inscriptions($1::text[], $2) as n', [[...ids], anneeMin]);
        return rows[0]!.n;
      } catch (erreur) {
        throw new Error(`rapprocher_inscriptions (années ≥ ${anneeMin}) : ${(erreur as Error).message}`, { cause: erreur });
      }
    },
    async enregistrerRegleReinscription(regle: RegleReinscription, lueLe: Date) {
      await base.query(
        `insert into regle_reinscription (id, etat, motif, lue_le) values (1, $1, $2, $3)
         on conflict (id) do update set etat = excluded.etat, motif = excluded.motif, lue_le = excluded.lue_le`,
        regle.etat === 'ok' ? ['ok', null, lueLe.toISOString()] : ['en_attente', regle.motif, lueLe.toISOString()],
      );
    },
    async enregistrerRegleLiensClients(regle: RegleLiensClients, lueLe: Date) {
      await base.query(
        `insert into regle_liens_clients (id, etat, motif, lue_le) values (1, $1, $2, $3)
         on conflict (id) do update set etat = excluded.etat, motif = excluded.motif, lue_le = excluded.lue_le`,
        [regle.etat, regle.etat === 'ok' ? null : regle.motif, lueLe.toISOString()],
      );
    },
  };
}

/** Upsert JSON → table, colonnes listées (aucune autre acceptée), comme le dépôt Supabase. */
async function upsert(base: PGlite, table: string, cle: string, colonnes: string[], lignes: readonly object[]): Promise<void> {
  for (const ligne of lignes) {
    const inconnues = Object.keys(ligne).filter((c) => !colonnes.includes(c));
    if (inconnues.length > 0) throw new Error(`dépôt PGlite, ${table} : colonnes inattendues ${inconnues.join(', ')}`);
  }
  const liste = colonnes.join(', ');
  const maj = colonnes.filter((c) => c !== cle).map((c) => `${c} = excluded.${c}`).join(', ');
  for (let i = 0; i < lignes.length; i += 500) {
    await base.query(
      `insert into ${table} (${liste})
       select ${liste} from json_populate_recordset(null::public.${table}, $1::json)
       on conflict (${cle}) do update set ${maj}, collected_at = now()`,
      [JSON.stringify(lignes.slice(i, i + 500))],
    );
  }
}

export function creerDepotAppelsPglite(base: PGlite, maintenant: () => Date): DepotAppels {
  return {
    async repriseCompleteDue(source: SourceAppels) {
      const { rows } = await base.query<{ d: boolean }>('select reprise_complete_due($1, $2::timestamptz) as d', [source, maintenant().toISOString()]);
      return rows[0]!.d;
    },
    async debutDerniereReussite(source: SourceAppels) {
      const { rows } = await base.query<{ d: Date | null }>('select debut_derniere_reussite($1) as d', [source]);
      return rows[0]?.d ?? null;
    },
    async controleVolume(source: SourceAppels, debut: Date, fin: Date, rendus: number) {
      const { rows } = await base.query<{ m: string | null }>('select controle_volume_appels($1, $2::timestamptz, $3::timestamptz, $4) as m', [
        source,
        debut.toISOString(),
        fin.toISOString(),
        rendus,
      ]);
      return rows[0]?.m ?? null;
    },
    async enregistrerFlunter(utilisateurs: readonly UtilisateurFlunter[], appels: readonly LigneFlunter[]) {
      await upsert(base, 'flunter_utilisateurs', 'uuid', ['uuid', 'email'], utilisateurs);
      await upsert(base, 'flunter_calls', 'uuid', ['uuid', 'flunter_user_uuid', 'numero_hache', 'est_entrant', 'statut_appel', 'issue_appel', 'duree_secondes', 'debut'], appels);
    },
    async enregistrerAircall(utilisateurs: readonly UtilisateurAircall[], appels: readonly LigneAircall[]) {
      await upsert(base, 'aircall_utilisateurs', 'aircall_user_id', ['aircall_user_id', 'email'], utilisateurs);
      await upsert(base, 'aircall_calls', 'call_id', ['call_id', 'call_uuid', 'aircall_user_id', 'direction', 'statut', 'started_at', 'answered_at', 'ended_at', 'numero_hache'], appels);
    },
    async basculeAircall() {
      const { rows } = await base.query<{ b: Date | null }>('select bascule_aircall() as b');
      return rows[0]?.b ?? null;
    },
    async enregistrerHubspotAircall(appels) {
      await upsert(base, 'hubspot_aircall_calls', 'hubspot_call_id', ['hubspot_call_id', 'hubspot_owner_id', 'source_detail', 'direction', 'started_at', 'duree_ms', 'numero_hache'], appels);
    },
    async utilisateursRattachables(utilisateurs) {
      const { rows } = await base.query<{ cle: string }>('select cle from utilisateurs_rattachables($1::jsonb)', [JSON.stringify(utilisateurs)]);
      return new Set(rows.map((r) => r.cle));
    },
    async proprietairesRattachables(proprietaires) {
      const { rows } = await base.query<{ p: string }>('select p from proprietaires_rattachables($1::text[]) p', [proprietaires]);
      return new Set(rows.map((r) => r.p));
    },
  };
}
