import { describe, expect, it } from 'vitest';

import { creerHacheurNumeros } from '@/lib/appels/hachage';
import { convertirAppelsFlunter, lireAppelsFlunter } from '@/lib/collecte/appels/flunter';

import { appelFlunterFactice, CLE_FLUNTER_FACTICE, FlunterFactice } from '../aide/flunter-factice';

/*
 * Lecteur de l'API Flunter (GET /v1/calls uniquement) et conversion en lignes de
 * `flunter_calls`. Fixtures inventées ; numéros fictifs.
 */
const SECRET = 's'.repeat(48);
const hacher = creerHacheurNumeros(SECRET);
const sansAttente = async () => {};

function lire(api: FlunterFactice, du = '2026-12-09', au = '2026-12-11') {
  return lireAppelsFlunter({ cle: CLE_FLUNTER_FACTICE, du, au, fetch: api.fetch, attendre: sansAttente });
}

describe('lireAppelsFlunter', () => {
  it('lit toutes les pages de GET /v1/calls, sortants seulement, avec x-api-key, sans autre endpoint', async () => {
    const api = new FlunterFactice();
    api.definir(
      Array.from({ length: 1203 }, (_, i) =>
        appelFlunterFactice({ uuid: `flu-${String(i).padStart(5, '0')}`, debut: `2026-12-10T08:${String(i % 60).padStart(2, '0')}:00+00:00` }),
      ),
    );
    const appels = await lire(api);
    expect(appels).toHaveLength(1203);
    expect(new Set(appels.map((a) => a.uuid)).size).toBe(1203);
    // Le serveur plafonne la page à 500 même si 1000 est demandé : 3 pages.
    expect(api.requetes).toHaveLength(3);
    for (const { url, methode, cle } of api.requetes) {
      expect(`${methode} ${url.origin}${url.pathname}`).toBe('GET https://api.flunter.com/v1/calls');
      expect(cle).toBe(CLE_FLUNTER_FACTICE);
      expect(url.searchParams.get('search[dateRange][from]')).toBe('2026-12-09');
      expect(url.searchParams.get('search[dateRange][to]')).toBe('2026-12-11');
      expect(url.searchParams.get('search[isIncoming]')).toBe('false');
      expect(url.searchParams.get('sort[createdAt]')).toBe('ASC');
      expect(Number(url.searchParams.get('limit'))).toBeLessThanOrEqual(1000);
      // La clé ne passe JAMAIS dans l'URL (journaux d'accès).
      expect(url.href).not.toContain(CLE_FLUNTER_FACTICE);
    }
    expect(api.requetes.map((r) => r.url.searchParams.get('page'))).toEqual(['1', '2', '3']);
  });

  it('ne garde que les champs utiles : ni transcription, ni enregistrement, ni contact, ni campagne, ni nom', async () => {
    const api = new FlunterFactice();
    api.definir([appelFlunterFactice({ uuid: 'flu-1', debut: '2026-12-10T08:00:00+00:00' })]);
    const [appel] = await lire(api);
    expect(Object.keys(appel!).sort()).toEqual(['callDuration', 'callOutcome', 'callStatus', 'createdAt', 'isIncoming', 'to', 'user', 'uuid']);
    expect(Object.keys(appel!.user).sort()).toEqual(['email', 'uuid']);
    const texte = JSON.stringify(appel);
    for (const interdit of ['TRANSCRIPTION', 'RESUME', 'enregistrement', 'messagerie', 'PRENOM', 'NOM-FACTICE', 'CAMPAGNE', 'Nom Factice', 'contact.adresse-factice']) {
      expect(texte).not.toContain(interdit);
    }
  });

  it('refuse une pagination incomplète : moins d’appels uniques que totalItems annoncé (fail-closed)', async () => {
    const api = new FlunterFactice();
    api.definir([appelFlunterFactice({ uuid: 'flu-1', debut: '2026-12-10T08:00:00+00:00' })]);
    api.totalAnnonce = 3;
    await expect(lire(api)).rejects.toThrow(/Flunter, lecture des appels du 2026-12-09 au 2026-12-11 : 1 appels lus pour 3 annoncés/);
  });

  it('attend puis réessaie après un 429 (10 requêtes/s, 2 500/h par utilisateur)', async () => {
    const api = new FlunterFactice();
    api.definir([appelFlunterFactice({ uuid: 'flu-1', debut: '2026-12-10T08:00:00+00:00' })]);
    api.pannes.push(429);
    const attentes: number[] = [];
    const appels = await lireAppelsFlunter({ cle: CLE_FLUNTER_FACTICE, du: '2026-12-09', au: '2026-12-11', fetch: api.fetch, attendre: async (ms) => void attentes.push(ms) });
    expect(appels).toHaveLength(1);
    expect(attentes.some((ms) => ms >= 10_000)).toBe(true);
  });

  it.each([401, 500])('rend une erreur avec contexte sur un statut %i, sans la clé', async (statut) => {
    const api = new FlunterFactice();
    api.pannes.push(statut);
    const erreur = await lire(api).catch((e: Error) => e);
    expect(erreur).toBeInstanceOf(Error);
    expect((erreur as Error).message).toBe(`Flunter, lecture des appels du 2026-12-09 au 2026-12-11, page 1 : réponse ${statut}`);
    expect((erreur as Error).message).not.toContain(CLE_FLUNTER_FACTICE);
  });

  it.each([
    ['statut non entier', { callStatus: 'Completed' }, 'callStatus invalide'],
    ['statut hors énumération', { callStatus: 9 }, 'callStatus invalide'],
    ['durée négative', { callDuration: -1 }, 'callDuration invalide'],
    ['date sans fuseau', { createdAt: '2026-12-10 08:00:00' }, 'createdAt invalide'],
    ['date jour/mois', { createdAt: '10/12/2026 08:00:00' }, 'createdAt invalide'],
    ['sens absent', { isIncoming: null }, 'isIncoming invalide'],
    ['utilisateur absent', { user: null }, 'user.uuid invalide'],
  ])('refuse toute la lecture sur un appel invalide (%s), en nommant l’uuid, jamais le numéro', async (_cas, defaut, motif) => {
    const api = new FlunterFactice();
    api.definir([{ ...appelFlunterFactice({ uuid: 'flu-invalide', debut: '2026-12-10T08:00:00+00:00', to: '+33612345678' }), ...defaut }]);
    const erreur = (await lire(api).catch((e: Error) => e)) as Error;
    expect(erreur.message).toBe(`Flunter, appel flu-invalide : ${motif}`);
    expect(erreur.message).not.toContain('+336');
  });

  it('refuse un appel sans uuid', async () => {
    const api = new FlunterFactice();
    api.definir([{ ...appelFlunterFactice({ uuid: 'x', debut: '2026-12-10T08:00:00+00:00' }), uuid: '' }]);
    await expect(lire(api)).rejects.toThrow('Flunter, appel n°1 de la page 1 : uuid absent');
  });
});

describe('convertirAppelsFlunter', () => {
  it('hache le numéro appelé, garde statut, issue, durée, sens, début en UTC et l’utilisateur', async () => {
    const api = new FlunterFactice();
    api.definir([
      appelFlunterFactice({ uuid: 'flu-1', debut: '2026-12-10T08:05:09+00:00', to: '+33 6 12 34 56 78', statut: 4, issue: null, duree: 0 }),
      appelFlunterFactice({ uuid: 'flu-2', debut: '2026-12-10T09:00:00+00:00', utilisateur: { uuid: 'flu-user-b', email: null }, to: null }),
    ]);
    const { appels, utilisateurs } = convertirAppelsFlunter(await lire(api), hacher);
    expect(appels).toEqual([
      {
        uuid: 'flu-1',
        flunter_user_uuid: 'flu-user-a',
        numero_hache: hacher('+33612345678'),
        est_entrant: false,
        statut_appel: 4,
        issue_appel: null,
        duree_secondes: 0,
        debut: '2026-12-10T08:05:09.000Z',
      },
      {
        uuid: 'flu-2',
        flunter_user_uuid: 'flu-user-b',
        numero_hache: null,
        est_entrant: false,
        statut_appel: 7,
        issue_appel: 1,
        duree_secondes: 42,
        debut: '2026-12-10T09:00:00.000Z',
      },
    ]);
    expect(utilisateurs).toEqual([
      { uuid: 'flu-user-a', email: 'commercial.a.adresse-factice' },
      { uuid: 'flu-user-b', email: null },
    ]);
    expect(JSON.stringify(appels)).not.toContain('612345678');
  });
});
