import { describe, expect, it } from 'vitest';

import { creerDepotReglages } from '@/lib/reglages/depot-reglages';
import { afficherJournal } from '@/lib/reglages/affichage';

/** Lot 9.1a (C34) : le journal affiché lit aussi les journées spéciales. Données inventées. */
const COMMUN = { id: 7, cle: 'journee', libelle: 'Journée spéciale', unite: '', ancienne_valeur: null, nouvelle_valeur: null, absence_avant: null, absence_apres: null, auteur: 'auteur-factice', modifie_le: '2026-12-22T10:00:00+00:00' };
const lire = async (l: object) => (await creerDepotReglages(async () => [{ ...COMMUN, ...l }]).journal(10))[0]!;

describe('journal : journées spéciales', () => {
  it('ajout puis suppression : jour et libellé, « aucune » de l’autre côté', async () => {
    const j = { jour: '2026-12-17', libelle: 'Rencontres factices' };
    expect(afficherJournal(await lire({ objet: 'journee', action: 'ajout', journee_avant: null, journee_apres: j }), '2026')).toEqual({ avant: 'aucune', apres: 'jeudi 17/12, Rencontres factices' });
    expect(afficherJournal(await lire({ objet: 'journee', action: 'suppression', journee_avant: j, journee_apres: null }), '2026')).toEqual({ avant: 'jeudi 17/12, Rencontres factices', apres: 'aucune' });
  });

  it('absences et réglages : affichage inchangé', async () => {
    const a = { commercial_record_id: 'recFACTICE0000001', du: '2026-12-21', au: '2026-12-22' };
    expect(afficherJournal(await lire({ objet: 'absence', action: 'ajout', cle: 'absence', absence_apres: a }), '2026')).toEqual({ avant: 'aucune', apres: 'du lundi 21/12 au mardi 22/12' });
    expect(afficherJournal(await lire({ objet: 'reglage', cle: 'seuil_devis_jours', unite: 'jours', ancienne_valeur: 7, nouvelle_valeur: 8 }), '2026')).toEqual({ avant: '7 jours', apres: '8 jours' });
  });

  it('objet inconnu : erreur avec son contexte', async () => {
    await expect(lire({ objet: 'autre' })).rejects.toThrow(/journal_reglages \(7\) : objet « autre » inconnu/);
  });

  it('lot 9.2a : objectif mensuel, mois et montant avant et après', async () => {
    const o = (montant: number) => ({ commercial_record_id: 'recFACTICE0000001', mois: '2027-01-01', montant });
    const objectif = { objet: 'objectif', cle: 'objectif' };
    expect(afficherJournal(await lire({ ...objectif, action: 'ajout', objectif_apres: o(1000) }))).toEqual({ avant: 'aucun', apres: 'janvier 2027 : 1\u00a0000,00\u00a0€' });
    expect(afficherJournal(await lire({ ...objectif, action: 'suppression', objectif_avant: o(1000) }))).toEqual({ avant: 'janvier 2027 : 1\u00a0000,00\u00a0€', apres: 'aucun' });
  });
});
