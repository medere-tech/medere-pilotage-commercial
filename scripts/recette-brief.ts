/*
 * Le brief du matin avant et après une migration, sans rien écrire en production.
 * Sans option : le correctif du 24/12/2026 (brief trop lent). Avec --migration : celle du lot 9.3.2a.
 *
 *   npm run recette:brief
 *   npm run recette:brief -- --du 2026-12-07 --au 2026-12-23
 *   npm run recette:brief -- --migration 20261224180000_vue_detaillee_rapide.sql
 *
 * 1. Lit les tables de production (lecture seule) et les copie dans une base locale jetable,
 *    migrée jusqu'à la veille de la migration.
 * 2. Relève alertes_activite et activite_jour de chaque jour ouvré, puis le brief complet
 *    (evaluer_alertes) du 24/12 et du 28/12/2026 à 9 h 10, annulé après lecture.
 * 3. Applique la migration, relève les mêmes choses : tout doit être identique, champ à champ.
 * N'affiche que des comptes et des durées. Les durées locales ne valent que l'une face à l'autre.
 */
import { createClient } from '@supabase/supabase-js';

import { appliquerMigration, creerBaseMigree } from '../tests/aide/base-test.ts';

const option = (nom: string, defaut: string) => {
  const i = process.argv.indexOf(nom);
  return i > 0 ? process.argv[i + 1]! : defaut;
};
const MIGRATION = option('--migration', '20261224120000_brief_rapide.sql');
const DU = option('--du', '2026-12-07');
const AU = option('--au', '2026-12-23');
const BRIEFS = ['2026-12-24T08:10:00Z', '2026-12-28T08:10:00Z'];
// Aucun calcul comparé ici ne lit un appel plus ancien que 28 jours avant DU.
const APPELS_DEPUIS = new Date(Date.parse(`${DU}T00:00:00Z`) - 35 * 86_400_000).toISOString();

function exiger(nom: string): string {
  const valeur = process.env[nom]?.trim();
  if (!valeur) throw new Error(`recette brief : variable d’environnement ${nom} absente (lancer avec --env-file=.env.local)`);
  return valeur;
}
const client = createClient(exiger('SUPABASE_URL'), exiger('SUPABASE_SECRET_KEY'), { auth: { persistSession: false } });

// table, colonnes de tri (clé), colonne de date qui limite la lecture
const TABLES: [string, string[], string?][] = [
  ['reglages', ['cle']],
  ['airtable_commerciaux', ['record_id']],
  ['airtable_transactions', ['record_id']],
  ['airtable_inscriptions', ['record_id']],
  ['airtable_desinscriptions', ['record_id']],
  ['airtable_devis', ['record_id']],
  ['aircall_utilisateurs', ['aircall_user_id']],
  ['flunter_utilisateurs', ['uuid']],
  ['aircall_calls', ['call_id'], 'started_at'],
  ['hubspot_aircall_calls', ['hubspot_call_id'], 'started_at'],
  ['flunter_calls', ['uuid'], 'debut'],
  ['absences', ['id']],
  ['journees_speciales', ['id']],
  ['objectifs_mensuels', ['commercial_record_id', 'mois']],
  ['alertes_executions', ['id']],
  ['alertes', ['id']],
];

const base = await creerBaseMigree({ avant: MIGRATION });
await base.exec(`set session_replication_role = replica`);
for (const [table, cles, depuis] of TABLES) {
  await base.exec(`delete from public.${table}`);
  const { rows: colonnes } = await base.query<{ nom: string }>(
    `select column_name as nom from information_schema.columns where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position`,
    [table],
  );
  const noms = colonnes.map((c) => `"${c.nom}"`).join(', ');
  let lues = 0;
  for (;;) {
    let requete = client.from(table).select('*').range(lues, lues + 999);
    for (const cle of cles) requete = requete.order(cle);
    if (depuis) requete = requete.gte(depuis, APPELS_DEPUIS);
    const { data, error } = await requete;
    if (error) throw new Error(`lecture de ${table} : ${error.message}`);
    if (data.length === 0) break;
    await base.query(`insert into public.${table} (${noms}) overriding system value select ${noms} from jsonb_populate_recordset(null::public.${table}, $1::jsonb)`, [JSON.stringify(data)]);
    lues += data.length;
    if (data.length < 1000) break;
  }
  console.log(`copie ${table} : ${lues} lignes`);
}
await base.exec(`set session_replication_role = origin;
  select setval(pg_get_serial_sequence('public.alertes', 'id'), (select coalesce(max(id), 1) from public.alertes));
  select setval(pg_get_serial_sequence('public.alertes_executions', 'id'), (select coalesce(max(id), 1) from public.alertes_executions));`);

const { rows: ouvres } = await base.query<{ jour: string }>('select jour::text from public.jours_ouvres($1::date, $2::date)', [DU, AU]);

type Releve = { cle: string; lignes: string[]; ms: number; info?: string };

async function fonctions(): Promise<Releve[]> {
  const r: Releve[] = [];
  for (const { jour } of ouvres) {
    for (const f of ['alertes_activite', 'activite_jour']) {
      const debut = performance.now();
      const { rows } = await base.query<{ l: string }>(`select to_jsonb(x)::text as l from public.${f}($1::date) x`, [jour]);
      r.push({ cle: `${f} ${jour}`, lignes: rows.map((x) => x.l), ms: performance.now() - debut });
    }
  }
  return r;
}

/** Le vrai moteur, collectes supposées à jour, puis tout est annulé. */
async function briefs(): Promise<Releve[]> {
  const r: Releve[] = [];
  for (const instant of BRIEFS) {
    await base.exec('begin');
    try {
      const { rows: s } = await base.query<{ n: string }>(`select last_value::text as n from public.alertes_id_seq`);
      for (const source of ['airtable', 'aircall', 'flunter']) {
        await base.query(`insert into public.collect_runs (source, started_at, finished_at, status, row_count, mode) values ($1, $2::timestamptz - interval '9 minutes', $2::timestamptz - interval '8 minutes', 'succes', 1, 'incrementale')`, [source, instant]);
      }
      const { rows: o } = await base.query<{ id: number }>('select public.ouvrir_alertes($1::timestamptz, true) as id', [instant]);
      const debut = performance.now();
      const { rows: e } = await base.query<{ bloquee: boolean; nb_creees: number; motifs: string[] }>('select * from public.evaluer_alertes($1, $2::timestamptz)', [o[0]!.id, instant]);
      const ms = performance.now() - debut;
      const { rows } = await base.query<{ l: string; brief: boolean }>(
        `select (to_jsonb(a) - 'execution_id')::text as l, a.regle = 'brief_matin' as brief from public.alertes a where a.execution_id = $1 order by a.id`,
        [o[0]!.id],
      );
      await base.exec('rollback');
      // La séquence des alertes ne s'annule pas : on la remet, pour comparer aussi les identifiants.
      await base.query(`select setval('public.alertes_id_seq', $1::bigint)`, [s[0]!.n]);
      const nb = rows.filter((x) => x.brief).length;
      if (nb !== 1) throw new Error(`brief du ${instant} : ${nb} brief produit, un seul attendu (${e[0]!.motifs.join(' ; ')})`);
      r.push({ cle: `brief complet ${instant}`, lignes: [JSON.stringify(e[0]), ...rows.map((x) => x.l)], ms, info: `${e[0]!.nb_creees} lignes, dont 1 brief` });
    } catch (erreur) {
      await base.exec('rollback').catch(() => undefined);
      throw erreur;
    }
  }
  return r;
}

const avant = [...(await fonctions()), ...(await briefs())];
await appliquerMigration(base, MIGRATION);
const apres = [...(await fonctions()), ...(await briefs())];

let ecarts = 0;
let lignes = 0;
console.log('\nélément | lignes avant | lignes après | écarts | ms avant | ms après');
for (const [i, a] of avant.entries()) {
  const b = apres[i]!;
  const n = Math.max(a.lignes.length, b.lignes.length);
  const differents = Array.from({ length: n }, (_, k) => a.lignes[k] !== b.lignes[k]).filter(Boolean).length;
  ecarts += differents;
  lignes += n;
  console.log(`${a.cle} | ${a.lignes.length} | ${b.lignes.length} | ${differents} | ${Math.round(a.ms)} | ${Math.round(b.ms)}${b.info ? ` | ${b.info}` : ''}`);
}
console.log(`\n${ouvres.length} jours ouvrés, ${BRIEFS.length} briefs, ${lignes} lignes comparées : ${ecarts} écart`);
await base.close();
if (ecarts > 0) process.exitCode = 1;
