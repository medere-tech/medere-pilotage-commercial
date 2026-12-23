import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { creerDepotJournees } from '@/lib/journees/depot-journees';
import { ajouterJournee, modifierJournee, supprimerJournee } from '@/lib/journees/enregistrer';
import { afficherJournal } from '@/lib/reglages/affichage';
import { creerDepotReglages } from '@/lib/reglages/depot-reglages';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { figerDate } from '../aide/horloge';
import { rpcPglite } from '../aide/rpc-pglite';

figerDate();

/* Lot 9.1b (C34) : journées spéciales, de l'écran au journal, sur les vraies migrations et sous le rôle du serveur. */
const AUTEUR = 'auteur-factice';
let base: PGlite;
beforeAll(async () => {
  base = await creerBaseMigree();
});
afterAll(async () => {
  await base.close();
});
const rpc = (f: string, a: Record<string, unknown>) => sousRole(base, 'service_role', () => rpcPglite(base, f, a));
const depot = () => creerDepotJournees(rpc);
const ajouter = (jour: string, libelle: string) => ajouterJournee({ auteur: AUTEUR, saisies: { jour, libelle }, depot: depot() });

describe('journées spéciales', () => {
  it('ajout : libellé rogné, enregistré et journalisé avec l’auteur', async () => {
    expect(await ajouter('2026-12-17', '  Séminaire d’équipe ')).toMatchObject({ statut: 'enregistre', message: 'Journée spéciale enregistrée.' });
    expect(await depot().lister()).toEqual([{ id: expect.any(Number), jour: '2026-12-17', libelle: 'Séminaire d’équipe' }]);
    const [l] = await creerDepotReglages(rpc).journal(1);
    expect(l).toMatchObject({ objet: 'journee', action: 'ajout', auteur: AUTEUR });
    expect(afficherJournal(l!)).toEqual({ avant: 'aucune', apres: 'jeudi 17/12, Séminaire d’équipe' });
  });

  it.each([
    ['date déjà saisie', '2026-12-17', 'Salon', { jour: 'Une journée spéciale existe déjà le jeudi 17/12.' }],
    ['date inexistante', '2026-02-30', 'Salon', { jour: 'Date attendue (jour, mois, année).' }],
    ['libellé vide', '2026-12-18', '   ', { libelle: 'Libellé attendu, 100 caractères au plus.' }],
    ['libellé trop long', '2026-12-18', 'x'.repeat(101), { libelle: 'Libellé attendu, 100 caractères au plus.' }],
  ])('refus : %s, rien n’est écrit', async (_n, jour, libelle, erreurs) => {
    expect(await ajouter(jour, libelle)).toMatchObject({ statut: 'refuse', erreurs, saisies: { jour, libelle } });
    expect(await depot().lister()).toHaveLength(1);
  });

  it('modification (même jour permis), puis suppression : journalisées', async () => {
    const id = String((await depot().lister())[0]!.id);
    expect(await modifierJournee({ auteur: AUTEUR, saisies: { id, jour: '2026-12-17', libelle: 'Salon' }, depot: depot() })).toMatchObject({ statut: 'enregistre' });
    expect((await depot().lister())[0]).toMatchObject({ libelle: 'Salon' });
    expect(await modifierJournee({ auteur: AUTEUR, saisies: { id: '999', jour: '2026-12-18', libelle: 'Salon' }, depot: depot() })).toMatchObject({ statut: 'refuse', erreurs: { id: 'Journée introuvable : rechargez la page.' } });
    expect(await supprimerJournee({ auteur: AUTEUR, saisies: { id }, depot: depot() })).toMatchObject({ statut: 'enregistre', message: 'Journée spéciale supprimée.' });
    expect(await depot().lister()).toEqual([]);
    expect((await creerDepotReglages(rpc).journal(3)).map((l) => l.action)).toEqual(['suppression', 'modification', 'ajout']);
  });

  it('refus de la base : mots simples, aucun détail technique', async () => {
    expect(await supprimerJournee({ auteur: AUTEUR, saisies: { id: '999999' }, depot: depot() })).toMatchObject({ statut: 'refuse', message: 'La base a refusé l’enregistrement, rien n’a été modifié.' });
    expect(await supprimerJournee({ auteur: AUTEUR, saisies: { id: 'x' }, depot: depot() })).toMatchObject({ statut: 'refuse', erreurs: { id: 'Journée introuvable : rechargez la page.' } });
  });
});
