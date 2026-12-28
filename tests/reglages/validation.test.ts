import { describe, expect, it } from 'vitest';

import { champDuReglage, convertir, lireNombre, validerReglages, valeurFormulaire, type Reglage } from '@/lib/reglages/validation';

/* Lots 7 et 9.4a : type de chaque champ, bornes de chaque réglage et message de la maquette. */
const S = '\u00a0';
const r = (cle: string, valeur: string, unite: string): Reglage => ({ cle, valeur, unite, libelle: `Libellé de ${cle}`, modifieLe: '2026-12-16T09:00:00Z' });
const HEURE = 'heure (HHMM)';
const erreur = (cle: string, unite: string, saisie: string) => validerReglages([r(cle, '1.00', unite)], { [cle]: saisie }).erreurs[cle];

describe('type de champ à l’écran', () => {
  it('nombre avec son unité, heure, date ; unité inconnue : lecture seule', () => {
    expect(champDuReglage({ unite: 'euros' })).toEqual({ type: 'number', suffixe: '€' });
    expect(champDuReglage({ unite: 'jours ouvrés' })).toEqual({ type: 'number', suffixe: 'jours ouvrés' });
    expect(champDuReglage({ unite: HEURE })).toEqual({ type: 'time' });
    expect(champDuReglage({ unite: 'date (AAAAMMJJ)' })).toEqual({ type: 'date' });
    expect(champDuReglage({ unite: 'unité inconnue' })).toBeNull();
  });

  it('valeur du champ : heure HH:MM, date AAAA-MM-JJ, nombre sans zéros inutiles', () => {
    expect(valeurFormulaire({ valeur: '900.00', unite: HEURE })).toBe('09:00');
    expect(valeurFormulaire({ valeur: '5.00', unite: HEURE })).toBe('00:05');
    expect(valeurFormulaire({ valeur: '20260201.00', unite: 'date (AAAAMMJJ)' })).toBe('2026-02-01');
    expect(valeurFormulaire({ valeur: '5.50', unite: '%' })).toBe('5.5');
  });
});

describe('lecture d’une saisie', () => {
  it('nombres : espaces et virgule acceptés ; ni signe, ni exposant, ni troisième décimale', () => {
    expect([lireNombre(`13${S}000,5`), lireNombre('13 000'), lireNombre('0')]).toEqual([13000.5, 13000, 0]);
    for (const faux of ['', '-1', '1.234', '1e3', 'abc', '10000000000000']) expect(lireNombre(faux), faux).toBeNull();
  });

  it('heures et dates réelles seulement', () => {
    expect(convertir(HEURE, '08:05')).toBe(805);
    for (const faux of ['24:00', '9:60', '9h', '0900', '']) expect(convertir(HEURE, faux), faux).toBeNull();
    expect(convertir('date (AAAAMMJJ)', '2026-03-01')).toBe(20260301);
    for (const faux of ['2026-02-30', '2026-13-01', '1026-01-01', '01/02/2026', '']) expect(convertir('date (AAAAMMJJ)', faux), faux).toBeNull();
  });
});

describe('bornes', () => {
  it.each([
    ['seuil_decroche_secondes', 'secondes', '1', '300', '0', '300,01', 'Saisissez un nombre entre 1 et 300.'],
    ['objectif_equipe_hebdo', 'euros', '1', '1 000 000', '0', '1 000 000,01', `Saisissez un nombre entre 1 et 1${S}000${S}000.`],
    ['seuil_mi_mois_pct', '%', '1', '100', '0,5', '101', 'Saisissez un nombre entre 1 et 100.'],
    ['retard_collecte_heures', 'heures', '1', '72', '0', '73', 'Saisissez un nombre entre 1 et 72.'],
    ['seuil_devis_jours', 'jours', '1', '365', '0', '7,5', 'Saisissez un nombre entier entre 1 et 365.'],
    ['jours_sans_vente', 'jours ouvrés', '1', '30', '0', '31', 'Saisissez un nombre entier entre 1 et 30.'],
    ['jours_min_moyenne_activite', 'jours ouvrés', '1', '20', '0', '21', 'Saisissez un nombre entier entre 1 et 20.'],
    ['min_contacts_ecart_net', 'contacts', '1', '1000', '0', '1001', `Saisissez un nombre entier entre 1 et 1${S}000.`],
    ['min_devis_ecart_net', 'devis', '1', '100', '0', '101', 'Saisissez un nombre entier entre 1 et 100.'],
  ])('%s', (cle, unite, min, max, sous, sur, message) => {
    expect([erreur(cle, unite, min), erreur(cle, unite, max)]).toEqual([undefined, undefined]);
    for (const faux of [sous, sur, '', 'abc']) expect(erreur(cle, unite, faux), faux).toBe(message);
  });

  it('heure et date illisibles, unité inconnue', () => {
    expect(erreur('h', HEURE, '')).toBe(`Saisissez une heure entre 0${S}h${S}00 et 23${S}h${S}59.`);
    expect(erreur('d', 'date (AAAAMMJJ)', '2026-02-30')).toBe('Date attendue (jour, mois, année).');
    expect(erreur('x', 'unité inconnue', '1')).toBe('Ce réglage n’est pas modifiable ici.');
  });

  it('journée de travail : la fin après le début, égalité refusée', () => {
    const journee = [r('heure_debut_journee', '700.00', HEURE), r('heure_fin_journee', '1900.00', HEURE)];
    expect(validerReglages(journee, { heure_debut_journee: '08:00', heure_fin_journee: '19:30' })).toEqual({ valeurs: { heure_debut_journee: 800, heure_fin_journee: 1930 }, erreurs: {} });
    for (const fin of ['07:00', '06:59']) expect(validerReglages(journee, { heure_fin_journee: fin }).erreurs).toEqual({ heure_fin_journee: `La fin de la journée doit être après son début (7${S}h${S}00).` });
  });
});
