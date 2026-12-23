import { describe, expect, it } from 'vitest';

import { composerGroupe, placerBarre } from '@/lib/aujourdhui/journee';
import type { LigneActivite, LigneCa } from '@/lib/ca/lecteur';

/* Lot 9.1b : réunion des lignes de la base par personne, sans calcul. Données inventées. */
const ca = (id: string | null, nom: string | null, o: Partial<LigneCa> = {}) => ({ bloc: 'equipe', ligne: id === null ? 'total' : 'commercial', commercialRecordId: id, nom, perimetre: 'equipe', ca: '10.00', ...o }) as LigneCa;
const activite = (id: string, nbAppels: number) => ({ bloc: 'equipe', ligne: 'commercial', commercialRecordId: id, nbAppels }) as LigneActivite;
const VIDE = { activite: null, devis: null, soir: null, absences: null, premiersAppels: null };

describe('composerGroupe', () => {
  it('suit l’ordre donné par la base ; une personne absente de cet ordre figure quand même, à la fin', () => {
    const g = composerGroupe('equipe', {
      ...VIDE,
      jour: '2026-12-22',
      ca: [ca('recA', 'A'), ca('recB', 'B'), ca('recX', 'X'), ca(null, null, { ca: '30.00' }), ca('recF', 'F', { bloc: 'freelances' })],
      ordre: [
        { commercialRecordId: 'recB', nom: 'B', perimetre: 'equipe', bloc: 'equipe' },
        { commercialRecordId: 'recA', nom: 'A', perimetre: 'equipe', bloc: 'equipe' },
      ],
    });
    expect(g.personnes.map((p) => p.nom)).toEqual(['B', 'A', 'X']);
    expect(g.total.ca?.ca).toBe('30.00');
  });

  it('ordre non lu : personne ne disparaît ; ce qui n’est pas lu est null, jamais 0', () => {
    const [a] = composerGroupe('equipe', { ...VIDE, jour: '2026-12-22', ordre: null, ca: [ca('recA', 'A')] }).personnes;
    expect(a).toMatchObject({ nom: 'A', activite: null, devis: null, soir: null, retour: null, tardif: false });
  });

  it('congé du premier au dernier jour inclus ; appels rattachés à la bonne personne', () => {
    const le = (jour: string) =>
      composerGroupe('equipe', {
        ...VIDE,
        jour,
        ordre: null,
        ca: [ca('recA', 'A'), ca('recB', 'B')],
        activite: [activite('recB', 5)],
        absences: [{ id: 1, commercialRecordId: 'recA', nom: 'A', du: '2026-12-22', au: '2026-12-23', retour: '2026-12-24' }],
      }).personnes;
    expect(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'].map((j) => le(j)[0]!.retour)).toEqual([null, '2026-12-24', '2026-12-24', null]);
    expect(le('2026-12-22')[1]).toMatchObject({ retour: null, activite: { nbAppels: 5 } });
    expect(le('2026-12-22')[0]!.activite).toBeNull();
  });

  it('soir et week-end : le soir en semaine, la journée entière le samedi et le dimanche', () => {
    const soir = [{ bloc: 'equipe' as const, ligne: 'commercial' as const, commercialRecordId: 'recA', appelsSoir: 1, appelsWeekEnd: 7, ventesSoir: 2, ventesWeekEnd: 8 }];
    const le = (jour: string) => composerGroupe('equipe', { ...VIDE, jour, ordre: null, ca: [ca('recA', 'A')], soir }).personnes[0]!.soir;
    expect(le('2026-12-18')).toEqual({ appels: 1, ventes: 2 });
    expect(le('2026-12-19')).toEqual({ appels: 7, ventes: 8 });
    expect(le('2026-12-20')).toEqual({ appels: 7, ventes: 8 });
  });
});

describe('placerBarre', () => {
  const bornes = { debut: '07:00', fin: '19:00' };
  it('place la journée et le trou en pourcentage de la journée de travail', () => {
    expect(placerBarre({ bornes, premier: '10:00', dernier: '16:00', trouDebut: '13:00', trouSecondes: 3 * 3600 })).toEqual({ debut: 25, largeur: 50, trou: { debut: 50, largeur: 25 } });
  });
  it('coupe au bord ce qui dépasse ; pas de trou : pas de marque', () => {
    expect(placerBarre({ bornes, premier: '06:00', dernier: '21:30', trouDebut: null, trouSecondes: null })).toEqual({ debut: 0, largeur: 100, trou: null });
  });
});
