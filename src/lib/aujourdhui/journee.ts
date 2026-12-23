import type { Absence } from '../absences/depot-absences.ts';
import type { LigneActivite, LigneCa, LigneDevisJour } from '../ca/lecteur.ts';

import type { LigneOrdre, PremierAppel, SoirWeekEnd } from './lecteur.ts';

/*
 * La journée par personne : réunit, sans aucun calcul, les lignes que la base rend par
 * fonction (CA, appels, devis, soir et week-end, absences) dans l'ordre choisi par elle (C32).
 * Une valeur null est une valeur qui n'a pas été lue : l'écran le dit, il n'affiche jamais 0.
 */
export type LignePersonne = {
  cle: string;
  nom: string | null;
  caSeulement: boolean;
  /** Jour de retour si la personne est en congé ce jour-là. */
  retour: string | null;
  tardif: boolean;
  ca: LigneCa | null;
  activite: LigneActivite | null;
  devis: LigneDevisJour | null;
  soir: { appels: number | null; ventes: number } | null;
};
export type Groupe = { personnes: LignePersonne[]; total: LignePersonne };

type Sources = {
  jour: string;
  ordre: readonly LigneOrdre[] | null;
  ca: readonly LigneCa[];
  activite: readonly LigneActivite[] | null;
  devis: readonly LigneDevisJour[] | null;
  soir: readonly SoirWeekEnd[] | null;
  absences: readonly Absence[] | null;
  premiersAppels: readonly PremierAppel[] | null;
};

const estWeekEnd = (jour: string) => [0, 6].includes(new Date(`${jour}T12:00:00Z`).getUTCDay());

export function composerGroupe(bloc: 'equipe' | 'freelances', s: Sources): Groupe {
  const duBloc = <L extends { bloc: string; ligne: string; commercialRecordId: string | null }>(lignes: readonly L[] | null, id: string | null): L | null =>
    lignes?.find((l) => l.bloc === bloc && (id === null ? l.ligne === 'total' : l.commercialRecordId === id)) ?? null;
  const weekEnd = estWeekEnd(s.jour);
  const ligne = (id: string | null, nom: string | null): LignePersonne => {
    const ca = duBloc(s.ca, id);
    const soir = duBloc(s.soir, id);
    const absence = id === null ? undefined : s.absences?.find((a) => a.commercialRecordId === id && a.du <= s.jour && s.jour <= a.au);
    return {
      cle: id ?? `total-${bloc}`,
      nom,
      caSeulement: ca?.perimetre === 'equipe_ca_seulement',
      retour: absence?.retour ?? null,
      tardif: s.premiersAppels?.some((p) => p.commercialRecordId === id && p.tardif) ?? false,
      ca,
      activite: duBloc(s.activite, id),
      devis: duBloc(s.devis, id),
      soir: soir === null ? null : { appels: weekEnd ? soir.appelsWeekEnd : soir.appelsSoir, ventes: weekEnd ? soir.ventesWeekEnd : soir.ventesSoir },
    };
  };
  // Une personne qui a du CA figure toujours, même si l'ordre n'a pas pu être lu.
  const noms = new Map<string, string | null>();
  for (const o of s.ordre ?? []) if (o.bloc === bloc) noms.set(o.commercialRecordId, o.nom);
  for (const l of s.ca) if (l.bloc === bloc && l.commercialRecordId !== null && !noms.has(l.commercialRecordId)) noms.set(l.commercialRecordId, l.nom);
  return { personnes: [...noms].map(([id, nom]) => ligne(id, nom)), total: ligne(null, null) };
}

/** Minutes depuis minuit d'une heure « HH:MM » : place sur la barre, jamais un indicateur. */
const minutes = (heure: string) => Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3, 5));

export type Barre = { debut: number; largeur: number; trou: { debut: number; largeur: number } | null };

/** Place de la journée sur la barre, en pourcentage de la journée de travail (réglages) ; ce qui dépasse est coupé au bord. */
export function placerBarre(p: { bornes: { debut: string; fin: string }; premier: string; dernier: string; trouDebut: string | null; trouSecondes: number | null }): Barre {
  const [min, max] = [minutes(p.bornes.debut), minutes(p.bornes.fin)];
  const place = (m: number) => Math.min(100, Math.max(0, ((m - min) / (max - min)) * 100));
  const segment = (a: number, b: number) => ({ debut: place(a), largeur: place(b) - place(a) });
  const debutTrou = p.trouDebut === null || !p.trouSecondes ? null : minutes(p.trouDebut);
  return { ...segment(minutes(p.premier), minutes(p.dernier)), trou: debutTrou === null ? null : segment(debutTrou, debutTrou + p.trouSecondes! / 60) };
}
