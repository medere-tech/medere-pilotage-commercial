import { describe, expect, it } from 'vitest';

import { formaterMessage, ligneAlerte } from '@/lib/alertes/message';

/* Mise en forme seule : chaque chiffre vient des valeurs du journal (données inventées). */

describe('messages Slack', () => {
  it('alerte du mercredi', () => {
    expect(ligneAlerte('equipe_mercredi', { seuil_pct: 50, heure: '20:00', ca_equipe: 6000, objectif: 13000, seuil_montant: 6500 })).toBe(
      'Équipe sous 50 % de l’objectif ce mercredi à 20:00 : 6\u202f000,00\u00a0€ sur 13\u202f000,00\u00a0€ (seuil 6\u202f500,00\u00a0€).',
    );
  });

  it('jours sans vente : nom venu de la base, jours en dates françaises', () => {
    expect(ligneAlerte('jours_sans_vente', { nom: 'Commercial A', nb_jours: 3, jours: ['2026-12-03', '2026-12-04', '2026-12-07'], derniere_vente: '2026-12-02' })).toBe(
      'Commercial A : 3 jours ouvrés sans vente (03/12/2026, 04/12/2026, 07/12/2026) ; dernière vente le 02/12/2026.',
    );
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
      'Brief du matin — mardi 8 décembre 2026',
      'CA d’hier (équipe) : 3\u202f000,00\u00a0€',
      'Semaine à date : 3\u202f000,00\u00a0€ sur 13\u202f000,00\u00a0€ ; reste à faire 10\u202f000,00\u00a0€',
      'Projection de fin de semaine : disponible le 09/12/2026',
      'Face à la semaine précédente (1 jour(s) ouvré(s) terminé(s)) : 3\u202f000,00\u00a0€ contre 2\u202f500,00\u00a0€',
      'Devis en attente (équipe) : 1 pour 400,00\u00a0€',
      'Alertes du jour :',
      expect.stringMatching(/^• Devis non signé depuis 8 jours : 20,00\u00a0€, créé le 01\/12\/2026\. https:\/\/airtable\.com\/app\w+\/tbl\w+\/recDEVISFACTICE1$/),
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

  it('C19 : les devis qui franchissent les 7 jours forment un seul bloc, avec le lien vers la page Devis et clients', () => {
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
    expect(texte).toContain('Devis passés au-delà de 7 jours depuis le dernier brief : 3 pour 60,75 € — https://pilotage-factice.example.test/devis-clients');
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
