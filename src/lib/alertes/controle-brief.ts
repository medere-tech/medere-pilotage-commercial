import type { VariablesAbsentes } from '../env/serveur.ts';
import { formaterHeure } from '../format/affichage.ts';
import { heureParis } from '../temps/paris.ts';

import type { EnvoiSlack } from './slack.ts';

/*
 * Contrôle du brief à 10 h 30 (lot 9.5, C56). La base décide (controler_brief) ; ce module
 * écrit le message et l'envoie à la personne qui supervise, jamais à la destinataire du
 * brief. Il ne relance pas le brief.
 */

/** Pourquoi le brief n'est pas parti, en français courant ; l'erreur exacte reste en base. */
export const CAUSES = {
  slack: 'l’envoi sur Slack a échoué',
  envoi_interrompu: 'l’envoi sur Slack a été coupé avant la fin',
  envoi_non_tente: 'le brief est prêt mais son envoi n’a pas été tenté',
  slack_non_configure: 'l’envoi du brief sur Slack n’est pas branché',
  aucun_passage: 'la tâche du matin n’a pas tourné',
  donnees_en_retard: 'les données Airtable n’étaient pas à jour',
  calcul_en_echec: 'le calcul du brief a échoué',
  inconnue: 'cause inconnue',
} as const;
export type Cause = keyof typeof CAUSES;

export function causeLisible(cause: string | null): string {
  return CAUSES[(cause ?? 'inconnue') as Cause] ?? CAUSES.inconnue;
}

export type Controle = {
  id: number;
  jour: string;
  /** null : le jour ne se contrôle pas (week-end, férié, brief réglé plus tard). */
  briefParti: boolean | null;
  cause: string | null;
  prochainEssai: Date | null;
  statutEnvoi: string;
  aEnvoyer: boolean;
};

export interface DepotControleBrief {
  /** Une seule ligne par jour : un second appel relit la première, sans rien à envoyer. L'heure est celle de la base. */
  controler(configure: boolean): Promise<Controle>;
  marquer(id: number, statut: 'envoye' | 'echec', erreur: string | null): Promise<void>;
}

/** Réponse de controler_brief (une ligne), telle que la rendent Supabase et PGlite. */
export function lireControle(lignes: unknown): Controle {
  const l = Array.isArray(lignes) ? (lignes[0] as Record<string, unknown> | undefined) : undefined;
  if (!l) throw new Error('controler_brief : réponse vide');
  return {
    id: Number(l.id),
    jour: l.jour instanceof Date ? l.jour.toISOString().slice(0, 10) : String(l.jour),
    briefParti: typeof l.brief_parti === 'boolean' ? l.brief_parti : null,
    cause: typeof l.cause === 'string' ? l.cause : null,
    prochainEssai: l.prochain_essai ? new Date(l.prochain_essai as string | Date) : null,
    statutEnvoi: String(l.statut_envoi),
    aEnvoyer: l.a_envoyer === true,
  };
}

/** Deux phrases : le brief n'est pas parti et pourquoi, puis ce qui peut encore se passer. Aucun chiffre commercial, aucun nom. */
export function messageControle(c: { cause: string | null; prochainEssai: Date | null }): string {
  const suite = c.prochainEssai ? `L’essai de ${formaterHeure(heureParis(c.prochainEssai))} reste possible.` : 'Aucun autre essai n’est prévu aujourd’hui.';
  return `Le brief du jour n’est pas parti (dernière erreur connue : ${causeLisible(c.cause)}). ${suite}`;
}

export type ResultatControle = {
  statut: 'succes';
  jour: string;
  resultat: 'parti' | 'non_parti' | 'non_controle';
  envoi: string;
  slackConfigure: boolean;
};

const texteErreur = (erreur: unknown) => (erreur instanceof Error ? erreur.message : String(erreur));

export async function executerControleBrief(entree: { depot: DepotControleBrief; slack: EnvoiSlack | VariablesAbsentes }): Promise<ResultatControle> {
  const { depot, slack } = entree;
  let etape = 'contrôle';
  try {
    const c = await depot.controler(typeof slack === 'function');
    let envoi = c.statutEnvoi;
    if (c.aEnvoyer && typeof slack === 'function') {
      let echec: string | null = null;
      try {
        await slack(messageControle(c));
      } catch (erreur) {
        echec = texteErreur(erreur);
      }
      envoi = echec === null ? 'envoye' : 'echec';
      etape = `compte rendu de l’envoi du contrôle ${c.id}`;
      await depot.marquer(c.id, envoi as 'envoye' | 'echec', echec);
    }
    const resultat = c.briefParti === null ? 'non_controle' : c.briefParti ? 'parti' : 'non_parti';
    return { statut: 'succes', jour: c.jour, resultat, envoi, slackConfigure: typeof slack === 'function' };
  } catch (erreur) {
    throw new Error(`contrôle du brief, ${etape} : ${texteErreur(erreur)}`, { cause: erreur });
  }
}
