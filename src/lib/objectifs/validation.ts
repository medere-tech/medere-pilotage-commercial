import { lireNombre } from '../reglages/validation.ts';

/**
 * Validation serveur des objectifs mensuels (C35), identique aux contraintes de la table
 * objectifs_mensuels : premier jour du mois, montant strictement positif. La base refait
 * chaque contrôle : elle seule fait foi.
 */
export type Objectif = { commercialRecordId: string; nom: string | null; montant: string | null };

const MOIS = /^(20\d{2})-(0[1-9]|1[0-2])$/;

/** « 2026-12 » (champ « mois ») → « 2026-12-01 » ; null si illisible. */
export function moisDemande(valeur: string | string[] | undefined): string | null {
  return typeof valeur === 'string' && MOIS.test(valeur) ? `${valeur}-01` : null;
}

export type Changement = { commercialRecordId: string; nom: string | null; montant: number };
export type ResultatObjectifs = { ok: true; changements: Changement[] } | { ok: false; erreurs: Record<string, string> };

/**
 * Montants à enregistrer : seulement ceux qui changent. Un champ vide n'efface rien : la
 * suppression a son propre bouton, pour qu'un oubli ne fasse pas disparaître un objectif.
 */
export function validerObjectifs(saisies: Record<string, string>, existants: readonly Objectif[]): ResultatObjectifs {
  const erreurs: Record<string, string> = {};
  const changements: Changement[] = [];
  for (const o of existants) {
    const cle = `montant:${o.commercialRecordId}`;
    const saisie = saisies[cle]?.trim();
    if (saisie === undefined) continue;
    const nom = o.nom ?? 'Sans nom';
    if (saisie === '') {
      if (o.montant !== null) erreurs[cle] = `${nom} : montant vide. Pour retirer cet objectif, utilisez « Supprimer ».`;
      continue;
    }
    const n = lireNombre(saisie);
    if (!n.ok || n.valeur <= 0) erreurs[cle] = `${nom} : montant plus grand que 0 attendu, deux décimales au plus.`;
    else if (o.montant === null || n.valeur !== Number(o.montant)) changements.push({ commercialRecordId: o.commercialRecordId, nom: o.nom, montant: n.valeur });
  }
  return Object.keys(erreurs).length > 0 ? { ok: false, erreurs } : { ok: true, changements };
}
