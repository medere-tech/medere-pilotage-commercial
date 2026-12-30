import { describe, expect, it } from 'vitest';

import { phraseATraiter, phraseConstat, phraseMatin, phraseQuiVaBien, phraseRetard } from '@/lib/constats/phrases';
import { phraseHistorique, phrasePeriode } from '@/lib/constats/phrases-periodes';
import { nomsCourts } from '@/lib/format/noms';

import { defauts } from '../aide/textes';

/* Lot 9.1a : phrases écrites pour la directrice commerciale. Aucun calcul ici : les valeurs sont celles que rend la base. */

/** Mots du projet, jamais ceux de son métier. */
const JARGON = /\b(jours? mûrs?|maturité|fonctions?|collectes?|exécutions?|blocs?|projection|null|undefined|NaN)\b/i;
const lisible = (t: string) => t.replaceAll('\u00a0', ' ');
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
    ['avance', 'projection_suffisante', {}, {}, 'La semaine tient son cap : 685 € d’avance si le rythme se maintient.', 'Il reste 6 157,50 € à faire pour atteindre l’objectif de 13 000 €.'],
    ['pile à l’objectif', 'projection_suffisante', {}, { avance: 0 }, 'La semaine tient son cap : l’objectif serait atteint tout juste si le rythme se maintient.', 'Il reste 6 157,50 € à faire pour atteindre l’objectif de 13 000 €.'],
    ['il manque', 'projection_insuffisante', {}, { avance: -500 }, 'Au rythme actuel, la semaine finirait à 500 € sous l’objectif.', 'Pour l’atteindre, il faut 3 078,75 € par jour ouvré, de demain au jeudi 24/12.'],
    ['un seul jour après aujourd’hui', 'projection_insuffisante', {}, { avance: -500, jours_ouvres_apres: 1 }, 'Au rythme actuel, la semaine finirait à 500 € sous l’objectif.', 'Pour l’atteindre, il faut encore 6 157,50 € d’ici au jeudi 24/12.'],
    ['dernier jour ouvré', 'projection_insuffisante', {}, { avance: -500, jours_ouvres_apres: 0, jours_ouvres_restants: 1, manque_par_jour: null }, 'Au rythme actuel, la semaine finirait à 500 € sous l’objectif.', 'Pour l’atteindre, il faut encore 6 157,50 € aujourd’hui.'],
    ['week-end', 'projection_insuffisante', {}, { avance: -500, jours_ouvres_apres: 0, jours_ouvres_restants: 0, manque_par_jour: null }, 'Il manque 6 157,50 € pour atteindre l’objectif de la semaine.', 'Il ne reste plus de jour ouvré cette semaine.'],
    ['objectif dépassé', 'objectif_atteint', {}, { depassement: 200.5 }, 'L’objectif de la semaine est atteint, avec 201 € de plus.', 'CA de la semaine : 6 842,50 €, pour un objectif de 13 000 €.'],
    ['objectif atteint pile', 'objectif_atteint', {}, {}, 'L’objectif de la semaine est atteint.', 'CA de la semaine : 6 842,50 €, pour un objectif de 13 000 €.'],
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

  it('personnes : qui décroche et qui a déjà atteint son objectif, sans calcul, au pluriel juste', () => {
    const suite = (decrochent: string[], atteints: string[]) => {
      const p = phraseConstat({ code: 'projection_suffisante', valeurs }, '2026', { decrochent, atteints });
      controler(p.suite, p.court?.suite ?? null);
      return [p.suite && lisible(p.suite), p.court?.suite];
    };
    expect(suite(['A', 'B'], ['C'])).toEqual(['A et B décrochent. C a déjà atteint son objectif de la semaine.', 'A et B décrochent.']);
    expect(suite(['A'], ['B', 'C', 'D'])).toEqual(['A décroche. B, C et D ont déjà atteint leur objectif de la semaine.', 'A décroche.']);
    expect(suite(['A', 'B', 'C', 'D'], [])).toEqual(['4 personnes décrochent.', '4 personnes décrochent.']);
    expect(suite([], ['C'])[0]).toBe('C a déjà atteint son objectif de la semaine.');
    expect(suite([], [])[0]).toMatch(/^Il reste 6 157,50 €/);
  });

  it('matin, avant le premier appel : ce qui reste à faire et la fin de la veille ; rien si l’objectif manque ou est atteint', () => {
    const p = phraseMatin({ code: 'projection_suffisante', valeurs }, { jour: '2026-12-21', caEquipe: '3610.10', caTotal: '4120.35' }, '2026')!;
    controler(p.titre, p.suite);
    expect(lisible(p.titre)).toBe('Il reste 6 157,50 € à faire cette semaine, sur 3 jours ouvrés.');
    expect(lisible(p.suite!)).toBe('Aucun appel pour l’instant. La journée du lundi 21/12 s’est terminée à 3 610,10 €. CA total (toutes les ventes) : 4 120,35 €.');
    for (const a of [{ reste_a_faire: 0 }, { objectif: null, reste_a_faire: null }, { jours_ouvres_restants: 0 }]) expect(phraseMatin({ code: 'x', valeurs: { ...valeurs, avancement: { ...avancement, ...a } } }, null, '2026')).toBeNull();
    expect(phraseMatin({ code: 'donnees_en_retard', valeurs }, null, '2026')).toBeNull();
  });

  it('bandeau de retard : quoi, depuis quand, ce qui reste juste', () => {
    const f = (donnee: 'appels' | 'ventes' | 'devis', enRetard: boolean, le: string | null) => ({ donnee, enRetard, derniereMiseAJour: le, prochaineMiseAJour: '2026-12-22T16:00:00Z' });
    const dire = (...x: ReturnType<typeof f>[]) => {
      const p = phraseRetard(x, '2026-12-22', '2026');
      if (p) controler(p.titre, p.suite, p.court!.titre, p.court!.suite);
      return p && [p.titre, p.suite, p.court!.titre, p.court!.suite].map((t) => lisible(t!));
    };
    const ok = f('appels', false, '2026-12-22T15:00:00Z');
    expect(dire(ok)).toBeNull();
    expect(dire(f('appels', true, '2026-12-22T12:02:00Z'), f('ventes', false, null), f('devis', false, null))).toEqual([
      'Les appels ne sont plus à jour depuis 13 h 02.',
      'Le CA et les devis sont justes. Les heures d’appel, les durées et les alertes d’activité attendent la prochaine mise à jour, à 17 h 00.',
      'Appels arrêtés à 13 h 02.',
      'Le CA et les devis sont justes. Prochaine mise à jour à 17 h 00.',
    ]);
    expect(dire(ok, f('ventes', true, '2026-12-21T12:02:00Z'), f('devis', true, '2026-12-21T12:02:00Z'))!.slice(0, 2)).toEqual(['Les ventes et les devis ne sont plus à jour depuis le lundi 21/12 à 13 h 02.', 'Les appels sont justes. Le CA et les devis attendent la prochaine mise à jour, à 17 h 00.']);
    expect(dire(f('appels', true, null))![0]).toBe('Les appels ne sont pas encore disponibles.');
    expect(dire(f('appels', true, null), f('ventes', true, null))!.slice(0, 2)).toEqual(['Les ventes, les devis et les appels ne sont plus à jour.', 'Ne tirez pas de conclusion avant la prochaine mise à jour, à 17 h 00.']);
  });

  it('retard en fin de soirée : la prochaine mise à jour, le lendemain, s’écrit « le mardi », jamais « à le »', () => {
    const l = (donnee: 'appels' | 'ventes') => ({ donnee, enRetard: true, derniereMiseAJour: '2026-12-21T12:00:00Z', prochaineMiseAJour: '2026-12-21T23:00:00Z' });
    for (const x of [[l('appels')], [l('ventes')], [l('appels'), l('ventes')]]) {
      const p = phraseRetard(x, '2026-12-21', '2026')!;
      for (const t of [p.suite!, p.court!.suite!].map(lisible)) {
        expect(t).toContain('le mardi 22/12 à 0 h 00');
        expect(t).not.toMatch(/à le /);
      }
    }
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
      etiquette: 'Urgent', titre: 'Commercial A n’a rien vendu un jour ouvré depuis mercredi 16/12', action: 'Préparer un point',
      details: ['3 jours ouvrés complets sans vente.', '29 appels le lundi 21/12, contre 44,2 en moyenne.'], court: '3 jours ouvrés',
    });
  });

  it('premier appel tardif, puis baisse seule, et retour de congé', () => {
    expect(ligne([TARDIF, BAISSE])).toMatchObject({
      titre: 'Commercial A a passé son premier appel à 11 h 24 lundi 21/12', details: ['L’heure limite est 11 h 00.', '29 appels le lundi 21/12, contre 44,2 en moyenne.'],
    });
    expect(ligne([BAISSE], { retour: '2026-12-28' })).toMatchObject({
      titre: 'Commercial A a passé 29 appels lundi 21/12', details: ['Sa moyenne est de 44,2 appels par jour.', 'En congé aujourd’hui, retour lundi 28/12.'],
    });
  });

  it('singuliers et aucune vente connue', () => {
    expect(ligne([{ regle: 'jours_sans_vente', valeurs: { nb_jours: 1, derniere_vente: null } }])).toMatchObject({
      titre: 'Commercial A n’a rien vendu depuis 1 jour ouvré', details: ['Aucune vente retrouvée dans l’historique.'],
    });
    expect(ligne([{ regle: 'activite_en_baisse', valeurs: { ...BAISSE.valeurs, nb_appels: 1 } }]).titre).toBe('Commercial A a passé 1 appel lundi 21/12');
  });

  it('premier appel tardif : la semaine et le mois de la personne quand ses objectifs existent', () => {
    const p = phraseATraiter({ categorie: 'urgent', nom: 'Commercial A', retour: null, motifs: [TARDIF] }, '2026', { ca: '480.00', semainePct: '34.7', moisPct: '47.9' });
    expect(lisible(p.details[0]!)).toBe('480,00 € cette semaine, soit 34,7 % de son objectif, et 47,9 % sur le mois.');
    expect(lisible(p.court)).toBe('34,7 % de son objectif de la semaine');
    expect(phraseATraiter({ categorie: 'urgent', nom: 'Commercial A', retour: null, motifs: [TARDIF] }, '2026', { ca: '480.00', semainePct: null, moisPct: null }).details[0]).toContain('L’heure limite');
  });

  it('devis à relancer : pluriel et singulier', () => {
    const d = (nb: number) => ligne([{ regle: 'devis_a_relancer', valeurs: { nb, montant: 6840, anciennete_max_jours: 31, seuil_jours: 7 } }], { categorie: 'a_relancer', nom: null });
    expect(d(9)).toEqual({ etiquette: 'À relancer', titre: '9 devis attendent une signature depuis plus de 7 jours', details: ['6 840,00 € au total, le plus ancien date de 31 jours.'], action: 'Voir les devis', court: '6\u00a0840,00\u00a0€ au total' });
    expect(d(1)).toMatchObject({ titre: '1 devis attend une signature depuis plus de 7 jours', details: ['6 840,00 €, créé il y a 31 jours.'] });
  });

  it('non vérifié : on dit quoi et pourquoi, sans action', () => {
    const n = (regle: string, v: Record<string, unknown> = {}) => ligne([{ regle, valeurs: v }], { categorie: 'non_verifie', nom: null });
    expect(n('ventes_en_retard')).toEqual({ etiquette: 'Non vérifié', titre: 'Les jours sans vente et les devis à relancer', details: ['Les ventes ne sont pas à jour.'], action: null, court: 'Les ventes ne sont pas à jour' });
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
    controler(`${p.fort}${p.suite}.`);
    return [lisible(p.fort), lisible(p.suite)];
  };
  it.each([
    ['objectif_semaine_equipe', null, { ca: 13100, objectif: 13000, atteint_pct: 100.8 }, ['L’équipe est à 100,8 %', ' de son objectif de la semaine']],
    ['objectif_mois_personne', 'Commercial A', { ca: 200, objectif: 150, atteint_pct: 133.3 }, ['Commercial A est à 133,3 %', ' de son objectif du mois']],
    ['hausse_semaine', null, { ecart: 200, ecart_pct: 20, jours: 1 }, ['L’équipe est en hausse de 20,0 %', ' sur la semaine précédente, à la même date (1 jour ouvré)']],
    ['hausse_semaine', 'Commercial A', { ecart: 200, ecart_pct: 23.4, jours: 2 }, ['Commercial A est en hausse de 23,4 %', ' sur la semaine précédente, à la même date (2 jours ouvrés)']],
  ])('%s, %s', (f, nom, v, attendu) => {
    expect(fait(f, nom, v)).toEqual(attendu);
  });
  it('fait inconnu : erreur', () => expect(() => fait('autre', null, {})).toThrow(/fait « autre » inconnu/));
});

describe('noms dans les phrases', () => {
  it('prénom seul, nom entier si deux personnes le partagent', () => {
    const court = nomsCourts(['Prénom1 Nomun', 'Prénom2 Nomdeux', 'Prénom2 Nomtrois', null]);
    expect(['Prénom1 Nomun', 'Prénom2 Nomdeux', 'Inconnu Ici'].map(court)).toEqual(['Prénom1', 'Prénom2 Nomdeux', 'Inconnu Ici']);
  });
});

describe('CA de toutes les ventes, cité après celui de l’équipe (lot 9.8)', () => {
  const T = 'CA total (toutes les ventes) : 4 120,35 €.';
  const avancee = { ...avancement, periode: 'semaine', debut: '2026-12-21', fin: '2026-12-27', aujourdhui: '2026-12-22', ca_equipe: 3610.1, projection: 13685 };
  const periode = (code: string, a: object = {}, contexte: object = {}) => {
    const p = phrasePeriode({ code, valeurs: { ...valeurs, nb_objectifs_saisis: 3, nb_personnes: 8, avancement: { ...avancee, ...a } } }, '2026', { total: '4120.35', ...contexte });
    return lisible(p.suite ?? '');
  };

  it('KPI du jour : semaine quand la phrase parle de la semaine, jour quand elle parle du jour', () => {
    const suite = (code: string) => lisible(phraseConstat({ code, valeurs: { ...valeurs, ca_jour: 100 } }, '2026', undefined, { jour: '107.00', semaine: '4120.35' }).suite!);
    expect(suite('objectif_atteint')).toMatch(/^CA de la semaine : .* CA total \(toutes les ventes\) : 4 120,35 €\.$/);
    expect(suite('ca_du_jour')).toMatch(/^CA total \(toutes les ventes\) : 107,00 €\. Il reste /);
    expect(suite('projection_insuffisante')).not.toContain('CA total'); // la phrase ne cite pas le CA de l'équipe
  });

  it('Semaine et Mois', () => {
    for (const code of ['objectif_atteint', 'objectif_manque']) expect(periode(code), code).toMatch(new RegExp(`^CA : .*${T.replace(/[().]/g, '\\$&')}$`));
    expect(periode('sans_projection').startsWith(T)).toBe(true);
    expect(periode('sans_objectif', { objectif: null, fin: '2026-12-21' }).startsWith(T)).toBe(true);
    expect(periode('sans_objectif', { objectif: null })).not.toContain('CA total'); // la phrase parle de la projection
    const mois = (ecartPct: string, ecartTotalPct: string | null) => periode('projection_suffisante', { periode: 'mois', debut: '2026-12-01' }, { precedent: { debut: '2026-11-01', ecartPct, ecartTotalPct } });
    expect(mois('3.0', '-1.2')).toBe('Le mois progresse de 3,0 % face à novembre, à date équivalente. CA total (toutes les ventes) : −1,2 %.');
    expect(mois('3.0', null)).toBe('Le mois progresse de 3,0 % face à novembre, à date équivalente.');
  });

  it('Historique', () => {
    const dire = (code: string, total: string | null) => lisible(phraseHistorique({ code, valeurs: { lundi: '2026-12-14', dimanche: '2026-12-20', ca: 3610.1, objectif: 3000, manque: 0 } }, '2026', total).suite!);
    for (const code of ['objectif_atteint', 'objectif_manque']) {
      expect(dire(code, '4120.35')).toMatch(/ CA total \(toutes les ventes\) : 4 120,35 €\.$/);
      expect(dire(code, null)).not.toContain('CA total');
    }
  });
});
