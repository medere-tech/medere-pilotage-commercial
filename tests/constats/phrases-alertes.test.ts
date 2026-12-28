import { describe, expect, it } from 'vitest';

import type { AlerteMontree, BriefMontre, StatutEnvoi } from '@/lib/alertes/journal';
import { phraseAlerte, phraseConstatAlertes, texteEnvoi } from '@/lib/constats/phrases-alertes';
import { nomsCourts } from '@/lib/format/noms';

/* Textes de la page Alertes (lot 9.4b, maquette Alertes). Noms et chiffres inventés. */
const court = nomsCourts(['Alba Factice', 'Basile Factice']);
const net = (t: string | null) => t?.replaceAll('\u00a0', ' ') ?? null;

const alerte = (regle: string, valeurs: Record<string, unknown>, autres: Partial<AlerteMontree> = {}): AlerteMontree => ({
  cle: '1', regle, commercialRecordId: 'recA', nom: 'Alba Factice', noms: [], jour: '2026-12-22', valeurs,
  envoi: { statut: 'envoye', le: '2026-12-22T08:10:05Z', prepareLe: '2026-12-22T08:10:00Z' }, ...autres,
});
const equipe = { commercialRecordId: null, nom: null };

describe('phraseAlerte : un titre et un détail, avec les seules valeurs enregistrées', () => {
  it.each<[string, AlerteMontree, string, string]>([
    ['sans vente', alerte('jours_sans_vente', { nb_jours: 3, derniere_vente: '2026-12-16' }), 'Alba : 3 jours ouvrés sans vente', 'Dernière vente mercredi 16/12'],
    ['jamais de vente', alerte('jours_sans_vente', { nb_jours: 1, derniere_vente: null }), 'Alba : 1 jour ouvré sans vente', 'Aucune vente retrouvée dans l’historique'],
    ['premier appel', alerte('premier_appel_tardif', { heure_premier_appel: '11:24:09', heure_limite: '11:00', jour: '2026-12-21' }), 'Alba : premier appel à 11 h 24', 'Lundi 21/12, seuil fixé à 11 h 00'],
    ['activité', alerte('activite_en_baisse', { nb_appels: 29, moyenne_appels: 44.3, jour: '2026-12-21', seuil_pct: 30 }), 'Alba : activité en baisse', '29 appels lundi 21/12, contre 44,3 en moyenne'],
    ['mi-mois', alerte('objectif_mi_mois', { seuil_pct: 50, ca: 3100, objectif: 7600, atteint_pct: 40.8, jours_absence: 0 }), 'Alba sous 50 % de son objectif à mi-mois', '3 100,00 € sur 7 600 €, soit 40,8 %'],
    ['mi-mois, absences', alerte('objectif_mi_mois', { seuil_pct: 50, ca: 0, objectif: 7600.5, atteint_pct: 0, jours_absence: 2 }), 'Alba sous 50 % de son objectif à mi-mois', '0,00 € sur 7 600,50 €, soit 0,0 %, avec 2 jours ouvrés d’absence'],
    ['équipe', alerte('equipe_mercredi', { seuil_pct: 50, ca_equipe: 5000.5, objectif: 13000, heure: '20:10' }, equipe), 'Équipe sous 50 % de l’objectif de la semaine', '5 000,50 € sur 13 000 €'],
    ['an dernier', alerte('baisse_n1', { ecart_pct: -22.5, ca: 100, ca_reference: 129.03, k: 2 }, equipe), 'CA de la semaine en baisse de 22,5 % face à l’an dernier', '100,00 € contre 129,03 €, sur 2 jours ouvrés terminés'],
    ['devis', alerte('devis_franchis', { nb: 9, montant: 6840, seuil_jours: 7 }, equipe), '9 devis non signés depuis plus de 7 jours', '6 840,00 € au total'],
    ['un devis', alerte('devis_franchis', { nb: 1, montant: 300, seuil_jours: 7 }, equipe), '1 devis non signé depuis plus de 7 jours', '300,00 €'],
  ])('%s', (_cas, a, titre, detail) => {
    const p = phraseAlerte(a, court, '2026');
    expect([net(p.titre), net(p.detail)]).toEqual([titre, detail]);
  });

  it('niveau : à relancer pour les devis, urgent pour le reste', () => {
    expect(phraseAlerte(alerte('devis_franchis', { nb: 1, montant: 1, seuil_jours: 7 }, equipe), court).niveau).toBe('a_relancer');
    expect(phraseAlerte(alerte('jours_sans_vente', { nb_jours: 3, derniere_vente: null }), court).niveau).toBe('urgent');
  });

  it('valeur absente du journal : erreur nommée, jamais un chiffre inventé', () => {
    expect(() => phraseAlerte(alerte('devis_franchis', { nb: 2, seuil_jours: 7 }, equipe), court)).toThrow(/montant/);
    expect(() => phraseAlerte(alerte('inconnue', {}), court)).toThrow(/inconnue/);
  });
});

describe('phraseConstatAlertes', () => {
  const brief = (valeurs: Record<string, unknown> = {}) => ({ jour: '2026-12-22', envoi: { statut: 'envoye', le: '2026-12-22T08:10:05Z', prepareLe: '2026-12-22T08:10:00Z' }, valeurs, nbAlertes: 0, alertes: [] }) satisfies BriefMontre;
  const situation = { alertes: [] as AlerteMontree[], briefDuJour: brief() as BriefMontre | null, jourOuvre: true as boolean | null, heureBrief: '09:00' as string | null, fenetrePassee: false };
  const constat = (s: Partial<typeof situation>) => {
    const p = phraseConstatAlertes({ ...situation, ...s }, court, '2026');
    if (p.accent !== null) expect(p.titre).toContain(p.accent);
    return [net(p.titre), net(p.accent), net(p.suite)];
  };
  const A1 = alerte('jours_sans_vente', { nb_jours: 3, derniere_vente: null });
  const B1 = alerte('premier_appel_tardif', {}, { cle: '2', commercialRecordId: 'recB', nom: 'Basile Factice' });
  const D = alerte('devis_franchis', { nb: 9, montant: 1, seuil_jours: 7 }, { cle: '3', ...equipe });

  it('maquette : « 4 alertes aujourd’hui, dont 3 pour deux personnes »', () => {
    expect(constat({ alertes: [A1, { ...A1, cle: '4' }, B1, D] })).toEqual(['4 alertes aujourd’hui, dont 3 pour deux personnes.', 'dont 3 pour deux personnes', 'Alba et Basile. Vous avez reçu ces alertes sur Slack à l’heure indiquée.']);
  });
  it('toutes pour une personne ; aucune pour une personne', () => {
    expect(constat({ alertes: [A1] })).toEqual(['1 alerte aujourd’hui, pour une personne.', 'pour une personne', 'Alba. Vous avez reçu cette alerte sur Slack à l’heure indiquée.']);
    expect(constat({ alertes: [D] })).toEqual(['1 alerte aujourd’hui.', '1 alerte', 'Vous avez reçu cette alerte sur Slack à l’heure indiquée.']);
  });
  it('une alerte non partie : jamais « vous avez reçu »', () => {
    expect(constat({ alertes: [A1, { ...D, envoi: { ...D.envoi, statut: 'echec', le: null } }] })[2]).toBe('Alba. Elles ne sont pas toutes parties sur Slack : vous pouvez les lire ici.');
  });
  it('aucune alerte : seulement si le brief a vraiment vérifié', () => {
    expect(constat({})).toEqual(['Aucune alerte aujourd’hui.', 'Aucune alerte', 'Le brief du matin n’a rien relevé.']);
    expect(constat({ briefDuJour: brief({ activite: { evaluee: false, motif: 'collecte Aircall en retard' } }) })[2]).toBe('Les alertes d’appels n’ont pas pu être vérifiées : collecte Aircall en retard.');
  });
  it('pas de brief : avant l’heure, après la fenêtre, jour non ouvré, calendrier non lu', () => {
    expect(constat({ briefDuJour: null })).toEqual(['Le brief du jour n’est pas encore parti.', 'pas encore parti', 'Les alertes du matin partent avec lui, à partir de 9 h 00.']);
    expect(constat({ briefDuJour: null, fenetrePassee: true })).toEqual(['Pas de brief aujourd’hui.', 'Pas de brief', 'Il n’a pas pu être préparé : les alertes du matin n’ont pas été vérifiées.']);
    expect(constat({ briefDuJour: null, jourOuvre: false })).toEqual(['Pas d’alerte aujourd’hui.', 'Pas d’alerte', 'Le brief et les alertes du matin partent les jours ouvrés.']);
    expect(constat({ briefDuJour: null, jourOuvre: null })).toEqual(['Aucune alerte enregistrée aujourd’hui.', 'Aucune alerte enregistrée', null]);
  });
});

describe('texteEnvoi : l’état réel de l’envoi', () => {
  const envoi = (statut: StatutEnvoi, le: string | null = null) => ({ statut, le, prepareLe: '2026-12-22T08:10:00Z' });
  it.each<[StatutEnvoi, string | null, string]>([
    ['envoye', '2026-12-22T08:10:05Z', 'Envoyé sur Slack à 9 h 10'],
    ['envoye', '2026-12-23T08:10:05Z', 'Envoyé sur Slack le mercredi 23/12 à 9 h 10'],
    ['envoye', null, 'Envoyé sur Slack'],
    ['a_envoyer', null, 'En attente d’envoi'],
    ['envoi_en_cours', null, 'Envoi non confirmé'],
    ['echec', null, 'Non reçu sur Slack'],
    ['expiree', null, 'Non reçu sur Slack'],
    ['non_configure', null, 'Slack pas encore branché'],
  ])('%s %s', (statut, le, attendu) => {
    expect(net(texteEnvoi(envoi(statut, le), '2026').court)).toBe(attendu);
  });
  it.each<[StatutEnvoi, string]>([
    ['echec', 'Slack n’a pas répondu à 9 h 10. Le brief est lisible ici.'],
    ['expiree', 'Le brief préparé à 9 h 10 n’a pas pu partir à temps. Il est lisible ici.'],
    ['envoi_en_cours', 'L’envoi de 9 h 10 n’est pas confirmé. Le brief est lisible ici.'],
    ['non_configure', 'L’envoi sur Slack n’était pas encore branché. Le brief est lisible ici.'],
  ])('brief %s : la raison', (statut, attendu) => {
    expect(net(texteEnvoi(envoi(statut), '2026').raison)).toBe(attendu);
  });
});
