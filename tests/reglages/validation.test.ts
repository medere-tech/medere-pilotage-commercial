import { describe, expect, it } from 'vitest';

import { champDuReglage, validerSaisies, valeurFormulaire, type Reglage } from '@/lib/reglages/validation';

/*
 * Lot 7 (Q27) : chaque champ a le type de son unité à l'écran et la même validation côté
 * serveur que les contraintes de la table reglages (migrations des lots 2, 4, 5 et 5 bis) :
 * valeur >= 0 et numeric(12,2) ; heure HHMM réelle ; % <= 100 ; jours entiers >= 1 ;
 * heures > 0 ; date AAAAMMJJ réelle ; fin de la fenêtre du brief après son début.
 */
function r(cle: string, valeur: string, unite: string): Reglage {
  return { cle, valeur, unite, libelle: `Libellé de ${cle}`, modifieLe: '2026-12-16T09:00:00Z' };
}
const REGLAGES: Reglage[] = [
  r('objectif_equipe_hebdo', '13000.00', 'euros'),
  r('retard_collecte_heures', '2.00', 'heures'),
  r('debut_couverture_n1', '20260201.00', 'date (AAAAMMJJ)'),
  r('seuil_decroche_secondes', '30.00', 'secondes'),
  r('heure_brief_matin', '900.00', 'heure (HHMM)'),
  r('heure_fin_brief_matin', '1200.00', 'heure (HHMM)'),
  r('seuil_alerte_mercredi_pct', '50.00', '%'),
  r('seuil_devis_jours', '7.00', 'jours'),
  r('jours_sans_vente', '3.00', 'jours ouvrés'),
];
function saisiesDepart(): Record<string, string> {
  return Object.fromEntries(REGLAGES.map((x) => [x.cle, valeurFormulaire(x)]));
}
function erreurs(modifs: Record<string, string>) {
  const v = validerSaisies(REGLAGES, { ...saisiesDepart(), ...modifs });
  return v.ok ? {} : v.erreurs;
}

describe('type de champ à l’écran', () => {
  it('euros, %, jours, heures, secondes : nombre ; heure : HH:MM ; date : date', () => {
    expect(champDuReglage(REGLAGES[0]!)).toEqual({ type: 'number', min: '0', step: '0.01', suffixe: '€' });
    expect(champDuReglage(REGLAGES[6]!)).toEqual({ type: 'number', min: '0', max: '100', step: '0.01', suffixe: '%' });
    expect(champDuReglage(REGLAGES[7]!)).toEqual({ type: 'number', min: '1', step: '1', suffixe: 'jours' });
    expect(champDuReglage(REGLAGES[8]!)).toEqual({ type: 'number', min: '1', step: '1', suffixe: 'jours ouvrés' });
    expect(champDuReglage(REGLAGES[1]!)).toEqual({ type: 'number', min: '0.01', step: '0.01', suffixe: 'heures' });
    expect(champDuReglage(REGLAGES[3]!)).toEqual({ type: 'number', min: '0', step: '0.01', suffixe: 'secondes' });
    expect(champDuReglage(REGLAGES[4]!)).toEqual({ type: 'time' });
    expect(champDuReglage(REGLAGES[2]!)).toEqual({ type: 'date' });
    expect(champDuReglage(r('x', '1.00', 'unité inconnue'))).toBeNull();
  });

  it('valeur affichée : heure HHMM en HH:MM, date AAAAMMJJ en AAAA-MM-JJ, nombre sans zéros inutiles', () => {
    expect(valeurFormulaire(REGLAGES[4]!)).toBe('09:00');
    expect(valeurFormulaire(r('h', '5.00', 'heure (HHMM)'))).toBe('00:05');
    expect(valeurFormulaire(REGLAGES[2]!)).toBe('2026-02-01');
    expect(valeurFormulaire(REGLAGES[0]!)).toBe('13000');
    expect(valeurFormulaire(r('t', '5.50', '%'))).toBe('5.5');
  });
});

describe('validation côté serveur', () => {
  it('valeurs de départ : acceptées, converties en nombres de la table (HHMM, AAAAMMJJ)', () => {
    const v = validerSaisies(REGLAGES, saisiesDepart());
    expect(v).toEqual({
      ok: true,
      valeurs: {
        objectif_equipe_hebdo: 13000, retard_collecte_heures: 2, debut_couverture_n1: 20260201, seuil_decroche_secondes: 30,
        heure_brief_matin: 900, heure_fin_brief_matin: 1200, seuil_alerte_mercredi_pct: 50, seuil_devis_jours: 7, jours_sans_vente: 3,
      },
    });
  });

  it('nombres : virgule acceptée, deux décimales au plus, jamais négatifs ni trop grands (numeric(12,2))', () => {
    expect(validerSaisies(REGLAGES, { ...saisiesDepart(), objectif_equipe_hebdo: '13 000,5' })).toMatchObject({ ok: true, valeurs: { objectif_equipe_hebdo: 13000.5 } });
    expect(erreurs({ objectif_equipe_hebdo: '-1' })).toHaveProperty('objectif_equipe_hebdo');
    expect(erreurs({ objectif_equipe_hebdo: '1.234' })).toHaveProperty('objectif_equipe_hebdo');
    expect(erreurs({ objectif_equipe_hebdo: '1e3' })).toHaveProperty('objectif_equipe_hebdo');
    expect(erreurs({ objectif_equipe_hebdo: '' })).toHaveProperty('objectif_equipe_hebdo');
    expect(erreurs({ objectif_equipe_hebdo: '10000000000' })).toHaveProperty('objectif_equipe_hebdo');
    expect(erreurs({ objectif_equipe_hebdo: '9999999999.99' })).toEqual({});
  });

  it('% : de 0 à 100', () => {
    expect(erreurs({ seuil_alerte_mercredi_pct: '100' })).toEqual({});
    expect(erreurs({ seuil_alerte_mercredi_pct: '0' })).toEqual({});
    expect(erreurs({ seuil_alerte_mercredi_pct: '100.01' }).seuil_alerte_mercredi_pct).toBe('Entre 0 et 100 %.');
  });

  it('jours et jours ouvrés : entier, au moins 1', () => {
    expect(erreurs({ seuil_devis_jours: '1' })).toEqual({});
    expect(erreurs({ seuil_devis_jours: '0' }).seuil_devis_jours).toBe('Nombre entier de jours, au moins 1.');
    expect(erreurs({ jours_sans_vente: '2.5' }).jours_sans_vente).toBe('Nombre entier de jours, au moins 1.');
  });

  it('heures : strictement positif', () => {
    expect(erreurs({ retard_collecte_heures: '0.5' })).toEqual({});
    expect(erreurs({ retard_collecte_heures: '0' }).retard_collecte_heures).toBe('Nombre d’heures strictement positif.');
  });

  it('secondes : positif ou nul', () => {
    expect(erreurs({ seuil_decroche_secondes: '0' })).toEqual({});
  });

  it('heure : HH:MM réelle, de 00:00 à 23:59', () => {
    expect(validerSaisies(REGLAGES, { ...saisiesDepart(), heure_brief_matin: '08:05' })).toMatchObject({ valeurs: { heure_brief_matin: 805 } });
    for (const faux of ['24:00', '9:60', '9h', '0900', '']) expect(erreurs({ heure_brief_matin: faux }), faux).toHaveProperty('heure_brief_matin');
  });

  it('date : AAAA-MM-JJ réelle', () => {
    expect(validerSaisies(REGLAGES, { ...saisiesDepart(), debut_couverture_n1: '2026-03-01' })).toMatchObject({ valeurs: { debut_couverture_n1: 20260301 } });
    for (const faux of ['2026-02-30', '2026-13-01', '01/02/2026', '']) expect(erreurs({ debut_couverture_n1: faux }), faux).toHaveProperty('debut_couverture_n1');
  });

  it('fenêtre du brief : la fin doit être après le début (égalité refusée)', () => {
    expect(erreurs({ heure_fin_brief_matin: '09:00' }).heure_fin_brief_matin).toBe('La fin de la fenêtre du brief doit être après son heure de début (9\u00a0h\u00a000).');
    expect(erreurs({ heure_brief_matin: '13:00', heure_fin_brief_matin: '15:00' })).toEqual({});
  });

  it('journée de travail : la fin doit être après le début (égalité refusée)', () => {
    const journee = [r('heure_debut_journee', '700.00', 'heure (HHMM)'), r('heure_fin_journee', '1900.00', 'heure (HHMM)')];
    const v = (debut: string, fin: string) => validerSaisies(journee, { heure_debut_journee: debut, heure_fin_journee: fin });
    expect(v('08:00', '19:30')).toEqual({ ok: true, valeurs: { heure_debut_journee: 800, heure_fin_journee: 1930 } });
    for (const fin of ['08:00', '07:59']) expect(v('08:00', fin)).toEqual({ ok: false, erreurs: { heure_fin_journee: 'La fin de la journée doit être après son début (8\u00a0h\u00a000).' } });
  });

  it('réglage d’unité inconnue ou champ absent : refus (fail-closed)', () => {
    const avecInconnu = [...REGLAGES, r('nouveau', '1.00', 'unité inconnue')];
    const v = validerSaisies(avecInconnu, { ...saisiesDepart(), nouveau: '1' });
    expect(v).toMatchObject({ ok: false, erreurs: { nouveau: 'Ce réglage n’est pas modifiable ici.' } });
    // Non envoyé (affiché en lecture seule) : il ne bloque pas les autres réglages et n'est pas modifié.
    const sansLui = validerSaisies(avecInconnu, saisiesDepart());
    expect(sansLui.ok).toBe(true);
    expect(sansLui.ok && 'nouveau' in sansLui.valeurs).toBe(false);
    const sansChamp = saisiesDepart();
    delete sansChamp.objectif_equipe_hebdo;
    expect(validerSaisies(REGLAGES, sansChamp)).toMatchObject({ ok: false, erreurs: { objectif_equipe_hebdo: 'Valeur absente.' } });
  });
});
