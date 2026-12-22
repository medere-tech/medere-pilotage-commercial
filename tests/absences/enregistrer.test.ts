import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { creerDepotAbsences } from '@/lib/absences/depot-absences';
import { ajouterAbsence, modifierAbsence, supprimerAbsence } from '@/lib/absences/enregistrer';
import { creerDepotReglages } from '@/lib/reglages/depot-reglages';

import { creerBaseMigree, sousRole } from '../aide/base-test';
import { insererCommerciauxAppels } from '../aide/donnees-appels';
import { rpcPglite } from '../aide/rpc-pglite';

import { figerDate } from '../aide/horloge';

figerDate();

/*
 * Lot 8 bis (C27) : de l'écran au journal, sur la vraie migration (PGlite), sous le rôle du
 * serveur (service_role) et par le même transport que PostgREST (rpcPglite).
 */
const AUTEUR = 'auteur-factice';
const A = 'recCOMMERCIALA01';
let base: PGlite;

beforeAll(async () => {
  base = await creerBaseMigree();
  await insererCommerciauxAppels(base);
});

afterAll(async () => {
  await base.close();
});

const rpc = (fonction: string, args: Record<string, unknown>) => sousRole(base, 'service_role', () => rpcPglite(base, fonction, args));
const depot = () => creerDepotAbsences(rpc);

describe('absences : enregistrement depuis l’écran', () => {
  it('commerciaux proposés : actifs hors « Hors dashboard », nom compris', async () => {
    expect((await depot().commerciaux()).map((c) => c.recordId).sort()).toEqual(['recCOMMERCIALA01', 'recCOMMERCIALB01', 'recCOMMERCIALC01', 'recCOMMERCIALF01']);
  });

  it('ajout valide : enregistré, retour au jour ouvré suivant, journalisé avec l’auteur', async () => {
    const etat = await ajouterAbsence({ auteur: AUTEUR, saisies: { commercial: A, du: '2026-12-21', au: '2026-12-24' }, depot: depot() });
    expect(etat).toMatchObject({ statut: 'enregistre', message: 'Absence enregistrée.' });
    const [absence] = await depot().lister();
    expect(absence).toMatchObject({ commercialRecordId: A, nom: 'Commercial A', du: '2026-12-21', au: '2026-12-24', retour: '2026-12-28' });
    const [ligne] = await creerDepotReglages(rpc).journal(1);
    expect(ligne).toMatchObject({ objet: 'absence', action: 'ajout', libelle: 'Absence : Commercial A', auteur: AUTEUR, absenceAvant: null, absenceApres: { du: '2026-12-21', au: '2026-12-24' } });
  });

  it('chevauchement : refusé par la validation serveur, rien d’écrit', async () => {
    const etat = await ajouterAbsence({ auteur: AUTEUR, saisies: { commercial: A, du: '2026-12-24', au: '2026-12-29' }, depot: depot() });
    expect(etat).toMatchObject({ statut: 'refuse', erreurs: { du: 'Chevauche l’absence du lundi 21/12 au jeudi 24/12 de ce commercial.' } });
    expect(await depot().lister()).toHaveLength(1);
  });

  it('modification des dates puis suppression : toutes deux journalisées', async () => {
    const [absence] = await depot().lister();
    expect(await modifierAbsence({ auteur: AUTEUR, saisies: { id: String(absence!.id), du: '2026-12-22', au: '2026-12-24' }, depot: depot() })).toMatchObject({ statut: 'enregistre' });
    expect(await supprimerAbsence({ auteur: AUTEUR, saisies: { id: String(absence!.id) }, depot: depot() })).toMatchObject({ statut: 'enregistre', message: 'Absence supprimée.' });
    expect(await depot().lister()).toEqual([]);
    const journal = await creerDepotReglages(rpc).journal(3);
    expect(journal.map((l) => l.action)).toEqual(['suppression', 'modification', 'ajout']);
    expect(journal[1]).toMatchObject({ absenceAvant: { du: '2026-12-21' }, absenceApres: { du: '2026-12-22' } });
  });

  it('identifiant inconnu : refusé en mots simples, sans détail technique, rien d’écrit', async () => {
    const etat = await supprimerAbsence({ auteur: AUTEUR, saisies: { id: '999999' }, depot: depot() });
    expect(etat.statut).toBe('refuse');
    expect(etat.message).toBe('La base a refusé l’enregistrement, rien n’a été modifié.');
  });
});
