import { describe, expect, it } from 'vitest';

import { creerHacheurNumeros } from '@/lib/appels/hachage';
import { convertirAppelsAircall, lireAppelsAircall } from '@/lib/collecte/appels/aircall';

import { AircallFactice, appelAircallFactice, ID_AIRCALL_FACTICE, JETON_AIRCALL_FACTICE } from '../aide/aircall-factice';

/*
 * Lecteur de l'API Aircall (GET /v1/calls uniquement), testé sur des réponses
 * simulées d'après la documentation officielle : la clé n'est pas encore fournie (Q12).
 */
const hacher = creerHacheurNumeros('s'.repeat(48));
const sansAttente = async () => {};
const T0 = Date.UTC(2026, 11, 10, 8, 0, 0) / 1000; // 10/12/2026 09:00 à Paris

function lire(api: AircallFactice, de = new Date((T0 - 3600) * 1000), a = new Date((T0 + 3600) * 1000), attendre = sansAttente) {
  return lireAppelsAircall({ id: ID_AIRCALL_FACTICE, jeton: JETON_AIRCALL_FACTICE, de, a, fetch: api.fetch, attendre });
}

describe('lireAppelsAircall', () => {
  it('lit toutes les pages (50 par page) de GET /v1/calls, en Basic, sans autre endpoint, et ne garde que les sortants', async () => {
    const api = new AircallFactice();
    api.definir([
      ...Array.from({ length: 120 }, (_, i) => appelAircallFactice({ id: 1000 + i, debut: T0 + i })),
      appelAircallFactice({ id: 5000, debut: T0, sens: 'inbound' }),
    ]);
    const appels = await lire(api);
    expect(appels).toHaveLength(120);
    expect(appels.every((a) => a.direction === 'outbound')).toBe(true);
    expect(api.requetes).toHaveLength(3);
    for (const { url, methode, autorisation } of api.requetes) {
      expect(`${methode} ${url.origin}${url.pathname}`).toBe('GET https://api.aircall.io/v1/calls');
      expect(autorisation).toBe(`Basic ${Buffer.from(`${ID_AIRCALL_FACTICE}:${JETON_AIRCALL_FACTICE}`).toString('base64')}`);
      expect(url.searchParams.get('per_page')).toBe('50');
      expect(url.searchParams.get('order')).toBe('asc');
      expect(url.href).not.toContain(JETON_AIRCALL_FACTICE);
    }
  });

  it('découpe la fenêtre en tranches d’un jour (10 000 appels au plus par pagination) et ne rend chaque appel qu’une fois', async () => {
    const api = new AircallFactice();
    api.definir([appelAircallFactice({ id: 1, debut: T0 - 86_400 }), appelAircallFactice({ id: 2, debut: T0 }), appelAircallFactice({ id: 3, debut: T0 + 86_400 })]);
    const appels = await lire(api, new Date((T0 - 2 * 86_400) * 1000), new Date((T0 + 2 * 86_400) * 1000));
    expect(appels.map((a) => a.id).sort()).toEqual([1, 2, 3]);
    const tranches = api.requetes.map((r) => [Number(r.url.searchParams.get('from')), Number(r.url.searchParams.get('to'))]);
    expect(tranches).toHaveLength(4);
    for (const [de, a] of tranches) expect(a! - de!).toBeLessThan(86_400);
    for (let i = 1; i < tranches.length; i++) expect(tranches[i]![0]).toBe(tranches[i - 1]![1]! + 1);
  });

  it('refuse une tranche de plus de 10 000 appels : la pagination Aircall n’en rendrait qu’une partie (fail-closed)', async () => {
    const api = new AircallFactice();
    api.definir(Array.from({ length: 10_001 }, (_, i) => appelAircallFactice({ id: i + 1, debut: T0 })));
    await expect(lire(api)).rejects.toThrow(/Aircall, appels du .* : 10001 appels annoncés, au-delà des 10 000 lisibles par pagination/);
  });

  it('après un 429, attend la remise à zéro annoncée (X-AircallApi-Reset) puis réessaie', async () => {
    const api = new AircallFactice();
    api.definir([appelAircallFactice({ id: 1, debut: T0 })]);
    api.pannes.push({ statut: 429, reset: T0 + 30 });
    const attentes: number[] = [];
    const appels = await lireAppelsAircall({
      id: ID_AIRCALL_FACTICE,
      jeton: JETON_AIRCALL_FACTICE,
      de: new Date((T0 - 60) * 1000),
      a: new Date((T0 + 60) * 1000),
      fetch: api.fetch,
      attendre: async (ms) => void attentes.push(ms),
      maintenant: () => new Date(T0 * 1000),
    });
    expect(appels).toHaveLength(1);
    expect(attentes).toContain(31_000);
  });

  it.each([401, 500])('rend une erreur avec contexte sur un statut %i, sans le jeton', async (statut) => {
    const api = new AircallFactice();
    api.pannes.push({ statut });
    const erreur = (await lire(api).catch((e: Error) => e)) as Error;
    expect(erreur.message).toMatch(new RegExp(`^Aircall, appels du \\S+ au \\S+, page 1 : réponse ${statut}$`));
    expect(erreur.message).not.toContain(JETON_AIRCALL_FACTICE);
  });

  it.each([
    ['sens inconnu', { direction: 'sideways' }, 'direction invalide'],
    ['statut inconnu', { status: 'ringing' }, 'status invalide'],
    ['début non entier', { started_at: '2026-12-10T08:00:00Z' }, 'started_at invalide'],
    ['fin avant le début', { ended_at: T0 - 5 }, 'ended_at invalide'],
    ['décroché après la fin', { answered_at: T0 + 100, ended_at: T0 + 50 }, 'answered_at invalide'],
  ])('refuse toute la lecture sur un appel invalide (%s), en nommant l’identifiant Aircall, jamais le numéro', async (_cas, defaut, motif) => {
    const api = new AircallFactice();
    api.definir([{ ...appelAircallFactice({ id: 77, debut: T0, numero: '+33 6 12 34 56 78' }), ...defaut }]);
    const erreur = (await lire(api).catch((e: Error) => e)) as Error;
    expect(erreur.message).toBe(`Aircall, appel 77 : ${motif}`);
    expect(erreur.message).not.toContain('612');
  });
});

describe('convertirAppelsAircall', () => {
  it('hache le numéro (anonyme → null), garde sid, identifiant d’utilisateur, statut et les trois instants en UTC ; l’email va à part, dans les utilisateurs', async () => {
    const api = new AircallFactice();
    api.definir([
      appelAircallFactice({ id: 1, debut: T0, decroche: T0 + 8, fin: T0 + 53, numero: '+33 6 12 34 56 78' }),
      appelAircallFactice({ id: 2, debut: T0 + 100, decroche: null, fin: null, statut: 'initial', utilisateur: null, numero: 'anonymous' }),
      appelAircallFactice({ id: 3, debut: T0 + 200, utilisateur: 502, email: null }),
    ]);
    const { appels: toutes, utilisateurs } = convertirAppelsAircall(await lire(api), hacher);
    expect(utilisateurs).toEqual([
      { aircall_user_id: '501', email: 'commercial.a.adresse-factice' },
      { aircall_user_id: '502', email: null },
    ]);
    const lignes = toutes.slice(0, 2);
    expect(toutes[2]!.aircall_user_id).toBe('502');
    expect(lignes).toEqual([
      {
        call_id: '1',
        call_uuid: 'CAfactice1',
        aircall_user_id: '501',
        direction: 'outbound',
        statut: 'done',
        started_at: '2026-12-10T08:00:00.000Z',
        answered_at: '2026-12-10T08:00:08.000Z',
        ended_at: '2026-12-10T08:00:53.000Z',
        numero_hache: hacher('+33612345678'),
      },
      {
        call_id: '2',
        call_uuid: 'CAfactice2',
        aircall_user_id: null,
        direction: 'outbound',
        statut: 'initial',
        started_at: '2026-12-10T08:01:40.000Z',
        answered_at: null,
        ended_at: null,
        numero_hache: null,
      },
    ]);
    const texte = JSON.stringify(lignes);
    for (const interdit of ['612345678', 'messagerie', 'enregistrement', 'PRENOM', 'COMMENTAIRE', 'Nom Factice', 'adresse-factice']) expect(texte).not.toContain(interdit);
  });
});
