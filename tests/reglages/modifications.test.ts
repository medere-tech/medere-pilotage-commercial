import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { creerDepotAbsences } from '@/lib/absences/depot-absences';
import { creerDepotJournees } from '@/lib/journees/depot-journees';
import { creerDepotObjectifs } from '@/lib/objectifs/depot-objectifs';
import { afficherJournal, libelleJournal } from '@/lib/reglages/affichage';
import { creerDepotReglages } from '@/lib/reglages/depot-reglages';
import { enregistrerModifications, type Operation } from '@/lib/reglages/modifications';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { insererCommerciauxAppels } from '../aide/donnees-appels';
import { figerDate } from '../aide/horloge';
import { rpcPglite } from '../aide/rpc-pglite';

figerDate();

/*
 * Lot 9.4a : de l'écran Réglages au journal, sur les vraies migrations (PGlite), sous le rôle du serveur et par
 * le même transport que PostgREST. Données inventées.
 */
const AUTEUR = 'auteur-factice';
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const S = '\u00a0';
let base: PGlite;
const rpc = (f: string, a: Record<string, unknown>) => sousRole(base, 'service_role', () => rpcPglite(base, f, a));
const depots = () => ({ reglages: creerDepotReglages(rpc), objectifs: creerDepotObjectifs(rpc), absences: creerDepotAbsences(rpc), journees: creerDepotJournees(rpc) });
const enregistrer = (operations: unknown, d = depots()) => enregistrerModifications({ auteur: AUTEUR, operations, depots: d });
const journal = () => depots().reglages.journal(500);
const lisible = async (n: number) => (await journal()).slice(0, n).map((l) => [libelleJournal(l, []), afficherJournal(l).avant, afficherJournal(l).apres, l.auteur]);

const reglage = (cle: string, valeur: string): Operation => ({ type: 'reglage', cle, valeur });
const objectif = (commercial: string, montant: string, mois = '2027-01-01'): Operation => ({ type: 'objectif', mois, commercial, montant });
const total = (montant: string, mois = '2027-01-01'): Operation => ({ type: 'objectif_total', mois, montant });
const absence = (du: string, au: string, id: number | null = null, supprimer = false, commercial = A): Operation => ({ type: 'absence', id, commercial, du, au, supprimer });
const journee = (jour: string, libelle: string, id: number | null = null, supprimer = false): Operation => ({ type: 'journee', id, jour, libelle, supprimer });

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await base.exec('delete from objectifs_mensuels; delete from objectifs_totaux; delete from absences; delete from journees_speciales');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
/** Refus : le message de chaque champ, et pas une ligne de plus au journal. */
async function refuse(operations: Record<string, Operation>, erreurs: Record<string, unknown>) {
  const avant = (await journal()).length;
  expect(await enregistrer(operations)).toMatchObject({ statut: 'refuse', erreurs });
  expect((await journal()).length).toBe(avant);
}

describe('réglages', () => {
  it('seule la valeur envoyée change ; le journal dit quoi, avant, après et qui', async () => {
    const lire = async () => Object.fromEntries((await depots().reglages.lire()).map((r) => [r.cle, r.valeur]));
    const avant = await lire();
    expect(await enregistrer({ a: reglage('objectif_equipe_hebdo', '14 000') })).toEqual({ statut: 'enregistre', message: '1 modification enregistrée. Elle apparaît dans l’historique.', erreurs: {} });
    expect(await lire()).toEqual({ ...avant, objectif_equipe_hebdo: '14000.00' });
    expect(await lisible(1)).toEqual([['Objectif d’équipe par semaine', `13${S}000${S}€`, `14${S}000${S}€`, AUTEUR]]);
  });

  it('hors bornes : message de la maquette, rien n’est écrit, même les champs justes', async () => {
    await refuse({ d: reglage('seuil_decroche_secondes', 'abc'), o: reglage('objectif_equipe_hebdo', '15000') }, { d: 'Saisissez un nombre entre 1 et 300.' });
    expect((await enregistrer({ d: reglage('seuil_decroche_secondes', '301') })).message).toBe('Rien n’a été enregistré : corrigez la valeur signalée.');
  });

  it('fin avant le début, l’autre valeur étant celle de la base : refusé sur le champ envoyé', async () => {
    await refuse({ f: reglage('heure_fin_brief_matin', '08:30') }, { f: `La fin de l’envoi du brief doit être après son heure de début (9${S}h${S}00).` });
    await refuse({ d: reglage('heure_brief_matin', '12:00') }, { d: `La fin de l’envoi du brief doit être après son heure de début (12${S}h${S}00).` });
    expect(await enregistrer({ d: reglage('heure_brief_matin', '12:00'), f: reglage('heure_fin_brief_matin', '14:00') })).toMatchObject({ statut: 'enregistre' });
    expect(await enregistrer({ d: reglage('heure_brief_matin', '09:00'), f: reglage('heure_fin_brief_matin', '12:00') })).toMatchObject({ statut: 'enregistre' });
  });

  it('réglage inconnu ou valeur inchangée', async () => {
    await refuse({ x: reglage('inconnu', '1') }, { x: 'Réglage inconnu : rechargez la page.' });
    const avant = (await journal()).length;
    expect(await enregistrer({ x: reglage('seuil_devis_jours', '7,0') })).toMatchObject({ statut: 'enregistre', message: 'Aucun changement à enregistrer.' });
    expect((await journal()).length).toBe(avant);
  });
});

describe('objectifs mensuels', () => {
  const montants = async (mois: string) => (await depots().objectifs.lister(mois)).map((o) => o.montant);

  it('deux mois à la fois, puis montant vidé : retiré, journalisé', async () => {
    expect(await enregistrer({ a: objectif(A, '8 000'), b: objectif(B, '700,50'), c: objectif(A, '900', '2026-12-01') })).toMatchObject({ message: '3 modifications enregistrées. Elles apparaissent dans l’historique.' });
    expect(await montants('2027-01-01')).toEqual(['8000.00', '700.50', null]);
    expect(await montants('2026-12-01')).toEqual(['900.00', null, null]);
    expect(await enregistrer({ a: objectif(A, '') })).toMatchObject({ statut: 'enregistre' });
    expect(await montants('2027-01-01')).toEqual([null, '700.50', null]);
    expect(await lisible(2)).toEqual([
      ['Objectif de janvier 2027, Commercial A', `8${S}000${S}€`, 'aucun', AUTEUR],
      ['Objectif de décembre, Commercial A', 'aucun', `900${S}€`, AUTEUR],
    ]);
  });

  it.each([['zéro', '0'], ['négatif', '-5'], ['texte', 'abc'], ['trop grand', '1000001'], ['trois décimales', '1,234']])('%s : refusé', async (_cas, montant) => {
    await refuse({ a: objectif(A, '900'), b: objectif(B, montant) }, { b: expect.stringMatching(/^Saisissez un nombre entre 1 et 1\s000\s000/) });
    expect(await montants('2027-01-01')).toEqual([null, null, null]);
  });

  it('personne hors de l’équipe : refusée', async () => {
    await refuse({ a: objectif('recCOMMERCIALF01', '900') }, { a: 'Personne introuvable dans l’équipe : rechargez la page.' });
  });
});

describe('objectif mensuel total (lot 9.9)', () => {
  const totaux = () => depots().objectifs.totaux('2026-12-01');

  it('un montant par mois, avec les objectifs personnels, en un seul envoi ; une ligne d’historique chacun', async () => {
    expect(await enregistrer({ a: total('90 000'), b: total('80000,50', '2026-12-01'), c: objectif(A, '900') })).toMatchObject({ message: '3 modifications enregistrées. Elles apparaissent dans l’historique.' });
    expect(await totaux()).toEqual({ '2026-12-01': '80000.50', '2027-01-01': '90000.00' });
    expect(await enregistrer({ a: total('') })).toMatchObject({ message: '1 modification enregistrée. Elle apparaît dans l’historique.' });
    expect(await totaux()).toEqual({ '2026-12-01': '80000.50' });
    expect(await enregistrer({ a: total('80 000,5', '2026-12-01') })).toMatchObject({ message: 'Aucun changement à enregistrer.' });
    expect(await lisible(1)).toEqual([['Objectif mensuel total de janvier 2027', `90${S}000${S}€`, 'aucun', AUTEUR]]);
  });

  it.each([['zéro', '0'], ['négatif', '-5'], ['texte', 'abc'], ['trop grand', '1000001'], ['trois décimales', '1,234']])('%s : refusé, et rien d’autre n’est écrit', async (_cas, montant) => {
    await refuse({ a: objectif(A, '900'), b: total(montant) }, { b: expect.stringMatching(/^Saisissez un nombre entre 1 et 1\s000\s000/) });
    expect(await totaux()).toEqual({});
  });
});

describe('absences', () => {
  it('ajout, modification, suppression : journalisés, retour au jour ouvré suivant', async () => {
    await enregistrer({ a: absence('2026-12-21', '2026-12-24') });
    const [x] = await depots().absences.lister();
    expect(x).toMatchObject({ commercialRecordId: A, nom: 'Commercial A', du: '2026-12-21', au: '2026-12-24', retour: '2026-12-28' });
    await enregistrer({ a: absence('2026-12-22', '2026-12-24', x!.id) });
    await enregistrer({ a: absence('2026-12-22', '2026-12-24', x!.id, true) });
    expect(await depots().absences.lister()).toEqual([]);
    expect((await lisible(3)).map((l) => l.slice(0, 3))).toEqual([
      ['Absence, Commercial A', 'du mardi 22/12 au jeudi 24/12', 'aucune'],
      ['Absence, Commercial A', 'du lundi 21/12 au jeudi 24/12', 'du mardi 22/12 au jeudi 24/12'],
      ['Absence, Commercial A', 'aucune', 'du lundi 21/12 au jeudi 24/12'],
    ]);
  });

  it('chevauchement, avec la base ou entre deux ajouts du même envoi : refusé', async () => {
    await enregistrer({ a: absence('2026-12-21', '2026-12-24') });
    await refuse({ b: absence('2026-12-24', '2026-12-29') }, { b: 'Chevauche l’absence du lundi 21/12 au jeudi 24/12 de ce commercial.' });
    await refuse({ b: absence('2027-01-04', '2027-01-08'), c: absence('2027-01-08', '2027-01-09') }, { c: expect.stringContaining('Chevauche') });
  });

  it('remplacer une absence par une autre aux mêmes dates, en un seul envoi : accepté', async () => {
    await enregistrer({ a: absence('2026-12-21', '2026-12-24') });
    const [x] = await depots().absences.lister();
    expect(await enregistrer({ n: absence('2026-12-22', '2026-12-23'), s: absence('', '', x!.id, true) })).toMatchObject({ statut: 'enregistre' });
    expect((await depots().absences.lister()).map((y) => y.du)).toEqual(['2026-12-22']);
  });

  it('dates fausses, commercial inconnu ou absence disparue : refusés', async () => {
    await refuse({ a: absence('2026-12-24', '2026-12-21') }, { a: expect.stringContaining('fin') });
    await refuse({ a: absence('2026-02-30', '2026-12-21') }, { a: expect.stringContaining('Date attendue') });
    await refuse({ a: absence('2026-12-21', '2026-12-21', null, false, 'recINCONNU000001') }, { a: 'Choisissez un commercial de la liste.' });
    await refuse({ a: absence('2026-12-21', '2026-12-21', 9999) }, { a: 'Absence introuvable : rechargez la page.' });
    await refuse({ a: absence('', '', 9999, true) }, { a: 'Absence introuvable : rechargez la page.' });
  });
});

describe('journées spéciales', () => {
  it('ajout (libellé rogné), modification le même jour, suppression', async () => {
    await enregistrer({ a: journee('2026-12-17', '  Séminaire d’équipe ') });
    const [j] = await depots().journees.lister();
    expect(j).toMatchObject({ jour: '2026-12-17', libelle: 'Séminaire d’équipe' });
    await enregistrer({ a: journee('2026-12-17', 'Salon', j!.id) });
    await enregistrer({ a: journee('', '', j!.id, true) });
    expect(await depots().journees.lister()).toEqual([]);
    expect((await lisible(3)).map((l) => l.slice(0, 3))).toEqual([
      ['Journée spéciale', 'jeudi 17/12, Salon', 'aucune'],
      ['Journée spéciale', 'jeudi 17/12, Séminaire d’équipe', 'jeudi 17/12, Salon'],
      ['Journée spéciale', 'aucune', 'jeudi 17/12, Séminaire d’équipe'],
    ]);
  });

  it('même date deux fois, date fausse, libellé vide ou trop long, journée disparue : refusés', async () => {
    await refuse({ a: journee('2026-12-17', 'Un'), b: journee('2026-12-17', 'Deux') }, { b: 'Une journée spéciale existe déjà le jeudi 17/12.' });
    await refuse({ a: journee('2026-02-30', 'Un') }, { a: 'Date attendue (jour, mois, année).' });
    for (const libelle of ['  ', 'x'.repeat(101)]) await refuse({ a: journee('2026-12-17', libelle) }, { a: 'Libellé attendu, 100 caractères au plus.' });
    await refuse({ a: journee('2026-12-17', 'Un', 9999) }, { a: 'Journée introuvable : rechargez la page.' });
  });
});

describe('ce que le navigateur envoie n’est jamais cru sur parole', () => {
  it.each([
    ['rien', null],
    ['une liste', []],
    ['un type inconnu', { a: { type: 'sql' } }],
    ['une valeur qui n’est pas un texte', { a: { type: 'reglage', cle: 'seuil_devis_jours', valeur: 9 } }],
    ['un mois illisible', { a: { type: 'objectif', mois: '2027-13-01', commercial: A, montant: '1' } }],
    ['un mois total illisible', { a: { type: 'objectif_total', mois: '2027-01-15', montant: '1' } }],
    ['un identifiant qui n’est pas un nombre', { a: { ...absence('2026-12-21', '2026-12-21'), id: '1' } }],
    ['trop de modifications', Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`k${i}`, reglage('seuil_devis_jours', '9')]))],
  ])('%s : refusé sans lire ni écrire', async (_cas, operations) => {
    const interdits = { reglages: null, objectifs: null, absences: null, journees: null } as unknown as ReturnType<typeof depots>;
    expect(await enregistrer(operations, interdits)).toEqual({ statut: 'refuse', message: 'Saisie illisible, rien n’a été modifié : rechargez la page.', erreurs: {} });
  });

  it('la base refuse ou ne répond pas : mots simples à l’écran, détail dans les journaux du serveur', async () => {
    const d = depots();
    const panne = { ...d, reglages: { ...d.reglages, enregistrer: async () => Promise.reject(new Error('violates check constraint "reglages_pct_check"')) } };
    expect(await enregistrer({ a: reglage('seuil_devis_jours', '9') }, panne)).toEqual({ statut: 'refuse', message: 'La base n’a pas accepté l’enregistrement, rien n’a été modifié. Réessayez.', erreurs: {} });
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('reglages_pct_check');
  });
});
