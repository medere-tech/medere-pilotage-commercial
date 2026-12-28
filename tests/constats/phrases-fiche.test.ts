import { describe, expect, it } from 'vitest';

import { phraseFiche, sujetEntretien } from '@/lib/constats/phrases-fiche';

import { defauts } from '../aide/textes';

/* Lot 9.3.2b : phrases de la fiche (C53, C54). La base choisit, ces fonctions écrivent. */
const net = (s: string | null) => (s ?? '').replace(/[\u00a0\u202f]/g, ' ');
const ecrire = (code: string, valeurs: Record<string, unknown>, cle: Parameters<typeof phraseFiche>[2] = '90_jours') => {
  const p = phraseFiche({ code, valeurs }, 'Personne', cle, '2026');
  if (p.accent !== null) expect(p.titre).toContain(p.accent);
  expect([p.titre, p.suite ?? ''].flatMap((t) => defauts(t))).toEqual([]);
  return [net(p.titre), net(p.suite)];
};

describe('constat', () => {
  const face = '90 jours, face aux 90 jours précédents.';
  it.each<[string, Record<string, unknown>, string, string]>([
    ['donnees_en_retard', { sources_en_retard: ['appels', 'ventes'], prochaine_mise_a_jour: '2026-12-22T15:15:00Z' }, 'Les appels et les ventes ne sont pas à jour.', 'Ne tirez pas de conclusion avant la prochaine mise à jour, vers 16 h 15.'],
    ['en_conge', { conge_jusquau: '2026-12-25', retour: '2026-12-28' }, 'Personne est en congé jusqu’au vendredi 25/12.', 'Retour lundi 28/12. Les moyennes excluent ses jours d’absence.'],
    ['ca_seulement', { statut_mois: 'decroche' }, 'Personne décroche face à son objectif du mois en cours.', 'Suivi sur le CA seulement : aucun indicateur d’appels.'],
    ['ca_seulement', { statut_mois: null }, 'Pour Personne, pas encore de repère ce mois-ci.', 'Suivi sur le CA seulement : aucun indicateur d’appels.'],
    ['baisse', { premiere: 'appels_par_jour', seconde: 'signature' }, 'Chez Personne, d’abord moins d’appels, puis moins de devis signés.', face],
    ['baisse', { premiere: 'conversion', seconde: null }, 'Chez Personne, ce qui recule : moins de contacts qui achètent.', face],
    ['hausse', { partout: true, meilleure: 'signature' }, 'Personne progresse à chaque étape.', face],
    ['hausse', { partout: false, meilleure: 'panier_moyen' }, 'Chez Personne, ce qui progresse : un panier moyen plus haut.', face],
    ['stable', {}, 'Chez Personne, pas de changement net.', face],
  ])('%s %j', (code, valeurs, titre, suite) => {
    expect(ecrire(code, valeurs)).toEqual([titre, suite]);
  });
  it('la comparaison écrite est celle de la période choisie', () => {
    expect(ecrire('stable', {}, 'mois')[1]).toBe('Ce mois, face au mois précédent.');
  });
  it('un code, une étape ou un statut inconnus : une erreur, jamais une phrase au hasard', () => {
    expect(() => ecrire('autre', {})).toThrow('constat « autre » inconnu');
    expect(() => ecrire('baisse', { premiere: 'autre', seconde: null })).toThrow('étape « autre » inconnue');
    expect(() => ecrire('ca_seulement', { statut_mois: 'autre' })).toThrow('statut « autre » inconnu');
  });
});

describe('sujets d’entretien', () => {
  it.each<[string, Record<string, unknown>, string, string]>([
    ['conge', { au: '2026-12-25', retour: '2026-12-28' }, 'Le retour de congé', 'Absence jusqu’au vendredi 25/12, retour lundi 28/12.'],
    ['serie_sans_vente', { nb_jours: 6, derniere_vente: '2026-12-11' }, 'La série sans vente', '6 jours ouvrés sans vente, absences non comptées. Dernière vente : vendredi 11/12.'],
    ['serie_sans_vente', { nb_jours: 6, derniere_vente: null }, 'La série sans vente', '6 jours ouvrés sans vente, absences non comptées. Aucune vente connue avant.'],
    ['premier_appel_tardif', { secondes: 40500.6, equipe: 33660 }, 'Le démarrage des journées', 'Premier appel à 11 h 15 en moyenne, contre 9 h 21 pour l’équipe.'],
    ['premier_appel_tardif', { secondes: 40500, equipe: null }, 'Le démarrage des journées', 'Premier appel à 11 h 15 en moyenne.'],
    ['baisse', { nom: 'conversion', maintenant: 4.9, avant: 7.2, equipe: 6.4 }, 'La suite donnée aux appels', 'Contacts qui achètent : 4,9 %, contre 7,2 % avant, et 6,4 % pour l’équipe.'],
    ['baisse', { nom: 'panier_moyen', maintenant: 455, avant: 460.4, equipe: null }, 'Le panier moyen', 'Panier moyen : 455 €, contre 460 € avant.'],
    ['hausse', { nom: 'appels_par_jour', maintenant: 57, avant: 38.5, equipe: 50 }, 'Ce qui progresse', 'Appels par jour : 57,0, contre 38,5 avant, et 50,0 pour l’équipe.'],
    ['devis_a_relancer', { nb: 3, montant: 2480, seuil_jours: 7, anciennete_max_jours: 19 }, 'Les devis qui traînent', '3 devis de plus de 7 jours, pour 2 480,00 €. Le plus ancien a 19 jours.'],
    ['devis_a_relancer', { nb: 1, montant: 80.5, seuil_jours: 7, anciennete_max_jours: 8 }, 'Les devis qui traînent', '1 devis de plus de 7 jours, pour 80,50 €. Il a 8 jours.'],
    ['mois_en_retard', { reste: 3960, par_jour: 495 }, 'Le mois à finir', 'Il reste 3 960,00 € à faire sur l’objectif du mois en cours, soit 495,00 € par jour ouvré après aujourd’hui.'],
    ['mois_en_retard', { reste: 3960, par_jour: null }, 'Le mois à finir', 'Il reste 3 960,00 € à faire sur l’objectif du mois en cours.'],
    ['clients_a_reinscrire', { nb: 48, montant: 33950, annee: 2025 }, 'Les clients de 2025', '48 clients pas encore réinscrits, pour 33 950,00 € l’an dernier.'],
  ])('%s %j', (code, valeurs, titre, detail) => {
    const s = sujetEntretien({ code, valeurs }, '2026');
    expect([s.titre, net(s.detail)]).toEqual([titre, detail]);
    expect(defauts(s.detail)).toEqual([]);
  });
  it('un sujet inconnu : une erreur', () => {
    expect(() => sujetEntretien({ code: 'autre', valeurs: {} })).toThrow('sujet « autre » inconnu');
  });
});
