import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Lot 9.7b : lectures gardées côté serveur jusqu'à la collecte suivante. Le cache de Next.js est remplacé par
 * une mémoire qui en reprend les règles utiles : clé, étiquettes, valeur rendue en JSON, erreur jamais gardée.
 */
const memoire = new Map<string, { corps: string; etiquettes: string[] }>();
vi.mock('next/cache', () => ({
  unstable_cache:
    <T>(lecture: () => Promise<T>, cles: string[], options: { tags: string[] }) =>
    async (): Promise<T> => {
      const cle = cles.join();
      const garde = memoire.get(cle);
      if (garde) return JSON.parse(garde.corps) as T;
      const valeur = await lecture();
      memoire.set(cle, { corps: JSON.stringify(valeur), etiquettes: options.tags });
      return valeur;
    },
}));
const acces = vi.fn(async () => 'personne');
vi.mock('@/lib/acces/garde', () => ({ exigerAcces: acces }));

let maj = '2026-12-22T09:00:00Z';
let enRetard = false;
let fraicheurEnPanne = false;
const ordre: string[] = [];
vi.mock('@/lib/supabase/transport-ecrans', () => ({
  creerTransportEcrans: () => async () => {
    ordre.push('fraicheur');
    if (fraicheurEnPanne) throw new Error('panne');
    return ['appels', 'ventes', 'devis'].map((donnee) => ({ donnee, derniere_mise_a_jour: maj, en_retard: enRetard, prochaine_mise_a_jour: '2026-12-22T10:00:00Z' }));
  },
}));

const { ETIQUETTE_LECTURES, garderLectures } = await import('@/lib/lectures-gardees');

let valeur = 1;
const lire = vi.fn(async (quoi: string) => ({ quoi, valeur }));
const lecteur = () => garderLectures('essai', { chiffre: lire, journal: lire }, ['journal']);

beforeEach(() => {
  memoire.clear();
  ordre.length = 0;
  valeur = 1;
  maj = '2026-12-22T09:00:00Z';
  enRetard = fraicheurEnPanne = false;
  lire.mockReset().mockImplementation(async (quoi: string) => ({ quoi, valeur }));
  acces.mockReset().mockResolvedValue('personne');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T09:30:00Z') });
});

describe('lectures gardées', () => {
  it('la base n’est lue qu’une fois entre deux collectes', async () => {
    expect(await lecteur().chiffre('a')).toEqual({ quoi: 'a', valeur: 1 });
    valeur = 2;
    expect(await lecteur().chiffre('a')).toEqual({ quoi: 'a', valeur: 1 });
    expect(lire).toHaveBeenCalledTimes(1);
  });

  it('deux demandes différentes ne se confondent jamais', async () => {
    await lecteur().chiffre('a');
    expect(await lecteur().chiffre('b')).toEqual({ quoi: 'b', valeur: 1 });
    expect(lire).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['une collecte réussit', () => (maj = '2026-12-22T10:00:30Z')],
    ['une donnée passe en retard, sans aucune collecte', () => (enRetard = true)],
    ['le jour change à Paris', () => vi.setSystemTime(new Date('2026-12-22T23:00:00Z'))],
  ])('relue dès que %s, même si l’effacement a été manqué', async (_cas, changer) => {
    await lecteur().chiffre('a');
    valeur = 2;
    changer();
    expect(await lecteur().chiffre('a')).toEqual({ quoi: 'a', valeur: 2 });
  });

  it('tout ce qui est gardé porte l’étiquette effacée après une collecte', async () => {
    await lecteur().chiffre('a');
    expect([...memoire.values()].map((g) => g.etiquettes)).toEqual([[ETIQUETTE_LECTURES]]);
  });

  it('l’accès est vérifié avant toute lecture, même quand le résultat est déjà gardé', async () => {
    await lecteur().chiffre('a');
    ordre.length = 0;
    acces.mockRejectedValue(new Error('/connexion'));
    await expect(lecteur().chiffre('a')).rejects.toThrow('/connexion');
    expect(ordre).toEqual([]);
    expect(lire).toHaveBeenCalledTimes(1);
  });

  it('fraîcheur non lue : rien n’est repris du cache, rien n’y est mis', async () => {
    await lecteur().chiffre('a');
    valeur = 2;
    fraicheurEnPanne = true;
    expect(await lecteur().chiffre('a')).toEqual({ quoi: 'a', valeur: 2 });
    expect(memoire.size).toBe(1);
  });

  it('une erreur n’est jamais gardée', async () => {
    lire.mockRejectedValueOnce(new Error('panne'));
    await expect(lecteur().chiffre('a')).rejects.toThrow('panne');
    expect(await lecteur().chiffre('a')).toEqual({ quoi: 'a', valeur: 1 });
  });

  it('une lecture qui change sans collecte est refaite à chaque fois', async () => {
    await lecteur().journal('a');
    valeur = 2;
    expect(await lecteur().journal('a')).toEqual({ quoi: 'a', valeur: 2 });
    expect(memoire.size).toBe(0);
  });

  it('la même lecture demandée deux fois en même temps n’est faite qu’une fois', async () => {
    expect(await Promise.all([lecteur().chiffre('a'), lecteur().chiffre('a')])).toEqual([{ quoi: 'a', valeur: 1 }, { quoi: 'a', valeur: 1 }]);
    expect(lire).toHaveBeenCalledTimes(1);
  });

  it('jamais plus de deux lectures en base à la fois, toutes pages confondues', async () => {
    let enMemeTemps = 0;
    let max = 0;
    lire.mockImplementation(async (quoi: string) => {
      max = Math.max(max, ++enMemeTemps);
      await new Promise((ok) => setTimeout(ok, 5));
      enMemeTemps--;
      return { quoi, valeur };
    });
    const [page1, page2] = [lecteur(), lecteur()];
    await Promise.all(['a', 'b', 'c', 'd'].flatMap((x) => [page1.chiffre(`1${x}`), page2.chiffre(`2${x}`)]));
    expect(lire).toHaveBeenCalledTimes(8);
    expect(max).toBe(2);
  });
});
