import { creerHacheurNumeros } from '../../appels/hachage.ts';
import { lireConfigAircall, lireConfigFlunter, type VariablesAbsentes } from '../../env/serveur.ts';
import { decalerJour, jourParis } from '../../temps/paris.ts';
import type { DepotCollectes, ModeCollecte, TypeExecution } from '../depot.ts';
import { convertirAppelsAircall, lireAppelsAircall, type LigneAircall, type UtilisateurAircall } from './aircall.ts';
import type { DepotAppels, SourceAppels, UtilisateurAppels } from './depot-appels.ts';
import { convertirAppelsFlunter, lireAppelsFlunter, type LigneFlunter, type UtilisateurFlunter } from './flunter.ts';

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
 *  - C25 : seuls les appels d'un utilisateur rattaché à un commercial actif (fonction
 *    SQL utilisateurs_rattachables) sont stockés ; les autres, et les appels sans
 *    utilisateur, sont ignorés sans avertissement (ADR-006, minimisation) ;
 *  - contrôle de volume avant l'écriture, sur les appels gardés : il devient
 *    l'avertissement de l'exécution, affiché à l'écran ;
 *  - toute erreur termine l'exécution en échec, avec la source, le mode, l'étape
 *    et l'identifiant technique ; les données précédentes restent intactes.
 * Le verrou (une seule exécution en cours par source) est tenu par la base (index
 * unique de `collect_runs`). Correctif 6 bis : l'exécution déclare son type ; une
 * reprise manuelle bat (BATTEMENT_MS) tant qu'elle lit, et la collecte horaire lancée
 * pendant une reprise vivante est « reportée » (motif au journal), sans conflit.
 */

/** Intervalle minimal entre deux battements d'une reprise (très en dessous des 15 minutes du verrou). */
export const BATTEMENT_MS = 60_000;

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
  | { statut: 'non_configuree'; executionId: number; message: string }
  /** Collecte horaire lancée pendant une reprise manuelle vivante : rien lu, motif au journal. */
  | { statut: 'reportee'; executionId: number; message: string };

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

/** Ce qu'une source a lu dans [debut, fin), déjà converti, avant le tri C25. */
type Lecture<U, A> = {
  utilisateurs: U[];
  appels: A[];
  cleUtilisateur: (u: U) => UtilisateurAppels;
  /** Clé de l'utilisateur d'un appel ; null : appel sans utilisateur (ignoré, C25). */
  cleAppel: (a: A) => string | null;
  dansFenetre: (a: A) => boolean;
  enregistrer: (depot: DepotAppels, utilisateurs: U[], appels: A[]) => Promise<void>;
};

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

async function executerCollecteAppels<C extends { secretHachage: string }, U, A>(
  source: SourceAppels,
  entree: EntreeCollecte,
  config: C | VariablesAbsentes,
  lire: (config: C, hacher: (numero: unknown) => string | null, fenetre: { debut: Date; fin: Date }, fetch: Fetch) => Promise<Lecture<U, A>>,
): Promise<ResultatCollecte> {
  const horloge = entree.maintenant ?? (() => new Date());
  const maintenant = horloge();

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

  const type: TypeExecution = entree.repriseJours !== undefined ? 'reprise' : 'horaire';
  let executionId: number;
  try {
    const ouverture = await entree.depotCollectes.ouvrirOuReporter(source, mode, type);
    if (ouverture.statut === 'reportee') return { statut: 'reportee', executionId: ouverture.id, message: ouverture.motif };
    executionId = ouverture.id;
  } catch (erreur) {
    throw new Error(`collecte ${source} : ouverture de l’exécution impossible : ${message(erreur)}`, { cause: erreur });
  }

  // Battement de cœur d'une reprise : au plus un par BATTEMENT_MS, à chaque requête à la
  // source et avant chaque écriture ; une reprise muette (requête bloquée) n'en émet aucun.
  let dernierSigne = maintenant.getTime();
  const battre = async () => {
    if (type !== 'reprise') return;
    const instant = horloge().getTime();
    if (instant - dernierSigne < BATTEMENT_MS) return;
    await entree.depotCollectes.battre(executionId);
    dernierSigne = instant;
  };
  const fetchSource: Fetch = async (url, init) => {
    await battre();
    return (entree.fetch ?? fetch)(url, init);
  };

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
    const lecture = await lire(config, hacher, fenetre, fetchSource);

    etape = 'tri des utilisateurs rattachés (C25)';
    await battre();
    const rattaches = await depot.utilisateursRattachables(lecture.utilisateurs.map(lecture.cleUtilisateur));
    const utilisateurs = lecture.utilisateurs.filter((u) => rattaches.has(lecture.cleUtilisateur(u).cle));
    const appels = lecture.appels.filter((a) => {
      const cle = lecture.cleAppel(a);
      return cle !== null && rattaches.has(cle);
    });

    etape = 'contrôle de volume';
    const avertissement = await depot.controleVolume(source, fenetre.debut, fenetre.fin, appels.filter(lecture.dansFenetre).length);

    etape = 'enregistrement des appels';
    await battre();
    await lecture.enregistrer(depot, utilisateurs, appels);

    etape = 'clôture';
    await entree.depotCollectes.terminerExecution(executionId, { statut: 'succes', lignes: appels.length, avertissement });
    return { statut: 'succes', executionId, mode, lignes: appels.length, avertissement };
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
  return executerCollecteAppels('flunter', entree, lireConfigFlunter(entree.env), async (config, hacher, fenetre, fetchSource) => {
    const brutes = await lireAppelsFlunter({
      cle: config.cle,
      du: decalerJour(jourParis(fenetre.debut), -1),
      au: decalerJour(jourParis(fenetre.fin), 1),
      fetch: fetchSource,
      attendre: entree.attendre,
    });
    const { appels, utilisateurs } = convertirAppelsFlunter(brutes, hacher);
    const lecture: Lecture<UtilisateurFlunter, LigneFlunter> = {
      utilisateurs,
      appels,
      cleUtilisateur: (u) => ({ cle: u.uuid, email: u.email }),
      cleAppel: (a) => a.flunter_user_uuid,
      dansFenetre: (a) => !a.est_entrant && dans(a.debut, fenetre),
      enregistrer: (depot, u, a) => depot.enregistrerFlunter(u, a),
    };
    return lecture;
  });
}

/** Collecte Aircall : `from` / `to` exacts (UNIX), sortants seulement. */
export function executerCollecteAircall(entree: EntreeCollecte): Promise<ResultatCollecte> {
  return executerCollecteAppels('aircall', entree, lireConfigAircall(entree.env), async (config, hacher, fenetre, fetchSource) => {
    const brutes = await lireAppelsAircall({
      id: config.id,
      jeton: config.jeton,
      de: fenetre.debut,
      a: fenetre.fin,
      fetch: fetchSource,
      attendre: entree.attendre,
      maintenant: entree.maintenant,
    });
    const { appels, utilisateurs } = convertirAppelsAircall(brutes, hacher);
    const lecture: Lecture<UtilisateurAircall, LigneAircall> = {
      utilisateurs,
      appels,
      cleUtilisateur: (u) => ({ cle: u.aircall_user_id, email: u.email }),
      cleAppel: (a) => a.aircall_user_id,
      dansFenetre: (a) => dans(a.started_at, fenetre),
      enregistrer: (depot, u, a) => depot.enregistrerAircall(u, a),
    };
    return lecture;
  });
}
