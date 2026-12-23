import { describe, expect, it } from 'vitest';

import { phraseATraiter, phraseConstat, phraseQuiVaBien } from '@/lib/constats/phrases';

import { defauts } from '../aide/textes';

/* Lot 9.1a : phrases écrites pour la directrice commerciale. Aucun calcul ici : les valeurs sont celles que rend la base. */

/** Mots du projet, jamais ceux de son métier. */
const JARGON = /\b(jours? mûrs?|maturité|fonctions?|collectes?|exécutions?|blocs?|projection|null|undefined|NaN)\b/i;
const lisible = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');
function controler(...textes: (string | null)[]) {
  for (const t of textes) {
    if (t === null) continue;
    expect(defauts(t)).toEqual([]);
    expect(t).not.toMatch(JARGON);
    expect(t).toMatch(/[.?]$/);
  }
}

const avancement = { ca_equipe: 6842.5, objectif: 13000, depassement: 0, avance: 685, reste_a_faire: 6157.5, manque_par_jour: 3078.75, jours_ouvres_restants: 3, jours_ouvres_apres: 2, dernier_jour_ouvre: '2026-12-24' };
const valeurs = {
  jour: '2026-12-22', ca_jour: 3232.4, avancement, ventes_en_retard: false, appels_en_retard: false,
  ventes_le: '2026-12-22T15:01:00+00:00', appels_le: '2026-12-22T12:02:00+00:00', prochaine_mise_a_jour: '2026-12-22T16:00:00+00:00',
};
const constat = (code: string, v: object = {}, a: object = {}) => {
  const p = phraseConstat({ code, valeurs: { ...valeurs, ...v, avancement: { ...avancement, ...a } } }, '2026');
  controler(p.titre, p.suite);
  // Le passage mis en valeur est une partie du titre, avec un chiffre ou un mot de résultat ; aucun quand les données sont en retard.
  if (code === 'donnees_en_retard') expect(p.accent).toBeNull();
  else expect(p.titre.split(p.accent!)).toHaveLength(2);
  return [lisible(p.titre), p.suite && lisible(p.suite)];
};

describe('constat du jour', () => {
  it.each([
    ['avance', 'projection_suffisante', {}, {}, 'La semaine tient son cap : 685,00 € d’avance si le rythme se maintient.', 'Il reste 6 157,50 € à faire pour atteindre l’objectif de 13 000,00 €.'],
    ['pile à l’objectif', 'projection_suffisante', {}, { avance: 0 }, 'La semaine tient son cap : l’objectif serait atteint tout juste si le rythme se maintient.', 'Il reste 6 157,50 € à faire pour atteindre l’objectif de 13 000,00 €.'],
    ['il manque', 'projection_insuffisante', {}, { avance: -500 }, 'Au rythme actuel, la semaine finirait à 500,00 € sous l’objectif.', 'Pour l’atteindre, il faut 3 078,75 € par jour ouvré, de demain au jeudi 24/12.'],
    ['un seul jour après aujourd’hui', 'projection_insuffisante', {}, { avance: -500, jours_ouvres_apres: 1 }, 'Au rythme actuel, la semaine finirait à 500,00 € sous l’objectif.', 'Pour l’atteindre, il faut encore 6 157,50 € d’ici au jeudi 24/12.'],
    ['dernier jour ouvré', 'projection_insuffisante', {}, { avance: -500, jours_ouvres_apres: 0, jours_ouvres_restants: 1, manque_par_jour: null }, 'Au rythme actuel, la semaine finirait à 500,00 € sous l’objectif.', 'Pour l’atteindre, il faut encore 6 157,50 € aujourd’hui.'],
    ['week-end', 'projection_insuffisante', {}, { avance: -500, jours_ouvres_apres: 0, jours_ouvres_restants: 0, manque_par_jour: null }, 'Il manque 6 157,50 € pour atteindre l’objectif de la semaine.', 'Il ne reste plus de jour ouvré cette semaine.'],
    ['objectif dépassé', 'objectif_atteint', {}, { depassement: 200.5 }, 'L’objectif de la semaine est atteint, avec 200,50 € de plus.', 'CA de la semaine : 6 842,50 €, pour un objectif de 13 000,00 €.'],
    ['objectif atteint pile', 'objectif_atteint', {}, {}, 'L’objectif de la semaine est atteint.', 'CA de la semaine : 6 842,50 €, pour un objectif de 13 000,00 €.'],
    ['premier jour', 'ca_du_jour', {}, { avance: null }, 'CA du jour : 3 232,40 €.', 'Il reste 6 157,50 € à faire cette semaine, sur 3 jours ouvrés.'],
    ['sans objectif', 'ca_du_jour', {}, { objectif: null, reste_a_faire: null }, 'CA du jour : 3 232,40 €.', null],
  ])('%s', (_n, code, v, a, titre, suite) => {
    expect(constat(code, v, a)).toEqual([titre, suite]);
  });

  it.each([
    ['appels', { appels_en_retard: true }, 'Les appels ne sont pas à jour depuis le mardi 22/12 à 13 h 02.', 'Le CA et les devis sont justes. Prochaine mise à jour vers 17 h 00.'],
    ['ventes', { ventes_en_retard: true }, 'Les ventes et les devis ne sont pas à jour depuis le mardi 22/12 à 16 h 01.', 'Les appels sont justes. Prochaine mise à jour vers 17 h 00.'],
    ['tout', { ventes_en_retard: true, appels_en_retard: true }, 'Les ventes, les devis et les appels ne sont pas à jour.', 'Ne tirez pas de conclusion avant la prochaine mise à jour, vers 17 h 00.'],
    ['jamais mis à jour', { appels_en_retard: true, appels_le: null }, 'Les appels ne sont pas encore disponibles.', 'Le CA et les devis sont justes. Prochaine mise à jour vers 17 h 00.'],
  ])('en retard : %s', (_n, v, titre, suite) => {
    expect(constat('donnees_en_retard', v)).toEqual([titre, suite]);
  });

  it('constat inconnu : erreur, jamais une phrase vide', () => {
    expect(() => constat('autre')).toThrow(/constat « autre » inconnu/);
  });
});

describe('à traiter', () => {
  const ligne = (motifs: { regle: string; valeurs: Record<string, unknown> }[], o: object = {}) => {
    const p = phraseATraiter({ categorie: 'urgent', nom: 'Commercial A', retour: null, ...o, motifs }, '2026');
    controler(...p.details, `${p.titre}.`);
    return { ...p, titre: lisible(p.titre), details: p.details.map(lisible) };
  };
  const SANS_VENTE = { regle: 'jours_sans_vente', valeurs: { nb_jours: 3, derniere_vente: '2026-12-16' } };
  const TARDIF = { regle: 'premier_appel_tardif', valeurs: { jour: '2026-12-21', heure_premier_appel: '11:24:05', heure_limite: '11:00' } };
  const BAISSE = { regle: 'activite_en_baisse', valeurs: { jour: '2026-12-21', nb_appels: 29, moyenne_appels: 44.2 } };

  it('le premier motif fait le titre, les autres le détail', () => {
    expect(ligne([SANS_VENTE, BAISSE])).toEqual({
      etiquette: 'Urgent', titre: 'Commercial A n’a rien vendu depuis 3 jours ouvrés', action: 'Préparer un point',
      details: ['Dernière vente un jour ouvré : le mercredi 16/12.', '29 appels le lundi 21/12, contre 44,2 en moyenne.'],
    });
  });

  it('premier appel tardif, puis baisse seule, et retour de congé', () => {
    expect(ligne([TARDIF, BAISSE])).toMatchObject({
      titre: 'Commercial A a passé son premier appel à 11 h 24 le lundi 21/12', details: ['L’heure limite est 11 h 00.', '29 appels le lundi 21/12, contre 44,2 en moyenne.'],
    });
    expect(ligne([BAISSE], { retour: '2026-12-28' })).toMatchObject({
      titre: 'Commercial A a passé 29 appels le lundi 21/12', details: ['Sa moyenne est de 44,2 appels par jour.', 'En congé aujourd’hui, retour le lundi 28/12.'],
    });
  });

  it('singuliers et aucune vente connue', () => {
    expect(ligne([{ regle: 'jours_sans_vente', valeurs: { nb_jours: 1, derniere_vente: null } }])).toMatchObject({
      titre: 'Commercial A n’a rien vendu depuis 1 jour ouvré', details: ['Aucune vente retrouvée dans l’historique.'],
    });
    expect(ligne([{ regle: 'activite_en_baisse', valeurs: { ...BAISSE.valeurs, nb_appels: 1 } }]).titre).toBe('Commercial A a passé 1 appel le lundi 21/12');
  });

  it('devis à relancer : pluriel et singulier', () => {
    const d = (nb: number) => ligne([{ regle: 'devis_a_relancer', valeurs: { nb, montant: 6840, anciennete_max_jours: 31, seuil_jours: 7 } }], { categorie: 'a_relancer', nom: null });
    expect(d(9)).toEqual({ etiquette: 'À relancer', titre: '9 devis attendent une signature depuis plus de 7 jours', details: ['6 840,00 € au total, le plus ancien date de 31 jours.'], action: 'Voir les devis' });
    expect(d(1)).toMatchObject({ titre: '1 devis attend une signature depuis plus de 7 jours', details: ['6 840,00 €, créé il y a 31 jours.'] });
  });

  it('non vérifié : on dit quoi et pourquoi, sans action', () => {
    const n = (regle: string, v: Record<string, unknown> = {}) => ligne([{ regle, valeurs: v }], { categorie: 'non_verifie', nom: null });
    expect(n('ventes_en_retard')).toEqual({ etiquette: 'Non vérifié', titre: 'Les jours sans vente et les devis à relancer', details: ['Les ventes ne sont pas à jour.'], action: null });
    expect(n('appels_en_retard')).toMatchObject({ titre: 'Les premiers appels et les baisses d’activité', details: ['Les appels ne sont pas à jour.'] });
    expect(n('appels_non_verifies', { jour: '2026-12-21' })).toMatchObject({ details: ['Les appels du lundi 21/12 n’ont pas encore été vérifiés. Ils le sont avec le brief du matin.'] });
  });

  it('motif inconnu ou absent : erreur', () => {
    expect(() => ligne([{ regle: 'autre', valeurs: {} }])).toThrow(/motif « autre » inconnu/);
    expect(() => ligne([])).toThrow(/aucun motif/);
  });
});

describe('ce qui va bien', () => {
  const fait = (f: string, nom: string | null, v: Record<string, unknown>) => {
    const p = phraseQuiVaBien({ fait: f, nom, valeurs: v });
    controler(p);
    return lisible(p);
  };
  it.each([
    ['objectif_semaine_equipe', null, { ca: 13100, objectif: 13000, atteint_pct: 100.8 }, 'L’équipe a atteint son objectif de la semaine : 13 100,00 €, soit 100,8 %.'],
    ['objectif_mois_personne', 'Commercial A', { ca: 200, objectif: 150, atteint_pct: 133.3 }, 'Commercial A a atteint son objectif du mois : 200,00 €, soit 133,3 %.'],
    ['hausse_semaine', null, { ecart: 200, ecart_pct: 20, jours: 1 }, 'Le CA de l’équipe est en hausse de 20,0 % sur la semaine précédente, à la même date (1 jour ouvré).'],
    ['hausse_semaine', 'Commercial A', { ecart: 200, ecart_pct: 23.4, jours: 2 }, 'Commercial A : CA en hausse de 23,4 % sur la semaine précédente, à la même date (2 jours ouvrés).'],
  ])('%s, %s', (f, nom, v, attendu) => {
    expect(fait(f, nom, v)).toBe(attendu);
  });
  it('fait inconnu : erreur', () => expect(() => fait('autre', null, {})).toThrow(/fait « autre » inconnu/));
});
