import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { creerDepotObjectifs, type DepotObjectifs } from '@/lib/objectifs/depot-objectifs';
import { enregistrerObjectifs, supprimerObjectif } from '@/lib/objectifs/enregistrer';
import { moisDemande } from '@/lib/objectifs/validation';
import { afficherJournal } from '@/lib/reglages/affichage';
import { creerDepotReglages } from '@/lib/reglages/depot-reglages';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { insererCommerciauxAppels } from '../aide/donnees-appels';
import { figerDate } from '../aide/horloge';
import { rpcPglite } from '../aide/rpc-pglite';

figerDate();

/* Lot 9.2b (C35) : objectifs mensuels, de la saisie au journal, sur les vraies migrations et sous le rôle du serveur. */
const AUTEUR = 'auteur-factice';
const A = 'recCOMMERCIALA01';
const B = 'recCOMMERCIALB01';
const S = '\u00a0';
let base: PGlite;
const rpc = (f: string, a: Record<string, unknown>) => sousRole(base, 'service_role', () => rpcPglite(base, f, a));
const depot = () => creerDepotObjectifs(rpc);
const montants = async (mois = '2027-01-01') => Object.fromEntries((await depot().lister(mois)).map((o) => [o.nom, o.montant]));
const journal = async () => (await creerDepotReglages(rpc).journal(100)).filter((l) => l.objet === 'objectif');
const saisir = (saisies: Record<string, string>, d: DepotObjectifs = depot()) => enregistrerObjectifs({ auteur: AUTEUR, saisies: { mois: '2027-01', ...saisies }, depot: d });

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
});
afterAll(async () => {
  await base.close();
});
beforeEach(async () => {
  await base.exec('delete from objectifs_mensuels');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('objectifs mensuels', () => {
  it('ajout, modification, suppression : enregistrés pour le bon mois et journalisés', async () => {
    expect(await saisir({ [`montant:${A}`]: '8 000', [`montant:${B}`]: '' })).toMatchObject({ statut: 'enregistre', message: '1 objectif enregistré.' });
    expect(await montants()).toEqual({ 'Commercial A': '8000.00', 'Commercial B': null, 'Commercial C': null });
    expect(await montants('2026-12-01')).toEqual({ 'Commercial A': null, 'Commercial B': null, 'Commercial C': null });
    expect(await saisir({ [`montant:${A}`]: '8500,50', [`montant:${B}`]: '700' })).toMatchObject({ message: '2 objectifs enregistrés.' });
    expect(await supprimerObjectif({ auteur: AUTEUR, saisies: { mois: '2027-01', commercial: A }, depot: depot() })).toMatchObject({ statut: 'enregistre', message: 'Objectif supprimé : Commercial A.' });
    expect(await montants()).toEqual({ 'Commercial A': null, 'Commercial B': '700.00', 'Commercial C': null });
    const lignes = (await journal()).filter((l) => l.libelle.endsWith('Commercial A'));
    expect(lignes.map((l) => [l.action, afficherJournal(l).avant, afficherJournal(l).apres, l.auteur])).toEqual([
      ['suppression', `janvier 2027 : 8${S}500,50\u00a0€`, 'aucun', AUTEUR],
      ['modification', `janvier 2027 : 8${S}000,00\u00a0€`, `janvier 2027 : 8${S}500,50\u00a0€`, AUTEUR],
      ['ajout', 'aucun', `janvier 2027 : 8${S}000,00\u00a0€`, AUTEUR],
    ]);
  });

  it('montant inchangé : aucune écriture, aucune ligne au journal', async () => {
    await saisir({ [`montant:${A}`]: '8000' });
    const avant = (await journal()).length;
    expect(await saisir({ [`montant:${A}`]: '8 000,00', [`montant:${B}`]: ' ' })).toMatchObject({ statut: 'enregistre', message: 'Aucun changement à enregistrer.' });
    expect((await journal()).length).toBe(avant);
  });

  it.each([['zéro', '0'], ['négatif', '-5'], ['texte', 'abc'], ['trois décimales', '1,234']])('%s : tout est refusé, les saisies sont rendues', async (_cas, valeur) => {
    const etat = await saisir({ [`montant:${A}`]: '900', [`montant:${B}`]: valeur });
    expect(etat).toMatchObject({ statut: 'refuse', erreurs: { [`montant:${B}`]: expect.stringContaining('Commercial B : montant plus grand que 0') }, saisies: { [`montant:${B}`]: valeur } });
    expect(await montants()).toEqual({ 'Commercial A': null, 'Commercial B': null, 'Commercial C': null });
  });

  it('champ vidé : jamais une suppression silencieuse', async () => {
    await saisir({ [`montant:${A}`]: '8000' });
    expect(await saisir({ [`montant:${A}`]: '' })).toMatchObject({ statut: 'refuse', erreurs: { [`montant:${A}`]: expect.stringContaining('utilisez « Supprimer »') } });
    expect((await montants())['Commercial A']).toBe('8000.00');
  });

  it('refus de la base en cours de route : ce qui est enregistré est dit, avec la personne refusée', async () => {
    const reel = depot();
    const etat = await saisir({ [`montant:${A}`]: '800', [`montant:${B}`]: '900' }, { ...reel, enregistrer: (a, c, m, v) => (c === B ? Promise.reject(new Error('refus simulé')) : reel.enregistrer(a, c, m, v)) });
    expect(etat).toMatchObject({ statut: 'refuse', message: '1 objectif enregistré sur 2. La base a refusé celui de Commercial B : enregistrez à nouveau.' });
    expect(await montants()).toMatchObject({ 'Commercial A': '800.00', 'Commercial B': null });
  });

  it('mois illisible, personne inconnue ou sans objectif : refusés', async () => {
    expect(await saisir({ mois: '2027-13', [`montant:${A}`]: '1' })).toMatchObject({ statut: 'refuse', erreurs: { mois: expect.any(String) } });
    for (const commercial of ['recINCONNU000001', A]) {
      expect(await supprimerObjectif({ auteur: AUTEUR, saisies: { mois: '2027-01', commercial }, depot: depot() })).toMatchObject({ statut: 'refuse', erreurs: { commercial: expect.any(String) } });
    }
    expect([moisDemande('2026-12'), moisDemande('2026-1'), moisDemande('2026-12-01'), moisDemande(undefined)]).toEqual(['2026-12-01', null, null, null]);
  });

  it('total de l’équipe : seulement quand tout le monde a un objectif', async () => {
    await saisir({ [`montant:${A}`]: '800' });
    expect(await depot().total('2027-01-01')).toEqual({ objectif: null, nbSaisis: 1, nbPersonnes: 3 });
    await saisir({ [`montant:${B}`]: '900', 'montant:recCOMMERCIALC01': '100' });
    expect(await depot().total('2027-01-01')).toEqual({ objectif: '1800.00', nbSaisis: 3, nbPersonnes: 3 });
  });
});
