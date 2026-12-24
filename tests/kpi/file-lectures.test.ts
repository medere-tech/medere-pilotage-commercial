import { describe, expect, it, vi } from 'vitest';

import { creerFileLectures } from '@/lib/kpi/file-lectures';

/*
 * Lot 9.3.1b : les lectures lourdes passent par une file. Lancées toutes ensemble, elles se ralentissent
 * et la base coupe à 8 secondes (mesuré en production le 23/12/2026).
 */
function porte<T>(valeur: T) {
  let ouvrir!: () => void;
  const attente = new Promise<void>((r) => (ouvrir = r));
  return { lecture: vi.fn(async () => (await attente, valeur)), ouvrir };
}
const tour = () => new Promise((r) => setTimeout(r, 0));

describe('file des lectures lourdes', () => {
  it('jamais plus de lectures à la fois que prévu, dans l’ordre d’arrivée', async () => {
    const file = creerFileLectures(2);
    const [a, b, c] = [porte('a'), porte('b'), porte('c')];
    const resultats = [a, b, c].map((p) => file(p.lecture));
    await tour();
    expect([a, b, c].map((p) => p.lecture.mock.calls.length)).toEqual([1, 1, 0]);
    b.ouvrir();
    await tour();
    expect(c.lecture).toHaveBeenCalledTimes(1);
    a.ouvrir();
    c.ouvrir();
    expect(await Promise.all(resultats)).toEqual(['a', 'b', 'c']);
  });

  it('une lecture en échec libère sa place et rend son erreur', async () => {
    const file = creerFileLectures(1);
    const echec = file(async () => { throw new Error('fonction : panne'); });
    const suivante = file(async () => 'ok');
    await expect(echec).rejects.toThrow('fonction : panne');
    expect(await suivante).toBe('ok');
  });

  it('lecture coupée par la base : reprise une seule fois ; toute autre erreur : aucune reprise', async () => {
    const file = creerFileLectures(1);
    const coupee = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('f : canceling statement due to statement timeout')).mockResolvedValueOnce('ok');
    expect(await file(coupee)).toBe('ok');
    const toujours = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('f : canceling statement due to statement timeout'));
    await expect(file(toujours)).rejects.toThrow(/statement timeout/);
    expect(toujours).toHaveBeenCalledTimes(2);
    const autre = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('f : droit refusé'));
    await expect(file(autre)).rejects.toThrow(/droit refusé/);
    expect(autre).toHaveBeenCalledTimes(1);
  });
});
