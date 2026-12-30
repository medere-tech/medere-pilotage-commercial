import 'server-only';

import { unstable_cache } from 'next/cache';
import { cache } from 'react';

import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurAujourdhui } from '@/lib/aujourdhui/lecteur';
import { creerFileLectures } from '@/lib/kpi/file-lectures';
import { creerTransportEcrans } from '@/lib/supabase/transport-ecrans';
import { jourParis } from '@/lib/temps/paris';

/*
 * Lectures gardées côté serveur (lot 9.7b). Les données ne changent qu'à chaque collecte : le résultat d'une
 * lecture est gardé jusqu'à la suivante, dans le cache de données de Next.js, privé au serveur (jamais un
 * cache de pages, ni un cache partagé).
 *
 * - L'accès est vérifié avant toute lecture, même gardée.
 * - La clé porte le jour et la fraîcheur, lue en base à chaque requête : une collecte réussie ou une donnée
 *   passée en retard change la clé. Un oubli d'effacement ne peut donc pas montrer d'anciens chiffres.
 * - Fraîcheur non lue : rien n'est repris du cache (fail-closed).
 * - Une erreur n'est jamais gardée.
 */

/** Étiquette de tout ce qui est gardé : effacée après une collecte réussie et après un réglage enregistré. */
export const ETIQUETTE_LECTURES = 'lectures-ecrans';
const UN_JOUR = 86_400;

/**
 * Lectures en base à la fois, pour toutes les pages servies par ce serveur : lancées toutes ensemble, elles se
 * ralentissent jusqu'aux 8 secondes que la base accorde à chacune (production, 29/12/2026, 10 h 44).
 */
const EN_BASE_ENSEMBLE = 2;
const file = creerFileLectures(EN_BASE_ENSEMBLE, { reprendre: false });
const enCours = new Map<string, Promise<unknown>>();

/** Fraîcheur des données, lue une fois par requête et jamais gardée : elle dépend de l'heure. */
export const fraicheurCourante = cache(() => creerLecteurAujourdhui(creerTransportEcrans()).fraicheur());

/** Ce dont dépend tout chiffre gardé ; null si la fraîcheur n'a pas pu être lue (la page le dit déjà). */
const versionDonnees = cache(async (): Promise<string | null> => {
  await exigerAcces();
  try {
    const fraicheur = await fraicheurCourante();
    return JSON.stringify([process.env.VERCEL_DEPLOYMENT_ID ?? '', jourParis(new Date()), ...fraicheur.map((f) => [f.donnee, f.derniereMiseAJour, f.enRetard])]);
  } catch {
    return null;
  }
});

/** Deux pages qui demandent la même lecture en même temps n'en font qu'une. */
function partager<T>(cle: string, lecture: () => Promise<T>): Promise<T> {
  const deja = enCours.get(cle) as Promise<T> | undefined;
  if (deja) return deja;
  const nouvelle = file(lecture).finally(() => enCours.delete(cle));
  enCours.set(cle, nouvelle);
  return nouvelle;
}

type Lecture = (...args: never[]) => Promise<unknown>;

/** Le même lecteur, dont chaque lecture est gardée, sauf celles de `directes` : leur réponse change sans collecte. */
export function garderLectures<L extends Record<keyof L, Lecture>>(nom: string, lecteur: L, directes: readonly (keyof L)[] = []): L {
  const garder = (methode: string, lire: Lecture) => async (...args: never[]) => {
    const version = await versionDonnees();
    const cle = JSON.stringify([nom, methode, args, version]);
    const calculer = () => partager(cle, () => lire(...args));
    return version === null ? calculer() : unstable_cache(calculer, [cle], { tags: [ETIQUETTE_LECTURES], revalidate: UN_JOUR })();
  };
  return Object.fromEntries(Object.entries<Lecture>(lecteur).map(([methode, lire]) => [methode, directes.includes(methode as keyof L) ? lire : garder(methode, lire)])) as L;
}
