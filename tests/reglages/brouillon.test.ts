import { describe, expect, it } from 'vitest';

import { absencesAffichees, entreeAbsence, entreeObjectif, entreeObjectifTotal, entreeReglage, modifications, montantTotalAffiche, phrase, reprendre, saisieMontant, totalObjectifs, type Brouillon } from '@/lib/reglages/brouillon';
import type { Reglage } from '@/lib/reglages/validation';

import { figerDate } from '../aide/horloge';

figerDate();

/* Lot 9.4a : ce que la barre « modification non enregistrée » annonce, avant toute écriture. Données inventées. */
const S = '\u00a0';
const DECEMBRE = '2026-12-01';
const JANVIER = '2027-01-01';
const seuil: Reglage = { cle: 'seuil_decroche_secondes', valeur: '30.00', unite: 'secondes', libelle: 'x', modifieLe: '' };
const heure: Reglage = { cle: 'heure_brief_matin', valeur: '900.00', unite: 'heure (HHMM)', libelle: 'x', modifieLe: '' };
const o = (id: string, nom: string, montant: string | null) => ({ commercialRecordId: id, nom, montant });

describe('une modification annoncée', () => {
  it('objectif, réglage, heure, absence : avant et après, en clair', () => {
    expect(phrase(entreeObjectif(DECEMBRE, o('a', 'Karim Factice', '7000.00'), '6 500', 'Karim'))).toBe(`Objectif de décembre, Karim : 7${S}000${S}€ devient 6${S}500${S}€.`);
    expect(phrase(entreeObjectif(JANVIER, o('a', 'Karim Factice', null), '6500,5', 'Karim'))).toBe(`Objectif de janvier 2027, Karim : aucun devient 6${S}500,50${S}€.`);
    expect(phrase(entreeObjectif('2027-04-01', o('a', 'Karim Factice', '1.00'), '', 'Karim'))).toBe(`Objectif d’avril 2027, Karim : 1${S}€ devient aucun.`);
    expect(phrase(entreeReglage(seuil, '45'))).toBe('Durée minimale d’un appel décroché : 30 secondes devient 45 secondes.');
    expect(phrase(entreeReglage(heure, '08:45'))).toBe(`Heure du brief du matin : 9${S}h${S}00 devient 8${S}h${S}45.`);
    expect(phrase(entreeReglage(seuil, 'abc'))).toBe('Durée minimale d’un appel décroché : 30 secondes devient « abc ».');
    expect(phrase(entreeReglage(seuil, ' '))).toBe('Durée minimale d’un appel décroché : 30 secondes devient vide.');
    expect(phrase(entreeAbsence({ id: null, commercialRecordId: 'a', nom: 'Karim', du: '2026-12-21', au: '2026-12-24' }, null))).toBe('Absence, Karim : aucune devient du lundi 21/12 au jeudi 24/12.');
  });

  it('valeur remise comme avant : plus rien à enregistrer, mais la saisie est gardée telle quelle', () => {
    const b: Brouillon = { a: entreeReglage(seuil, '30,0'), b: entreeObjectif(DECEMBRE, o('a', 'K', '7000.00'), '7 000,', 'K'), c: entreeObjectif(DECEMBRE, o('b', 'L', null), ' ', 'L') };
    expect(modifications(b).map(([cle]) => cle)).toEqual(['b']); // « 7 000, » n'est pas encore un nombre
    expect(b.a!.operation).toMatchObject({ valeur: '30,0' });
  });
});

describe('« Reprendre ces objectifs »', () => {
  const decembre = [o('a', 'Karim', '7000.00'), o('b', 'Léa', '5000.00'), o('c', 'Inès', null)];
  const janvier = [o('a', 'Karim', '7000.00'), o('b', 'Léa', '4000.00'), o('c', 'Inès', '900.00')];

  it('reprend les montants affichés, saisie en cours comprise ; ne touche ni aux montants égaux ni aux vides', () => {
    const b: Brouillon = { [`objectif:${DECEMBRE}:a`]: entreeObjectif(DECEMBRE, decembre[0]!, '6 500', 'Karim') };
    const apres = reprendre(b, DECEMBRE, decembre, JANVIER, janvier, (n) => n);
    expect(modifications(apres).map(([, e]) => phrase(e))).toEqual([
      `Objectif de décembre, Karim : 7${S}000${S}€ devient 6${S}500${S}€.`,
      `Objectif de janvier 2027, Karim : 7${S}000${S}€ devient 6${S}500${S}€.`,
      `Objectif de janvier 2027, Léa : 4${S}000${S}€ devient 5${S}000${S}€.`,
    ]);
    expect(Object.keys(b)).toHaveLength(1); // le brouillon de départ n'est pas modifié
  });
});

describe('objectif mensuel total (lot 9.9)', () => {
  it('annoncé comme les autres', () => {
    expect(phrase(entreeObjectifTotal(DECEMBRE, null, '90 000'))).toBe(`Objectif mensuel total de décembre : aucun devient 90${S}000${S}€.`);
    expect(entreeObjectifTotal(DECEMBRE, '90000.00', '90 000,0').change).toBe(false);
    expect(entreeObjectifTotal(DECEMBRE, '90000.00', '').change).toBe(true);
  });

  it('« Reprendre ces objectifs » reprend aussi le total affiché, saisie en cours comprise ; vide : rien n’est effacé', () => {
    const totaux = { [DECEMBRE]: '80000.00', [JANVIER]: '70000.00' };
    const suite = (b: Brouillon, t: Record<string, string>) => modifications(reprendre(b, DECEMBRE, [], JANVIER, [], (n) => n, t)).map(([, e]) => phrase(e));
    expect(suite({}, totaux)).toEqual([`Objectif mensuel total de janvier 2027 : 70${S}000${S}€ devient 80${S}000${S}€.`]);
    const b: Brouillon = { [`objectif_total:${DECEMBRE}`]: entreeObjectifTotal(DECEMBRE, '80000.00', '85 000') };
    expect(montantTotalAffiche(b, DECEMBRE, totaux)).toBe('85 000');
    expect(suite(b, totaux).at(-1)).toBe(`Objectif mensuel total de janvier 2027 : 70${S}000${S}€ devient 85${S}000${S}€.`);
    expect(suite({}, { [JANVIER]: '70000.00' })).toEqual([]);
  });
});

describe('total et champs', () => {
  it('total : au centime, seulement quand tout le monde a un montant lisible', () => {
    expect(totalObjectifs(['8 800', '0,10', '0,20'])).toEqual({ total: '8800.30', nbSaisis: 3 });
    expect(totalObjectifs(['8 800', '', 'abc'])).toEqual({ total: null, nbSaisis: 1 });
    expect(totalObjectifs([])).toEqual({ total: null, nbSaisis: 0 });
  });

  it('montant du champ : écrit comme dans la maquette', () => {
    expect([saisieMontant('8800.00'), saisieMontant('8500.50'), saisieMontant(null)]).toEqual([`8${S}800`, `8${S}500,50`, '']);
  });
});

describe('absences affichées', () => {
  it('ajout, modification et suppression en attente sont visibles avant l’enregistrement', () => {
    const base = [
      { id: 1, commercialRecordId: 'a', nom: 'Karim', du: '2026-12-21', au: '2026-12-24' },
      { id: 2, commercialRecordId: 'b', nom: 'Léa', du: '2026-12-01', au: '2026-12-02' },
    ];
    const b: Brouillon = {
      'absence:1': entreeAbsence({ ...base[0]!, au: '2026-12-23' }, base[0]!),
      'absence:2': entreeAbsence(base[1]!, base[1]!, true),
      'absence:nouvelle:1': entreeAbsence({ id: null, commercialRecordId: 'a', nom: 'Karim', du: '2027-01-04', au: '2027-01-05' }, null),
    };
    expect(absencesAffichees(base, b).map((x) => [x.cle, x.du, x.au, x.attente])).toEqual([
      ['absence:nouvelle:1', '2027-01-04', '2027-01-05', 'ajout'],
      ['absence:1', '2026-12-21', '2026-12-23', 'modification'],
      ['absence:2', '2026-12-01', '2026-12-02', 'suppression'],
    ]);
  });
});
