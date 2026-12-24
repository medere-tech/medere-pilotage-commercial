import { lienClient } from '../airtable/liens.ts';
import { formaterEuros, formaterJour } from '../format/affichage.ts';
import { jourParis } from '../temps/paris.ts';

import type { ClientPage } from './lecteur-kpi.ts';

/** Nombre de clients par page (C46). */
export const TAILLE_PAGE = 20;

/** Ligne prête à afficher : aucun nom, téléphone ni email de client (ADR-006), et l'identifiant dans le seul lien. */
export type ClientAffiche = { lien: string; commercial: string; specialite: string; montant: string; dernierAppel: string };

const SANS_APPEL = { jamais: 'Jamais appelé', sans_numero: 'Sans numéro lisible' };

export function afficherClient(c: ClientPage): ClientAffiche {
  return {
    lien: lienClient(c.clientRecordId),
    commercial: c.nom ?? 'Sans commercial',
    specialite: c.specialite ?? 'Non renseignée',
    montant: formaterEuros(c.montantReference),
    dernierAppel: c.dernierAppel === null ? SANS_APPEL[c.etatAppel === 'sans_numero' ? 'sans_numero' : 'jamais'] : formaterJour(jourParis(new Date(c.dernierAppel))),
  };
}
