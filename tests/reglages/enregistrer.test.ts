import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { creerDepotReglages } from '@/lib/reglages/depot-reglages';
import { enregistrerReglages } from '@/lib/reglages/enregistrer';
import { valeurFormulaire } from '@/lib/reglages/validation';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { rpcPglite } from '../aide/rpc-pglite';

/*
 * Lot 7 : du formulaire au journal, sur la vraie migration (PGlite), sous le rôle du
 * serveur (service_role) et par le même transport que PostgREST (rpcPglite).
 */
const AUTEUR = 'auteur-factice';
let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
});

afterAll(async () => {
  await base.close();
});

function depot() {
  return creerDepotReglages((fonction, args) => sousRole(base, 'service_role', () => rpcPglite(base, fonction, args)));
}

async function saisiesActuelles(): Promise<Record<string, string>> {
  return Object.fromEntries((await depot().lire()).map((r) => [r.cle, valeurFormulaire(r)]));
}

describe('enregistrerReglages', () => {
  it('modification valide : enregistrée et journalisée (qui, réglage, ancienne et nouvelle valeur)', async () => {
    const etat = await enregistrerReglages({ auteur: AUTEUR, saisies: { ...(await saisiesActuelles()), objectif_equipe_hebdo: '14000' }, depot: depot() });
    expect(etat).toMatchObject({ statut: 'enregistre', message: '1 réglage enregistré.' });
    const journal = await depot().journal(10);
    expect(journal[0]).toMatchObject({ cle: 'objectif_equipe_hebdo', ancienneValeur: '13000.00', nouvelleValeur: '14000.00', auteur: AUTEUR, unite: 'euros' });
    expect((await depot().lire()).find((r) => r.cle === 'objectif_equipe_hebdo')?.valeur).toBe('14000.00');
  });

  it('valeur hors bornes : refusée avec un message clair, rien n’est écrit ni journalisé', async () => {
    const avant = (await depot().journal(100)).length;
    const etat = await enregistrerReglages({ auteur: AUTEUR, saisies: { ...(await saisiesActuelles()), seuil_alerte_mercredi_pct: '150', objectif_equipe_hebdo: '15000' }, depot: depot() });
    expect(etat).toMatchObject({ statut: 'refuse', erreurs: { seuil_alerte_mercredi_pct: 'Entre 0 et 100 %.' } });
    expect(etat.message).toBe('Rien n’a été enregistré : corrigez la valeur signalée.');
    expect((await depot().journal(100)).length).toBe(avant);
    expect((await depot().lire()).find((r) => r.cle === 'objectif_equipe_hebdo')?.valeur).toBe('14000.00');
  });

  it('réglages du lot 9.1 : affichés, modifiables, et la fin de journée reste après le début', async () => {
    const cles = (await depot().lire()).map((r) => r.cle);
    for (const cle of ['heure_debut_journee', 'heure_fin_journee', 'seuil_hausse_ca_pct', 'seuil_devis_archive_jours']) expect(cles).toContain(cle);
    // Lot 9.2b : les quatre seuils des pages Semaine et Mois et de l’alerte de mi-mois.
    for (const cle of ['seuil_mi_mois_pct', 'seuil_statut_retard_pct', 'seuil_ecart_net_pct', 'seuil_jour_decroche_pct']) expect(cles).toContain(cle);
    const saisies = await saisiesActuelles();
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies: { ...saisies, heure_debut_journee: '20:00' }, depot: depot() })).toMatchObject({ statut: 'refuse', erreurs: { heure_fin_journee: expect.stringContaining('après son début') } });
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies: { ...saisies, heure_debut_journee: '20:00', heure_fin_journee: '21:00', seuil_devis_archive_jours: '60' }, depot: depot() })).toMatchObject({ statut: 'enregistre', message: '3 réglages enregistrés.' });
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies, depot: depot() })).toMatchObject({ statut: 'enregistre' });
    const seuils = { seuil_mi_mois_pct: '45', seuil_statut_retard_pct: '80', seuil_ecart_net_pct: '25', seuil_jour_decroche_pct: '60' };
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies: { ...saisies, ...seuils }, depot: depot() })).toMatchObject({ statut: 'enregistre', message: '4 réglages enregistrés.' });
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies: { ...saisies, seuil_mi_mois_pct: '101' }, depot: depot() })).toMatchObject({ statut: 'refuse' });
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies, depot: depot() })).toMatchObject({ statut: 'enregistre' });
  });

  it('minimums de « Où ça décroche » : affichés, modifiables, entiers et d’au moins 1', async () => {
    const saisies = await saisiesActuelles();
    expect(saisies).toMatchObject({ min_contacts_ecart_net: '30', min_devis_ecart_net: '5' });
    for (const faux of ['0', '2,5', '-3']) {
      expect(await enregistrerReglages({ auteur: AUTEUR, saisies: { ...saisies, min_devis_ecart_net: faux }, depot: depot() }), faux).toMatchObject({ statut: 'refuse', erreurs: { min_devis_ecart_net: expect.any(String) } });
    }
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies: { ...saisies, min_contacts_ecart_net: '40', min_devis_ecart_net: '1' }, depot: depot() })).toMatchObject({ statut: 'enregistre', message: '2 réglages enregistrés.' });
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies, depot: depot() })).toMatchObject({ statut: 'enregistre' });
  });

  it('aucune valeur changée : rien n’est écrit', async () => {
    const avant = (await depot().journal(100)).length;
    expect(await enregistrerReglages({ auteur: AUTEUR, saisies: await saisiesActuelles(), depot: depot() })).toMatchObject({ statut: 'inchange' });
    expect((await depot().journal(100)).length).toBe(avant);
  });

  it('refus de la base (contrainte) : message clair, saisies rendues, erreur journalisée avec son contexte', async () => {
    const journal = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refus = { ...depot(), modifier: async () => { throw new Error('new row for relation "reglages" violates check constraint "reglages_pct_check"'); } };
    const saisies = { ...(await saisiesActuelles()), seuil_alerte_mercredi_pct: '60' };
    const etat = await enregistrerReglages({ auteur: AUTEUR, saisies, depot: refus });
    expect(etat).toMatchObject({ statut: 'refuse', saisies });
    expect(etat.message).toContain('La base a refusé');
    expect(journal.mock.calls.flat().join(' ')).toContain('reglages_pct_check');
    journal.mockRestore();
  });

  it('le journal affiché ne se modifie pas : aucune fonction d’écriture du journal n’est exposée', () => {
    expect(Object.keys(depot()).sort()).toEqual(['journal', 'lire', 'modifier']);
  });
});
