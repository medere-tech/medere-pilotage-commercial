import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  executerCollecteAircall,
  executerCollecteFlunter,
  RELECTURE_MS,
} from '@/lib/collecte/appels/collecte-appels';
import { decalerJour, jourParis } from '@/lib/temps/paris';

import { AircallFactice, appelAircallFactice, ID_AIRCALL_FACTICE, JETON_AIRCALL_FACTICE } from '../aide/aircall-factice';
import { creerBaseMigree } from '../aide/base-test';
import { insererCommerciauxAppels, viderAppels } from '../aide/donnees-appels';
import { creerDepotAppelsPglite, creerDepotCollectesPglite } from '../aide/depots-pglite';
import { appelFlunterFactice, CLE_FLUNTER_FACTICE, FlunterFactice } from '../aide/flunter-factice';

/*
 * Collecte horaire et reprise nocturne des appels Flunter et Aircall, sur une base
 * Postgres en mémoire migrée comme la production. Horloge simulée partout : aucun
 * test ne dépend de l'heure réelle (chaque exécution est horodatée par `maintenant`).
 */
const SECRET = 's'.repeat(48);
const ENV_FLUNTER = { FLUNTER_API_KEY: CLE_FLUNTER_FACTICE, PHONE_HASH_SECRET: SECRET };
const ENV_AIRCALL = { AIRCALL_API_ID: ID_AIRCALL_FACTICE, AIRCALL_API_TOKEN: JETON_AIRCALL_FACTICE, PHONE_HASH_SECRET: SECRET };
const NUIT = '2026-12-10T02:00:00Z'; // 03:00 à Paris : reprise complète due
const MATIN = '2026-12-10T09:00:00Z'; // 10:00 à Paris
const MATIN_PLUS_1H = '2026-12-10T10:00:00Z';

let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

beforeEach(async () => {
  await viderAppels(base);
  await base.exec('delete from collect_runs');
  await insererCommerciauxAppels(base);
});

function flunter(api: FlunterFactice, maintenant: string, env: Record<string, string | undefined> = ENV_FLUNTER) {
  const horloge = () => new Date(maintenant);
  return executerCollecteFlunter({
    depotCollectes: creerDepotCollectesPglite(base, horloge),
    creerDepot: () => creerDepotAppelsPglite(base, horloge),
    env,
    fetch: api.fetch,
    attendre: async () => {},
    maintenant: horloge,
  });
}

function aircall(api: AircallFactice, maintenant: string, env: Record<string, string | undefined> = ENV_AIRCALL) {
  const horloge = () => new Date(maintenant);
  return executerCollecteAircall({
    depotCollectes: creerDepotCollectesPglite(base, horloge),
    creerDepot: () => creerDepotAppelsPglite(base, horloge),
    env,
    fetch: api.fetch,
    attendre: async () => {},
    maintenant: horloge,
  });
}

async function executions() {
  const { rows } = await base.query<{ source: string; status: string; mode: string | null; row_count: number | null; error_message: string | null; avertissement: string | null }>(
    'select source, status, mode, row_count, error_message, avertissement from collect_runs order by id',
  );
  return rows;
}

async function compte(table: string): Promise<number> {
  const { rows } = await base.query<{ n: number }>(`select count(*)::int as n from ${table}`);
  return rows[0]!.n;
}

const appelsDuMatin = (n: number, prefixe = 'flu') =>
  Array.from({ length: n }, (_, i) => appelFlunterFactice({ uuid: `${prefixe}-${i}`, debut: `2026-12-10T07:${String(i % 60).padStart(2, '0')}:00+00:00` }));

describe('collecte Flunter', () => {
  it('sans FLUNTER_API_KEY : exécution « non configurée » (jamais « succès, 0 ligne »), aucune requête, rien d’écrit', async () => {
    const api = new FlunterFactice();
    const resultat = await flunter(api, MATIN, { PHONE_HASH_SECRET: SECRET });
    const message = 'collecte flunter : non configurée, variable d’environnement FLUNTER_API_KEY absente';
    expect(resultat).toMatchObject({ statut: 'non_configuree', message });
    expect(await executions()).toEqual([{ source: 'flunter', status: 'non_configuree', mode: null, row_count: null, error_message: message, avertissement: null }]);
    expect(api.requetes).toEqual([]);
    expect(await compte('flunter_calls')).toBe(0);
  });

  it('sans PHONE_HASH_SECRET : « non configurée » aussi (aucun numéro ne peut être stocké), en nommant la variable', async () => {
    const resultat = await flunter(new FlunterFactice(), MATIN, { FLUNTER_API_KEY: CLE_FLUNTER_FACTICE });
    expect(resultat).toMatchObject({ statut: 'non_configuree', message: 'collecte flunter : non configurée, variable d’environnement PHONE_HASH_SECRET absente' });
  });

  it('première exécution : reprise complète des 7 derniers jours (avec un jour de marge), appels et utilisateurs enregistrés', async () => {
    const api = new FlunterFactice();
    api.definir(appelsDuMatin(3));
    const resultat = await flunter(api, MATIN);
    expect(resultat).toMatchObject({ statut: 'succes', mode: 'complete', lignes: 3, avertissement: null });
    const url = api.requetes[0]!.url;
    expect(url.searchParams.get('search[dateRange][from]')).toBe(decalerJour(jourParis(new Date(MATIN)), -8));
    expect(url.searchParams.get('search[dateRange][to]')).toBe(decalerJour(jourParis(new Date(MATIN)), 1));
    expect(await compte('flunter_calls')).toBe(3);
    const { rows } = await base.query<{ email: string }>('select email from flunter_utilisateurs');
    expect(rows).toEqual([{ email: 'commercial.a.adresse-factice' }]);
    expect((await executions())[0]).toMatchObject({ status: 'succes', mode: 'complete', row_count: 3 });
  });

  it('est idempotente : relancée, elle ne crée aucun doublon et met à jour un appel modifié à la source', async () => {
    const api = new FlunterFactice();
    api.definir(appelsDuMatin(3));
    await flunter(api, NUIT);
    api.definir([...appelsDuMatin(2), appelFlunterFactice({ uuid: 'flu-2', debut: '2026-12-10T07:02:00+00:00', statut: 7, duree: 95 })]);
    await flunter(api, MATIN);
    expect(await compte('flunter_calls')).toBe(3);
    const { rows } = await base.query<{ d: number }>(`select duree_secondes as d from flunter_calls where uuid = 'flu-2'`);
    expect(rows[0]?.d).toBe(95);
  });

  it('après la reprise de la nuit, collecte incrémentale : relit depuis le début de la dernière réussite moins la relecture, à un jour près', async () => {
    const api = new FlunterFactice();
    await flunter(api, NUIT);
    api.requetes.length = 0;
    const resultat = await flunter(api, MATIN);
    expect(resultat).toMatchObject({ statut: 'succes', mode: 'incrementale' });
    const depuis = new Date(new Date(NUIT).getTime() - RELECTURE_MS.flunter);
    const url = api.requetes[0]!.url;
    expect(url.searchParams.get('search[dateRange][from]')).toBe(decalerJour(jourParis(depuis), -1));
    expect(url.searchParams.get('search[dateRange][to]')).toBe(decalerJour(jourParis(new Date(MATIN)), 1));
  });

  it('fail-closed : une source en panne termine l’exécution en échec avec son contexte et n’efface rien', async () => {
    const api = new FlunterFactice();
    api.definir(appelsDuMatin(3));
    await flunter(api, NUIT);
    api.pannes.push(500);
    await expect(flunter(api, MATIN)).rejects.toThrow(
      /^collecte flunter \(incrementale\), exécution \d+, lecture des appels : Flunter, lecture des appels du \S+ au \S+, page 1 : réponse 500$/,
    );
    expect((await executions()).at(-1)).toMatchObject({ status: 'echec' });
    expect(await compte('flunter_calls')).toBe(3);
  });

  it('un secret de hachage trop court est une panne de configuration : échec, nom de la variable, aucune valeur', async () => {
    const erreur = (await flunter(new FlunterFactice(), MATIN, { FLUNTER_API_KEY: CLE_FLUNTER_FACTICE, PHONE_HASH_SECRET: 'court' }).catch((e: Error) => e)) as Error;
    expect(erreur.message).toMatch(/PHONE_HASH_SECRET : au moins 32 caractères attendus/);
    expect(erreur.message).not.toContain('court');
    expect((await executions()).at(-1)).toMatchObject({ status: 'echec' });
  });

  it('contrôle de volume : une source qui rend brutalement moins d’appels est signalée (avertissement), rien n’est supprimé', async () => {
    const api = new FlunterFactice();
    api.definir(appelsDuMatin(40));
    await flunter(api, NUIT); // reprise de la nuit : les 40 appels sont connus
    api.definir(appelsDuMatin(19));
    const resultat = await flunter(api, '2026-12-10T21:00:00Z'); // 22:00 à Paris, incrémentale : la fenêtre relue couvre le matin
    expect(resultat).toMatchObject({ statut: 'succes' });
    const avertissement = (await executions()).at(-1)!.avertissement!;
    expect(avertissement).toContain('flunter : la source rend 19 appels sur la fenêtre relue, la base en connaît déjà 40 (baisse brutale de volume)');
    expect(await compte('flunter_calls')).toBe(40);
  });

  it('C25 : appels d’un utilisateur Flunter sans commercial actif (email inconnu) ni stockés ni signalés ; son adresse non plus', async () => {
    const api = new FlunterFactice();
    api.definir([
      ...appelsDuMatin(2),
      appelFlunterFactice({ uuid: 'flu-inconnu-1', debut: '2026-12-10T07:30:00+00:00', utilisateur: { uuid: 'flu-user-x', email: 'inconnu.adresse-factice' } }),
      appelFlunterFactice({ uuid: 'flu-inconnu-2', debut: '2026-12-10T07:31:00+00:00', utilisateur: { uuid: 'flu-user-x', email: 'inconnu.adresse-factice' } }),
    ]);
    expect(await flunter(api, MATIN)).toMatchObject({ statut: 'succes', lignes: 2, avertissement: null });
    expect((await executions()).at(-1)!.avertissement).toBeNull();
    const { rows: appels } = await base.query<{ uuid: string }>('select uuid from flunter_calls order by uuid');
    expect(appels.map((r) => r.uuid)).toEqual(['flu-0', 'flu-1']);
    const { rows: utilisateurs } = await base.query<{ uuid: string }>('select uuid from flunter_utilisateurs');
    expect(utilisateurs).toEqual([{ uuid: 'flu-user-a' }]);
  });

  it('verrou : une exécution Flunter déjà en cours fait refuser la seconde, sans aucune requête à la source', async () => {
    await base.query(`select ouvrir_collecte('flunter', 'incrementale', $1::timestamptz)`, ['2026-12-10T08:58:00Z']);
    const api = new FlunterFactice();
    await expect(flunter(api, MATIN)).rejects.toThrow(
      /^collecte flunter : ouverture de l’exécution impossible : collecte flunter déjà en cours \(exécution \d+\) : nouvelle exécution refusée$/,
    );
    expect(api.requetes).toEqual([]);
  });
});

describe('collecte Aircall', () => {
  const T = (iso: string) => Date.parse(iso) / 1000;

  it('sans clé (Q12) : « non configurée », en nommant les deux variables, aucune requête', async () => {
    const api = new AircallFactice();
    const resultat = await aircall(api, MATIN, { PHONE_HASH_SECRET: SECRET });
    const message = 'collecte aircall : non configurée, variables d’environnement AIRCALL_API_ID et AIRCALL_API_TOKEN absentes (Q12)';
    expect(resultat).toMatchObject({ statut: 'non_configuree', message });
    expect((await executions())[0]).toMatchObject({ source: 'aircall', status: 'non_configuree', error_message: message });
    expect(api.requetes).toEqual([]);
  });

  it('enregistre les sortants seulement et leurs utilisateurs (id → email) ; rattache par l’email ; relit un appel en cours et le complète', async () => {
    const api = new AircallFactice();
    api.definir([
      appelAircallFactice({ id: 1, debut: T('2026-12-10T07:00:00Z') }),
      appelAircallFactice({ id: 2, debut: T('2026-12-10T07:05:00Z'), sens: 'inbound' }),
      appelAircallFactice({ id: 3, debut: T('2026-12-10T08:55:00Z'), statut: 'answered', fin: null, decroche: T('2026-12-10T08:55:10Z') }),
    ]);
    expect(await aircall(api, MATIN)).toMatchObject({ statut: 'succes', mode: 'complete', lignes: 2 });
    api.definir([
      appelAircallFactice({ id: 1, debut: T('2026-12-10T07:00:00Z') }),
      appelAircallFactice({ id: 3, debut: T('2026-12-10T08:55:00Z'), statut: 'done', decroche: T('2026-12-10T08:55:10Z'), fin: T('2026-12-10T09:02:00Z') }),
    ]);
    expect(await aircall(api, MATIN_PLUS_1H)).toMatchObject({ statut: 'succes', mode: 'incrementale' });
    const { rows } = await base.query<{ call_id: string; statut: string; fin: Date | null }>('select call_id, statut, ended_at as fin from aircall_calls order by call_id');
    expect(rows.map((r) => [r.call_id, r.statut, r.fin?.toISOString() ?? null])).toEqual([
      ['1', 'done', '2026-12-10T07:01:10.000Z'],
      ['3', 'done', '2026-12-10T09:02:00.000Z'],
    ]);
    const { rows: utilisateurs } = await base.query('select aircall_user_id, email from aircall_utilisateurs');
    expect(utilisateurs).toEqual([{ aircall_user_id: '501', email: 'commercial.a.adresse-factice' }]);
    const { rows: rattaches } = await base.query<{ c: string | null }>(
      "select commercial_record_id c from appels_sortants('2026-12-10T00:00:00Z', '2026-12-11T00:00:00Z') where source = 'aircall'",
    );
    expect(rattaches.map((r) => r.c)).toEqual(['recCOMMERCIALA01', 'recCOMMERCIALA01']);
  });

  it('incrémentale : demande les appels créés depuis le début de la dernière réussite moins la relecture', async () => {
    const api = new AircallFactice();
    await aircall(api, NUIT);
    api.requetes.length = 0;
    await aircall(api, MATIN);
    const from = Number(api.requetes[0]!.url.searchParams.get('from'));
    expect(from).toBe(Math.floor((new Date(NUIT).getTime() - RELECTURE_MS.aircall) / 1000));
  });

  it('fenêtre de relecture : 1 h, au-dessus de l’appel le plus long mesuré (Flunter 39,7 min, Aircall 36,2 min, docs/donnees.md)', () => {
    const PLUS_LONG_MS = { flunter: 2383_000, aircall: 2174_000 };
    expect(RELECTURE_MS).toEqual({ flunter: 3_600_000, aircall: 3_600_000 });
    for (const source of ['flunter', 'aircall'] as const) expect(RELECTURE_MS[source]).toBeGreaterThan(PLUS_LONG_MS[source]);
  });

  it('reprise longue lancée à la main (6 mois d’historique accessibles) : mode « complete », fenêtre de 183 jours', async () => {
    const api = new AircallFactice();
    const horloge = () => new Date(MATIN);
    const resultat = await executerCollecteAircall({
      depotCollectes: creerDepotCollectesPglite(base, horloge),
      creerDepot: () => creerDepotAppelsPglite(base, horloge),
      env: ENV_AIRCALL,
      fetch: api.fetch,
      attendre: async () => {},
      maintenant: horloge,
      repriseJours: 183,
    });
    expect(resultat).toMatchObject({ statut: 'succes', mode: 'complete' });
    const from = Math.min(...api.requetes.map((r) => Number(r.url.searchParams.get('from'))));
    expect(from).toBe(Math.floor((new Date(MATIN).getTime() - 183 * 86_400_000) / 1000));
    expect(api.requetes.length).toBeGreaterThanOrEqual(183);
  });

  it('C25 : appels d’un utilisateur Aircall sans commercial actif, ou sans utilisateur, ni stockés ni signalés', async () => {
    const api = new AircallFactice();
    api.definir([
      appelAircallFactice({ id: 1, debut: T('2026-12-10T07:00:00Z'), utilisateur: 999, email: 'inconnu.adresse-factice' }),
      appelAircallFactice({ id: 2, debut: T('2026-12-10T07:01:00Z'), utilisateur: null }),
      appelAircallFactice({ id: 3, debut: T('2026-12-10T07:02:00Z'), utilisateur: 509, email: 'ancien.z.adresse-factice' }),
      appelAircallFactice({ id: 4, debut: T('2026-12-10T07:03:00Z') }),
    ]);
    expect(await aircall(api, MATIN)).toMatchObject({ statut: 'succes', lignes: 1, avertissement: null });
    const { rows: appels } = await base.query<{ call_id: string }>('select call_id from aircall_calls');
    expect(appels).toEqual([{ call_id: '4' }]);
    const { rows: utilisateurs } = await base.query<{ aircall_user_id: string }>('select aircall_user_id from aircall_utilisateurs');
    expect(utilisateurs).toEqual([{ aircall_user_id: '501' }]);
  });

  it('C25 : une personne ajoutée ensuite à la table Commerciaux : ses appels arrivent à la collecte suivante', async () => {
    const api = new AircallFactice();
    api.definir([appelAircallFactice({ id: 7, debut: T('2026-12-10T08:30:00Z'), utilisateur: 777, email: 'nouvelle.n.adresse-factice' })]);
    await aircall(api, MATIN);
    expect(await compte('aircall_calls')).toBe(0);
    await base.exec(`insert into airtable_commerciaux (record_id, hubspot_name, statut, perimetre, email) values ('recNOUVELLEN0001', 'Nouvelle N', 'actif', 'equipe', 'nouvelle.n.adresse-factice')`);
    await aircall(api, MATIN_PLUS_1H);
    expect(await compte('aircall_calls')).toBe(1);
  });
});

describe('reprise manuelle : type déclaré, battement de cœur, collecte horaire reportée (correctif 6 bis)', () => {
  const T = (iso: string) => Date.parse(iso) / 1000;

  it('reprise de 40 minutes simulées : bat tant qu’elle lit ; la collecte horaire lancée pendant est reportée (motif, aucune requête) ; la reprise réussit', async () => {
    const api = new AircallFactice();
    api.definir([appelAircallFactice({ id: 1, debut: T('2026-12-10T07:00:00Z') })]);
    let instant = Date.parse('2026-12-10T09:44:00Z');
    const horloge = () => new Date(instant);
    let horaire: Awaited<ReturnType<typeof executerCollecteAircall>> | null = null;
    const apiHoraire = new AircallFactice();
    let requetes = 0;
    const fetchReprise = async (url: URL, init?: RequestInit) => {
      instant += 60_000; // une minute par requête : 40 requêtes = 40 minutes
      requetes += 1;
      if (requetes === 20) {
        const horlogeHoraire = () => new Date(instant);
        horaire = await executerCollecteAircall({
          depotCollectes: creerDepotCollectesPglite(base, horlogeHoraire),
          creerDepot: () => creerDepotAppelsPglite(base, horlogeHoraire),
          env: ENV_AIRCALL,
          fetch: apiHoraire.fetch,
          attendre: async () => {},
          maintenant: horlogeHoraire,
        });
      }
      return api.fetch(url, init);
    };
    const resultat = await executerCollecteAircall({
      depotCollectes: creerDepotCollectesPglite(base, horloge),
      creerDepot: () => creerDepotAppelsPglite(base, horloge),
      env: ENV_AIRCALL,
      fetch: fetchReprise,
      attendre: async () => {},
      maintenant: horloge,
      repriseJours: 40,
    });
    expect(requetes).toBeGreaterThanOrEqual(40);
    expect(resultat).toMatchObject({ statut: 'succes', mode: 'complete', lignes: 1 });
    expect(horaire).toMatchObject({ statut: 'reportee' });
    expect((horaire as unknown as { message: string }).message).toMatch(/^collecte horaire reportée : reprise manuelle en cours \(exécution \d+, dernier signe de vie à \d\d:\d\d, heure de Paris\)$/);
    expect(apiHoraire.requetes).toEqual([]);
    const { rows } = await base.query<{ type_execution: string; status: string; dernier_battement: Date | null }>(
      'select type_execution, status, dernier_battement from collect_runs order by id',
    );
    expect(rows.map((r) => [r.type_execution, r.status])).toEqual([['reprise', 'succes'], ['horaire', 'reportee']]);
    expect(rows[0]!.dernier_battement!.getTime()).toBeGreaterThan(Date.parse('2026-12-10T10:20:00Z'));
  });

  it('collecte horaire : type « horaire », aucun battement, même lente (le délai de 15 min reste son garde-fou)', async () => {
    const api = new AircallFactice();
    api.definir([appelAircallFactice({ id: 1, debut: T('2026-12-10T07:00:00Z') })]);
    let instant = Date.parse('2026-12-10T09:00:00Z');
    const horloge = () => new Date(instant);
    const resultat = await executerCollecteAircall({
      depotCollectes: creerDepotCollectesPglite(base, horloge),
      creerDepot: () => creerDepotAppelsPglite(base, horloge),
      env: ENV_AIRCALL,
      fetch: async (url: URL, init?: RequestInit) => {
        instant += 3 * 60_000; // trois minutes par requête : plusieurs fois BATTEMENT_MS
        return api.fetch(url, init);
      },
      attendre: async () => {},
      maintenant: horloge,
    });
    expect(resultat).toMatchObject({ statut: 'succes' });
    expect(instant - Date.parse('2026-12-10T09:00:00Z')).toBeGreaterThan(60_000);
    const { rows } = await base.query<{ type_execution: string; dernier_battement: Date | null }>('select type_execution, dernier_battement from collect_runs');
    expect(rows).toEqual([{ type_execution: 'horaire', dernier_battement: null }]);
  });

  it('reprise close entre-temps (sans signe de vie) : le battement suivant échoue, la reprise s’arrête en erreur, sans écrire', async () => {
    const api = new AircallFactice();
    api.definir([appelAircallFactice({ id: 1, debut: T('2026-12-10T07:00:00Z') })]);
    let instant = Date.parse('2026-12-10T09:44:00Z');
    const horloge = () => new Date(instant);
    let requetes = 0;
    const fetchFige = async (url: URL, init?: RequestInit) => {
      requetes += 1;
      if (requetes === 2) {
        // La reprise est restée muette 16 minutes : une collecte horaire la déclare bloquée.
        await base.query(`select liberer_collectes_bloquees('aircall', $1::timestamptz)`, [new Date(instant + 16 * 60_000).toISOString()]);
        instant += 17 * 60_000;
      }
      return api.fetch(url, init);
    };
    await expect(
      executerCollecteAircall({
        depotCollectes: creerDepotCollectesPglite(base, horloge),
        creerDepot: () => creerDepotAppelsPglite(base, horloge),
        env: ENV_AIRCALL,
        fetch: fetchFige,
        attendre: async () => {},
        maintenant: horloge,
        repriseJours: 3,
      }),
    ).rejects.toThrow(/battement refusé/);
    expect(await compte('aircall_calls')).toBe(0);
  });
});
