import { creerHacheurNumeros } from '../../appels/hachage.ts';
import { lireConfigAircall, lireConfigFlunter, type VariablesAbsentes } from '../../env/serveur.ts';
import { decalerJour, jourParis } from '../../temps/paris.ts';
import type { DepotCollectes, ModeCollecte } from '../depot.ts';
import { convertirAppelsAircall, lireAppelsAircall } from './aircall.ts';
import type { AnomalieAppels, DepotAppels, SourceAppels } from './depot-appels.ts';
import { convertirAppelsFlunter, lireAppelsFlunter } from './flunter.ts';

/*
 * Collecte des appels Flunter et Aircall (ADR-001, ADR-003), sur le modèle de la
 * collecte Airtable du lot 2 :
 *  - clé ou secret de hachage absents : exécution « non configurée » (jamais
 *    « succès, 0 ligne »), aucune requête, rien d'écrit ;
 *  - reprise complète la nuit (`reprise_complete_due`) sur JOURS_REPRISE jours ;
 *    sinon incrémentale, depuis le début de la dernière réussite moins une
 *    fenêtre de relecture (RELECTURE_MS) qui rattrape les appels encore en cours
 *    ou mis à jour après coup ;
 *  - upsert par identifiant de la source (idempotent) ; RIEN n'est jamais supprimé ;
 *  - contrôle de volume avant l'écriture, anomalies de rattachement après :
 *    l'un et l'autre deviennent l'avertissement de l'exécution, affiché à l'écran ;
 *  - toute erreur termine l'exécution en échec, avec la source, le mode, l'étape
 *    et l'identifiant technique ; les données précédentes restent intactes.
 * Le verrou (une seule exécution en cours par source) est tenu par la base
 * (index unique de `collect_runs`) : `ouvrirExecution` échoue s'il est pris.
 */

/** Jours relus par la reprise complète de la nuit (corrections tardives de la source). */
export const JOURS_REPRISE = 7;

/**
 * Fenêtre de relecture de la collecte incrémentale, ajoutée avant le début de la
 * dernière réussite. Les deux API filtrent sur l'heure de DÉBUT de l'appel : un
 * appel commencé avant la collecte précédente et terminé après doit être relu ;
 * la fenêtre doit donc dépasser l'appel le plus long. Mesures du 10/12/2026
 * (docs/donnees.md, « Fenêtre de relecture ») :
 *  - Flunter, 6 265 sortants sur 31 jours : callDuration max 2 383 s (39,7 min),
 *    99,9 % ≤ 729 s ; instantanés toutes les 10 min : apparition ≤ 1,9 min après
 *    createdAt, aucune modification après coup observée ;
 *  - Aircall, table Airtable « Appels commerciaux », 15 756 appels sur 3 mois :
 *    ended_at − started_at max 2 174 s (36,2 min), 99,9 % ≤ 1 595 s.
 * Une heure couvre le plus long avec une marge de 20 min ; au-delà, la reprise
 * de la nuit (JOURS_REPRISE jours) rattrape tout.
 */
export const RELECTURE_MS: Record<SourceAppels, number> = {
  flunter: 3_600_000,
  aircall: 3_600_000,
};

const JOUR_MS = 86_400_000;

type Fetch = (url: URL, init?: RequestInit) => Promise<Response>;

export type ResultatCollecte =
  | { statut: 'succes'; executionId: number; mode: ModeCollecte; lignes: number; avertissement: string | null }
  | { statut: 'non_configuree'; executionId: number; message: string };

type EntreeCollecte = {
  depotCollectes: DepotCollectes;
  creerDepot: () => DepotAppels;
  /** Variables d'environnement lues à l'exécution (process.env en production). */
  env: Record<string, string | undefined>;
  fetch?: Fetch;
  attendre?: (ms: number) => Promise<void>;
  maintenant?: () => Date;
  /**
   * Reprise longue lancée À LA MAIN (scripts/reprise-appels.ts) : mode « complete »
   * sur ce nombre de jours, au lieu du mode choisi par l'horaire. Jamais par la route.
   */
  repriseJours?: number;
};

/** Ce qu'une source lit dans [debut, fin) et la fonction qui l'enregistre. */
type Lecture = { rendus: number; dansFenetre: number; enregistrer: (depot: DepotAppels) => Promise<void> };

function message(erreur: unknown): string {
  return erreur instanceof Error ? erreur.message : String(erreur);
}

function messageNonConfiguree(source: SourceAppels, absentes: string[]): string {
  const variables =
    absentes.length === 1
      ? `variable d’environnement ${absentes[0]} absente`
      : `variables d’environnement ${absentes.slice(0, -1).join(', ')} et ${absentes.at(-1)} absentes`;
  const q12 = absentes.some((v) => v.startsWith('AIRCALL_')) ? ' (Q12)' : '';
  return `collecte ${source} : non configurée, ${variables}${q12}`;
}

/** Fenêtre lue : la reprise relit JOURS_REPRISE jours ; l'incrémentale repart de la dernière réussite moins la relecture. */
export function fenetreCollecte(
  source: SourceAppels,
  mode: ModeCollecte,
  maintenant: Date,
  debutDerniereReussite: Date | null,
  joursReprise: number = JOURS_REPRISE,
): { debut: Date; fin: Date } {
  const reprise = new Date(maintenant.getTime() - joursReprise * JOUR_MS);
  if (mode === 'complete' || debutDerniereReussite === null) return { debut: reprise, fin: maintenant };
  return { debut: new Date(debutDerniereReussite.getTime() - RELECTURE_MS[source]), fin: maintenant };
}

function resumerAnomalies(source: SourceAppels, anomalies: readonly AnomalieAppels[]): string | null {
  const miennes = anomalies.filter((a) => a.source === source);
  if (miennes.length === 0) return null;
  const appels = miennes.reduce((n, a) => n + a.nb_appels, 0);
  return `${source} : ${miennes.length} utilisateur${miennes.length > 1 ? 's' : ''} sans correspondance dans la table Commerciaux, ${appels} appels sortants non rattachés sur 30 jours`;
}

async function executerCollecteAppels<C extends { secretHachage: string }>(
  source: SourceAppels,
  entree: EntreeCollecte,
  config: C | VariablesAbsentes,
  lire: (config: C, hacher: (numero: unknown) => string | null, fenetre: { debut: Date; fin: Date }) => Promise<Lecture>,
): Promise<ResultatCollecte> {
  const maintenant = (entree.maintenant ?? (() => new Date()))();

  if ('absentes' in config) {
    const texte = messageNonConfiguree(source, config.absentes);
    let executionId: number;
    try {
      executionId = await entree.depotCollectes.ouvrirExecution(source);
    } catch (erreur) {
      throw new Error(`collecte ${source} : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
    }
    try {
      await entree.depotCollectes.terminerExecution(executionId, { statut: 'non_configuree', message: texte });
    } catch (erreur) {
      throw new Error(`collecte ${source} : clôture de l’exécution ${executionId} impossible : ${message(erreur)}`, { cause: erreur });
    }
    return { statut: 'non_configuree', executionId, message: texte };
  }

  let depot: DepotAppels;
  let mode: ModeCollecte;
  try {
    depot = entree.creerDepot();
    mode = entree.repriseJours !== undefined || (await depot.repriseCompleteDue(source)) ? 'complete' : 'incrementale';
  } catch (erreur) {
    throw new Error(`collecte ${source} : choix du mode impossible : ${message(erreur)}`, { cause: erreur });
  }

  let executionId: number;
  try {
    executionId = await entree.depotCollectes.ouvrirExecution(source, mode);
  } catch (erreur) {
    throw new Error(`collecte ${source} : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }

  let etape = 'préparation du hachage';
  try {
    const hacher = creerHacheurNumeros(config.secretHachage);

    etape = 'calcul de la fenêtre';
    const fenetre = fenetreCollecte(
      source,
      mode,
      maintenant,
      mode === 'complete' ? null : await depot.debutDerniereReussite(source),
      entree.repriseJours,
    );

    etape = 'lecture des appels';
    const lecture = await lire(config, hacher, fenetre);

    etape = 'contrôle de volume';
    const volume = await depot.controleVolume(source, fenetre.debut, fenetre.fin, lecture.dansFenetre);

    etape = 'enregistrement des appels';
    await lecture.enregistrer(depot);

    etape = 'contrôle du rattachement';
    const rattachement = resumerAnomalies(source, await depot.anomalies());
    const avertissement = [volume, rattachement].filter((a): a is string => a !== null).join(' ; ') || null;

    etape = 'clôture';
    await entree.depotCollectes.terminerExecution(executionId, { statut: 'succes', lignes: lecture.rendus, avertissement });
    return { statut: 'succes', executionId, mode, lignes: lecture.rendus, avertissement };
  } catch (erreur) {
    const texte = `collecte ${source} (${mode}), exécution ${executionId}, ${etape} : ${message(erreur)}`;
    if (etape !== 'clôture') {
      try {
        await entree.depotCollectes.terminerExecution(executionId, { statut: 'echec', message: texte });
      } catch (erreurCloture) {
        throw new Error(`${texte} ; clôture en échec impossible : ${message(erreurCloture)}`, { cause: erreur });
      }
    }
    throw new Error(texte, { cause: erreur });
  }
}

const dans = (instant: string, fenetre: { debut: Date; fin: Date }) => {
  const t = Date.parse(instant);
  return t >= fenetre.debut.getTime() && t < fenetre.fin.getTime();
};

/**
 * Collecte Flunter. Le filtre de l'API est par jour, dans un fuseau non documenté :
 * on demande un jour de marge de chaque côté de la fenêtre ; tout ce qui est rendu
 * est enregistré (upsert), le contrôle de volume ne compte que la fenêtre exacte.
 */
export function executerCollecteFlunter(entree: EntreeCollecte): Promise<ResultatCollecte> {
  return executerCollecteAppels('flunter', entree, lireConfigFlunter(entree.env), async (config, hacher, fenetre) => {
    const brutes = await lireAppelsFlunter({
      cle: config.cle,
      du: decalerJour(jourParis(fenetre.debut), -1),
      au: decalerJour(jourParis(fenetre.fin), 1),
      fetch: entree.fetch,
      attendre: entree.attendre,
    });
    const { appels, utilisateurs } = convertirAppelsFlunter(brutes, hacher);
    return {
      rendus: appels.length,
      dansFenetre: appels.filter((a) => !a.est_entrant && dans(a.debut, fenetre)).length,
      enregistrer: (depot) => depot.enregistrerFlunter(utilisateurs, appels),
    };
  });
}

/** Collecte Aircall : `from` / `to` exacts (UNIX), sortants seulement. */
export function executerCollecteAircall(entree: EntreeCollecte): Promise<ResultatCollecte> {
  return executerCollecteAppels('aircall', entree, lireConfigAircall(entree.env), async (config, hacher, fenetre) => {
    const brutes = await lireAppelsAircall({
      id: config.id,
      jeton: config.jeton,
      de: fenetre.debut,
      a: fenetre.fin,
      fetch: entree.fetch,
      attendre: entree.attendre,
      maintenant: entree.maintenant,
    });
    const { appels, utilisateurs } = convertirAppelsAircall(brutes, hacher);
    return {
      rendus: appels.length,
      dansFenetre: appels.filter((a) => dans(a.started_at, fenetre)).length,
      enregistrer: (depot) => depot.enregistrerAircall(utilisateurs, appels),
    };
  });
}
