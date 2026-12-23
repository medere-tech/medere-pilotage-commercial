import { AIRTABLE } from '../airtable/ids.ts';
import { accorder } from '../format/accords.ts';
import { formaterHeure, formaterJour } from '../format/affichage.ts';
import { motifLisible } from '../format/motifs.ts';
import { jourParis } from '../temps/paris.ts';

import type { AlerteAEnvoyer } from './depot-alertes.ts';

/*
 * Mise en forme des messages Slack, en français. AUCUN calcul : chaque chiffre vient
 * tel quel des valeurs inscrites au journal par la base (evaluer_alertes). Les noms
 * de commerciaux viennent de la base (annuaire Airtable), jamais du code.
 */

const EUROS = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Valeurs = Record<string, unknown>;

function nombre(v: unknown, cle: string): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`message d'alerte : valeur « ${cle} » illisible`);
  return n;
}

function euros(v: Valeurs, cle: string): string {
  return EUROS.format(nombre(v[cle], cle));
}

function texte(v: Valeurs, cle: string): string {
  const t = v[cle];
  if (typeof t !== 'string') throw new Error(`message d'alerte : valeur « ${cle} » absente`);
  return t;
}

function decimale(v: unknown, cle: string): string {
  return String(nombre(v, cle)).replace('.', ',');
}

/** Lien vers la fiche du devis dans Airtable (identifiants du module d'IDs, aucune donnée du PS). */
export function lienDevis(recordId: string): string {
  return `https://airtable.com/${AIRTABLE.base.id}/${AIRTABLE.tables.devis.id}/${recordId}`;
}

/** Une ligne par alerte (dans un message seul ou dans le brief). */
export function ligneAlerte(regle: string, v: Valeurs, devisRecordId: string | null = null): string {
  switch (regle) {
    case 'equipe_mercredi':
      return `Équipe sous ${decimale(v.seuil_pct, 'seuil_pct')} % de l’objectif ce mercredi à ${formaterHeure(texte(v, 'heure'))} : ${euros(v, 'ca_equipe')} sur ${euros(v, 'objectif')} (seuil ${euros(v, 'seuil_montant')}).`;
    case 'baisse_n1':
      return `CA de la semaine en baisse de ${decimale(Math.abs(nombre(v.ecart_pct, 'ecart_pct')), 'ecart_pct')} % face à la même semaine de l’année précédente, sur ${accorder(nombre(v.k, 'k'), 'jour ouvré terminé', 'jours ouvrés terminés')} : ${euros(v, 'ca')} contre ${euros(v, 'ca_reference')} (seuil ${decimale(v.seuil_pct, 'seuil_pct')} %).`;
    case 'devis_non_signe': {
      const qui = typeof v.nom === 'string' ? ` (${v.nom})` : '';
      const lien = devisRecordId ? ` ${lienDevis(devisRecordId)}` : '';
      return `Devis non signé depuis ${accorder(nombre(v.anciennete_jours, 'anciennete_jours'), 'jour', 'jours')}${qui} : ${euros(v, 'montant')}, créé le ${formaterJour(jourParis(new Date(texte(v, 'cree_le'))))}.${lien}`;
    }
    case 'jours_sans_vente': {
      const jours = Array.isArray(v.jours) ? (v.jours as string[]).map((j) => formaterJour(j)).join(', ') : '';
      const derniere = typeof v.derniere_vente === 'string' ? `dernière vente le ${formaterJour(v.derniere_vente)}` : 'aucune vente sur la période relue';
      return `${typeof v.nom === 'string' ? v.nom : 'Commercial'} : ${accorder(nombre(v.nb_jours, 'nb_jours'), 'jour ouvré', 'jours ouvrés')} sans vente (${jours}) ; ${derniere}.`;
    }
    // Lot 8 bis (C18 amendée) : jour évalué = dernier jour ouvré. La base compare à la seconde ; l'heure s'affiche à la minute.
    case 'premier_appel_tardif':
      return `${typeof v.nom === 'string' ? v.nom : 'Commercial'} : premier appel à ${formaterHeure(texte(v, 'heure_premier_appel'))} le ${formaterJour(texte(v, 'jour'))} (après ${formaterHeure(texte(v, 'heure_limite'))}).`;
    case 'activite_en_baisse':
      return `${typeof v.nom === 'string' ? v.nom : 'Commercial'} : ${accorder(nombre(v.nb_appels, 'nb_appels'), 'appel passé', 'appels passés')} le ${formaterJour(texte(v, 'jour'))} contre ${decimale(v.moyenne_appels, 'moyenne_appels')} en moyenne sur ${accorder(nombre(v.jours_retenus, 'jours_retenus'), 'jour retenu', 'jours retenus')} des 28 jours précédents (seuil : baisse de ${decimale(v.seuil_pct, 'seuil_pct')} %).`;
    // Lot 9.2a (C42) : évaluée une fois par mois, une fois la moitié des jours ouvrés terminée.
    case 'objectif_mi_mois': {
      const absents = nombre(v.jours_absence, 'jours_absence');
      return `${typeof v.nom === 'string' ? v.nom : 'Commercial'} : ${euros(v, 'ca')} de CA à mi-mois sur un objectif de ${euros(v, 'objectif')}, soit ${decimale(v.atteint_pct, 'atteint_pct')} % (seuil ${decimale(v.seuil_pct, 'seuil_pct')} %)${absents > 0 ? ` ; ${accorder(absents, 'jour ouvré', 'jours ouvrés')} d’absence depuis le début du mois` : ''}.`;
    }
    default:
      throw new Error(`message d'alerte : règle « ${regle} » inconnue`);
  }
}

/**
 * C21 : CA du dernier jour ouvré strictement avant le jour du brief, date comprise dans le
 * libellé. Un brief inscrit au journal avant C21 (valeur « ca_veille ») garde son texte.
 */
function ligneCaDernierJourOuvre(v: Valeurs): string {
  const absent = (x: unknown) => x === null || x === undefined;
  if (!('dernier_jour_ouvre' in v) && 'ca_veille' in v) {
    return `CA d’hier (équipe) : ${absent(v.ca_veille) ? 'non disponible' : euros(v, 'ca_veille')}`;
  }
  if (typeof v.dernier_jour_ouvre !== 'string') return 'CA du dernier jour ouvré : non disponible';
  const libelle = `CA du dernier jour ouvré (${formaterJour(v.dernier_jour_ouvre)})`;
  return `${libelle} : ${absent(v.ca_dernier_jour_ouvre) ? 'non disponible' : euros(v, 'ca_dernier_jour_ouvre')}`;
}

type Personne = { nom?: unknown; retour?: unknown };

/**
 * Lot 8 bis (C27, C18 amendée) : activité du dernier jour ouvré, telle que la base l'a
 * inscrite. Absente des briefs antérieurs au lot : aucune ligne.
 */
function lignesActivite(activite: unknown): string[] {
  if (!activite || typeof activite !== 'object') return [];
  const a = activite as Valeurs;
  const nom = (p: Personne) => (typeof p.nom === 'string' ? p.nom : 'Commercial');
  const enConge = Array.isArray(a.en_conge) ? (a.en_conge as Personne[]) : [];
  const sansAppel = Array.isArray(a.sans_appel) ? (a.sans_appel as Personne[]) : [];
  const lignes = [typeof a.jour === 'string' ? `Activité du ${formaterJour(a.jour)} :` : 'Activité du dernier jour ouvré :'];
  lignes.push(
    enConge.length === 0
      ? 'En congé : personne'
      : `En congé : ${enConge.map((p) => (typeof p.retour === 'string' ? `${nom(p)}, retour le ${formaterJour(p.retour)}` : nom(p))).join(' ; ')}`,
  );
  if (a.evaluee === true) {
    lignes.push(sansAppel.length === 0 ? 'Sans appel ce jour-là : personne' : `Sans appel ce jour-là : ${sansAppel.map(nom).join(', ')}`);
  } else {
    lignes.push(`Alertes d’appels non évaluées : ${typeof a.motif === 'string' ? motifLisible(a.motif) : 'motif non inscrit'}`);
  }
  return lignes;
}

function lignesBrief(v: Valeurs, adresseDashboard?: string): string[] {
  const semaine = (v.semaine ?? {}) as Valeurs;
  const cmp = (v.comparaison_semaine_precedente ?? {}) as Valeurs;
  const devis = (v.devis_en_attente ?? {}) as Valeurs;
  const alertes = Array.isArray(v.alertes) ? (v.alertes as { regle: string; valeurs: Valeurs; devis_record_id: string | null }[]) : [];
  const lignes = [
    `Brief du matin : ${formaterJour(texte(v, 'jour'))}`,
    ligneCaDernierJourOuvre(v),
    `Semaine à date : ${euros(semaine, 'ca_equipe')} sur ${euros(semaine, 'objectif')} ; reste à faire ${euros(semaine, 'reste_a_faire')}`,
    semaine.projection === null || semaine.projection === undefined
      ? `Projection de fin de semaine : ${typeof semaine.projection_disponible_le === 'string' ? `disponible le ${formaterJour(semaine.projection_disponible_le)}` : 'disponible après un premier jour ouvré terminé'}`
      : `Projection de fin de semaine : ${euros(semaine, 'projection')}`,
    cmp.disponible === true
      ? `Face à la semaine précédente (${accorder(nombre(cmp.k, 'k'), 'jour ouvré terminé', 'jours ouvrés terminés')}) : ${euros(cmp, 'ca')} contre ${euros(cmp, 'ca_reference')}`
      : `Face à la semaine précédente : non disponible${typeof cmp.motif === 'string' ? ` (${motifLisible(cmp.motif)})` : ''}`,
    `Devis en attente (équipe) : ${nombre(devis.nb_devis ?? 0, 'nb_devis')} pour ${euros({ m: devis.montant ?? 0 }, 'm')}`,
  ];
  // C19 : les devis qui ont franchi le seuil depuis le brief précédent forment un seul bloc.
  if (v.devis_franchis && typeof v.devis_franchis === 'object') {
    const f = v.devis_franchis as Valeurs;
    const nb = nombre(f.nb, 'devis_franchis.nb');
    const titre = `Devis passés au-delà de ${accorder(nombre(f.seuil_jours, 'devis_franchis.seuil_jours'), 'jour', 'jours')} depuis le dernier brief`;
    const lien = adresseDashboard ? `, liste : ${adresseDashboard.replace(/\/$/, '')}/devis-clients` : ', liste dans la page « Devis »';
    lignes.push(nb === 0 ? `${titre} : aucun` : `${titre} : ${nb} pour ${euros(f, 'montant')}${lien}`);
  }
  lignes.push(...lignesActivite(v.activite));
  lignes.push(alertes.length === 0 ? 'Alertes du jour : aucune' : 'Alertes du jour :');
  for (const a of alertes) lignes.push(`• ${ligneAlerte(a.regle, a.valeurs, a.devis_record_id)}`);
  return lignes;
}

/** Texte Slack d'une ligne du journal prise en charge pour l'envoi. */
export function formaterMessage(alerte: AlerteAEnvoyer, adresseDashboard?: string): string {
  if (alerte.regle === 'brief_matin') return lignesBrief(alerte.valeurs, adresseDashboard).join('\n');
  return ligneAlerte(alerte.regle, alerte.valeurs);
}
