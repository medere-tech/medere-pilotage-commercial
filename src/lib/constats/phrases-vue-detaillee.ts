import { anneeCourante, formaterDecimale, formaterHeure, formaterJour } from '../format/affichage.ts';
import { heureParis } from '../temps/paris.ts';

import type { Phrase } from './phrases-periodes.ts';
import type { LigneConstat } from './phrases.ts';

/*
 * Phrase de la Vue détaillée (C48), écrite pour la directrice commerciale. AUCUN calcul ni aucune
 * décision ici : la base choisit l'étape et donne les deux chiffres affichés (constat_vue_detaillee).
 */
type Etape = { nom: string; maintenant: number; avant: number };

/** Espace insécable : le « % » ne part jamais seul à la ligne dans le titre. */
const pct = (n: number) => `${formaterDecimale(n.toFixed(1))}\u00a0%`;
const jours = (n: number) => `${formaterDecimale(n.toFixed(1))} ${Math.abs(n) < 2 ? 'jour' : 'jours'}`;

/** Pour chaque étape : ce qu'on dit quand elle est moins bonne, meilleure, son nom et son unité. */
const ETAPES: Record<string, { moins: string; plus: string; nom: string; valeur: (n: number) => string; precision?: string }> = {
  conversion: { moins: 'Moins de contacts achètent', plus: 'Plus de contacts achètent', nom: 'les contacts qui achètent', valeur: pct },
  signature: { moins: 'Moins de devis sont signés', plus: 'Plus de devis sont signés', nom: 'les devis signés', valeur: pct },
  delai_signature: { moins: 'Les devis mettent plus de temps à être signés', plus: 'Les devis sont signés plus vite', nom: 'le délai de signature', valeur: jours },
  desinscriptions: { moins: 'Les désinscriptions pèsent plus lourd', plus: 'Les désinscriptions pèsent moins lourd', nom: 'les désinscriptions', valeur: pct, precision: ' du montant vendu' },
};

function decrire(e: Etape) {
  const etape = ETAPES[e.nom];
  if (!etape) throw new Error(`phrase : étape « ${e.nom} » inconnue`);
  if (typeof e.maintenant !== 'number' || typeof e.avant !== 'number') throw new Error(`phrase : chiffres de l'étape « ${e.nom} » illisibles`);
  return { ...etape, chiffres: `${etape.valeur(e.maintenant)}${etape.precision ?? ''}, contre ${etape.valeur(e.avant)}` };
}

export function phraseVueDetaillee({ code, valeurs: v }: LigneConstat, annee: string = anneeCourante()): Phrase {
  if (code === 'donnees_en_retard') {
    const sources = v.sources_en_retard as string[];
    const quoi = ['appels', 'ventes'].filter((s) => sources.includes(s)).map((s) => `les ${s}`).join(' et ');
    return {
      titre: `${quoi.charAt(0).toUpperCase()}${quoi.slice(1)} ne sont pas à jour.`,
      accent: null,
      suite: `Ne tirez pas de conclusion avant la prochaine mise à jour, vers ${formaterHeure(heureParis(new Date(String(v.prochaine_mise_a_jour))))}.`,
    };
  }
  if (code === 'sans_comparaison') {
    return {
      titre: 'La comparaison avec la période précédente n’est pas encore disponible.',
      accent: null,
      suite: 'L’une des deux périodes n’a pas assez de contacts ou de devis, ou ses données ne sont pas complètes.',
    };
  }
  const e = decrire(v.etape as Etape);
  const avant = `du ${formaterJour(String(v.debut_avant), annee)} au ${formaterJour(String(v.fin_avant), annee)}`;
  switch (code) {
    case 'stable':
      return { titre: 'Pas de changement net face à la période précédente.', accent: null, suite: `Ce qui a le plus bougé : ${e.nom}, ${e.chiffres} sur la période ${avant}.` };
    case 'etape_moins_bonne':
      return { titre: `${e.moins} : ${e.chiffres} sur la période précédente.`, accent: e.moins, suite: `C’est l’étape qui a le plus changé depuis la période ${avant}.` };
    case 'etape_meilleure': {
      const b = v.moins_bonne === null ? null : decrire(v.moins_bonne as Etape);
      return {
        titre: `${e.plus} : ${e.chiffres} sur la période précédente.`,
        accent: e.plus,
        suite: `C’est l’étape qui a le plus changé depuis la période ${avant}.${b ? ` À surveiller tout de même. ${b.moins} : ${b.chiffres}.` : ''}`,
      };
    }
    default:
      throw new Error(`phrase : constat « ${code} » inconnu`);
  }
}
