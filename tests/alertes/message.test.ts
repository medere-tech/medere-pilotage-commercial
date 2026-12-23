import { describe, expect, it } from 'vitest';

import { formaterMessage, ligneAlerte } from '@/lib/alertes/message';

import { figerDate } from '../aide/horloge';

figerDate();

/* Mise en forme seule : chaque chiffre vient des valeurs du journal (données inventées). */

describe('messages Slack', () => {
  it('alerte du mercredi', () => {
    expect(ligneAlerte('equipe_mercredi', { seuil_pct: 50, heure: '20:00', ca_equipe: 6000, objectif: 13000, seuil_montant: 6500 })).toBe(
      'Équipe sous 50 % de l’objectif ce mercredi à 20\u00a0h\u00a000 : 6\u202f000,00\u00a0€ sur 13\u202f000,00\u00a0€ (seuil 6\u202f500,00\u00a0€).',
    );
  });

  it('jours sans vente : nom venu de la base, jours en dates françaises', () => {
    expect(ligneAlerte('jours_sans_vente', { nom: 'Commercial A', nb_jours: 3, jours: ['2026-12-03', '2026-12-04', '2026-12-07'], derniere_vente: '2026-12-02' })).toBe(
      'Commercial A : 3 jours ouvrés sans vente (jeudi 03/12, vendredi 04/12, lundi 07/12) ; dernière vente le mercredi 02/12.',
    );
  });

  it('mi-mois (C42) : CA, objectif, part atteinte ; les absences sont dites, jamais déduites', () => {
    const v = { nom: 'Commercial A', ca: 400, objectif: 1000, atteint_pct: 40, seuil_pct: 50, jours_absence: 0 };
    expect(ligneAlerte('objectif_mi_mois', v)).toBe('Commercial A : 400,00\u00a0€ de CA à mi-mois sur un objectif de 1\u202f000,00\u00a0€, soit 40 % (seuil 50 %).');
    expect(ligneAlerte('objectif_mi_mois', { ...v, jours_absence: 2 })).toContain('(seuil 50 %) ; 2 jours ouvrés d’absence depuis le début du mois.');
  });

  it('brief : reprend les valeurs du journal, projection non disponible et alertes du jour', () => {
    const texte = formaterMessage({
      id: 1,
      regle: 'brief_matin',
      cle: '2026-12-08',
      commercial_record_id: null,
      valeurs: {
        jour: '2026-12-08',
        ca_veille: 3000,
        semaine: { ca_equipe: 3000, objectif: 13000, reste_a_faire: 10000, projection: null, projection_disponible_le: '2026-12-09' },
        comparaison_semaine_precedente: { disponible: true, k: 1, ca: 3000, ca_reference: 2500 },
        devis_en_attente: { nb_devis: 1, montant: 400 },
        alertes: [{ regle: 'devis_non_signe', devis_record_id: 'recDEVISFACTICE1', valeurs: { anciennete_jours: 8, montant: 20, cree_le: '2026-12-01T08:09:00Z' } }],
      },
    });
    expect(texte.split('\n')).toEqual([
      'Brief du matin : mardi 08/12',
      'CA d’hier (équipe) : 3\u202f000,00\u00a0€',
      'Semaine à date : 3\u202f000,00\u00a0€ sur 13\u202f000,00\u00a0€ ; reste à faire 10\u202f000,00\u00a0€',
      'Projection de fin de semaine : disponible le mercredi 09/12',
      'Face à la semaine précédente (1 jour ouvré terminé) : 3\u202f000,00\u00a0€ contre 2\u202f500,00\u00a0€',
      'Devis en attente (équipe) : 1 pour 400,00\u00a0€',
      'Alertes du jour :',
      expect.stringMatching(/^• Devis non signé depuis 8 jours : 20,00\u00a0€, créé le mardi 01\/12\. https:\/\/airtable\.com\/app\w+\/tbl\w+\/recDEVISFACTICE1$/),
    ]);
  });

  it('C21 : CA du dernier jour ouvré, libellé avec le jour et la date du jour affiché', () => {
    const texte = formaterMessage({
      id: 4,
      regle: 'brief_matin',
      cle: '2026-12-14',
      commercial_record_id: null,
      valeurs: {
        jour: '2026-12-14',
        dernier_jour_ouvre: '2026-12-11',
        ca_dernier_jour_ouvre: 1100,
        semaine: { ca_equipe: 0, objectif: 13000, reste_a_faire: 13000, projection: null, projection_disponible_le: '2026-12-15' },
        comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' },
        devis_en_attente: { nb_devis: 0, montant: 0 },
        alertes: [],
      },
    });
    const lignes = texte.split('\n');
    expect(lignes[1]).toBe('CA du dernier jour ouvré (vendredi 11/12) : 1\u202f100,00\u00a0€');
    expect(texte).not.toMatch(/hier/);
  });

  it('C21 : la date affichée est celle des valeurs, pas la veille du brief', () => {
    const texte = formaterMessage({
      id: 5,
      regle: 'brief_matin',
      cle: '2027-01-04',
      commercial_record_id: null,
      valeurs: {
        jour: '2027-01-04',
        dernier_jour_ouvre: '2026-12-31',
        ca_dernier_jour_ouvre: 0,
        semaine: { ca_equipe: 0, objectif: 13000, reste_a_faire: 13000, projection: null, projection_disponible_le: '2027-01-05' },
        comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' },
        devis_en_attente: { nb_devis: 0, montant: 0 },
        alertes: [],
      },
    });
    expect(texte.split('\n')[1]).toBe('CA du dernier jour ouvré (jeudi 31/12) : 0,00\u00a0€');
  });

  it('C21 : un brief déjà inscrit au journal avant C21 (valeur « ca_veille ») garde son texte', () => {
    const texte = formaterMessage({
      id: 6,
      regle: 'brief_matin',
      cle: '2026-12-11',
      commercial_record_id: null,
      valeurs: {
        jour: '2026-12-11',
        ca_veille: 3000,
        semaine: { ca_equipe: 3000, objectif: 13000, reste_a_faire: 10000, projection: 3000 },
        comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' },
        devis_en_attente: { nb_devis: 0, montant: 0 },
        alertes: [],
      },
    });
    expect(texte.split('\n')[1]).toBe('CA d’hier (équipe) : 3\u202f000,00\u00a0€');
  });

  it('C19 : les devis qui franchissent les 7 jours forment un seul bloc, avec le lien vers la page Devis', () => {
    const texte = formaterMessage(
      {
        id: 2,
        regle: 'brief_matin',
        cle: '2026-12-09',
        commercial_record_id: null,
        valeurs: {
          jour: '2026-12-09',
          ca_veille: 0,
          semaine: { ca_equipe: 0, objectif: 13000, reste_a_faire: 13000, projection: 0 },
          comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' },
          devis_en_attente: { nb_devis: 4, montant: 159.75 },
          devis_franchis: { nb: 3, montant: 60.75, seuil_jours: 7 },
          alertes: [],
        },
      },
      'https://pilotage-factice.example.test',
    );
    expect(texte).toContain('Devis passés au-delà de 7 jours depuis le dernier brief : 3 pour 60,75 €, liste : https://pilotage-factice.example.test/devis-clients');
    expect(texte).not.toMatch(/Devis non signé depuis/);
  });

  it('C19 : aucun devis franchi : le bloc le dit, sans lien', () => {
    const texte = formaterMessage({
      id: 3,
      regle: 'brief_matin',
      cle: '2026-12-09',
      commercial_record_id: null,
      valeurs: {
        jour: '2026-12-09',
        ca_veille: 0,
        semaine: { ca_equipe: 0, objectif: 13000, reste_a_faire: 13000, projection: 0 },
        comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' },
        devis_en_attente: { nb_devis: 0, montant: 0 },
        devis_franchis: { nb: 0, montant: 0, seuil_jours: 7 },
        alertes: [],
      },
    });
    expect(texte).toContain('Devis passés au-delà de 7 jours depuis le dernier brief : aucun');
  });

  it('valeur illisible : erreur nommant la valeur, jamais un chiffre inventé', () => {
    expect(() => ligneAlerte('equipe_mercredi', { seuil_pct: 50, heure: '20:00', ca_equipe: 'abc', objectif: 13000, seuil_montant: 6500 })).toThrow(
      'message d\'alerte : valeur « ca_equipe » illisible',
    );
  });
});

describe('lot 8 bis : alertes d’appels et absences dans le brief (C18 amendée, C27)', () => {
  const BASE = {
    jour: '2026-12-15',
    dernier_jour_ouvre: '2026-12-14',
    ca_dernier_jour_ouvre: 0,
    semaine: { ca_equipe: 0, objectif: 13000, reste_a_faire: 13000, projection: 0 },
    comparaison_semaine_precedente: { disponible: false, motif: 'aucun_jour_ecoule' },
    devis_en_attente: { nb_devis: 0, montant: 0 },
  };
  const brief = (valeurs: Record<string, unknown>) =>
    formaterMessage({ id: 9, regle: 'brief_matin', cle: '2026-12-15', commercial_record_id: null, valeurs: { ...BASE, ...valeurs } }).split('\n');

  it('premier appel tardif : heure à la minute, heure limite et jour évalué', () => {
    expect(ligneAlerte('premier_appel_tardif', { nom: 'Commercial B', jour: '2026-12-14', heure_premier_appel: '11:00:01', heure_limite: '11:00', nb_appels: 3 })).toBe(
      'Commercial B : premier appel à 11\u00a0h\u00a000 le lundi 14/12 (après 11\u00a0h\u00a000).',
    );
  });

  it('activité en baisse : appels du jour, moyenne à une décimale venue de la base, jours retenus et seuil', () => {
    expect(
      ligneAlerte('activite_en_baisse', { nom: 'Commercial A', jour: '2026-12-14', nb_appels: 7, moyenne_appels: 11.4, jours_retenus: 5, seuil_pct: 30 }),
    ).toBe('Commercial A : 7 appels passés le lundi 14/12 contre 11,4 en moyenne sur 5 jours retenus des 28 jours précédents (seuil : baisse de 30 %).');
  });

  it('brief : en congé avec le jour de retour, sans appel ce jour-là, puis les alertes du jour', () => {
    const lignes = brief({
      activite: {
        evaluee: true,
        jour: '2026-12-14',
        sans_appel: [{ commercial_record_id: 'recCOMMERCIALB01', nom: 'Commercial B' }, { commercial_record_id: 'recCOMMERCIALD01', nom: 'Commercial D' }],
        en_conge: [{ commercial_record_id: 'recCOMMERCIALA01', nom: 'Commercial A', retour: '2026-12-21' }],
      },
      alertes: [{ regle: 'premier_appel_tardif', devis_record_id: null, valeurs: { nom: 'Commercial E', jour: '2026-12-14', heure_premier_appel: '11:20:00', heure_limite: '11:00' } }],
    });
    expect(lignes.slice(6)).toEqual([
      'Activité du lundi 14/12 :',
      'En congé : Commercial A, retour le lundi 21/12',
      'Sans appel ce jour-là : Commercial B, Commercial D',
      'Alertes du jour :',
      '• Commercial E : premier appel à 11\u00a0h\u00a020 le lundi 14/12 (après 11\u00a0h\u00a000).',
    ]);
  });

  it('brief : personne en congé ni sans appel : la section le dit', () => {
    expect(brief({ activite: { evaluee: true, jour: '2026-12-14', sans_appel: [], en_conge: [] }, alertes: [] }).slice(6, 9)).toEqual([
      'Activité du lundi 14/12 :',
      'En congé : personne',
      'Sans appel ce jour-là : personne',
    ]);
  });

  it('brief : alertes d’appels non évaluées (collecte en retard) : le motif est écrit, le congé reste affiché', () => {
    const lignes = brief({
      activite: {
        evaluee: false,
        jour: '2026-12-14',
        motif: 'collecte Flunter en retard (dernière réussite : 15/12/2026 06:10 ; seuil : 2 h)',
        sans_appel: [],
        en_conge: [{ commercial_record_id: 'recCOMMERCIALA01', nom: 'Commercial A', retour: '2026-12-21' }],
      },
      alertes: [],
    });
    expect(lignes.slice(6, 9)).toEqual([
      'Activité du lundi 14/12 :',
      'En congé : Commercial A, retour le lundi 21/12',
      'Alertes d’appels non évaluées : collecte Flunter en retard (dernière réussite : mardi 15/12 à 6\u00a0h\u00a010 ; seuil : 2 h)',
    ]);
  });

  it('brief inscrit avant le lot 8 bis (sans « activite ») : pas de section, texte inchangé', () => {
    expect(brief({ alertes: [] }).join('\n')).not.toMatch(/Activité du|En congé|Sans appel/);
  });
});
