import { AIRTABLE } from './ids.ts';

/** Fiche du client dans Airtable : identifiants techniques seulement (ADR-006, aucun nom ni numéro). */
export function lienClient(recordId: string): string {
  return `https://airtable.com/${AIRTABLE.base.id}/${AIRTABLE.tables.clients.id}/${recordId}`;
}
