import { jour, jourOuNull, montant, montantOuNull, uneDecimale, type AppelRpc } from '../ca/lecteur.ts';
import type { DisponibiliteN1 } from '../constats/phrases-periodes.ts';
import type { LigneConstat } from '../constats/phrases.ts';
import { formaterHeure } from '../format/affichage.ts';

/*
 * Lecture de Semaine en cours, Mois en cours et Historique (lot 9.2b). AUCUN calcul : chaque
 * chiffre vient d'une fonction SQL de la tranche 9.2a (règles C35 à C41) et n'est que mis en forme.
 */
type LigneSql = Record<string, unknown>;

export type Periode = 'semaine' | 'mois';
export type Statut = 'atteint' | 'non_atteint' | 'dans_le_rythme' | 'un_peu_en_retard' | 'decroche';
export type BlocPeriode = 'equipe' | 'freelances' | 'non_attribue' | 'en_attente' | 'total';

/** Une ligne d'avancement_par_personne (C35, C37). Null : pas encore disponible, jamais zéro. */
export type LignePeriode = {
  bloc: BlocPeriode;
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  ca: string;
  caWeekEnd: string;
  nbVentes: number;
  panierMoyen: string | null;
  objectif: string | null;
  atteintPct: string | null;
  resteAFaire: string | null;
  reperePct: string | null;
  statut: Statut | null;
  projection: string | null;
  joursAbsence: number;
  congeJusquau: string | null;
  retour: string | null;
};

type JourCa = { jour: string; etat: 'termine' | 'en_cours' | 'a_venir'; ouvre: boolean; ferie: string | null; journeeSpeciale: string | null; weekEnd: boolean; caEquipe: string | null };
export type JourSemaine = JourCa & { ilFaudrait: string | null };
export type JourMois = JourCa & { rythme: string | null; decroche: boolean; caN1: string | null; caTotal: string | null; rythmeTotal: string | null; caN1Total: string | null };

export type LigneRythme = {
  bloc: 'equipe' | 'freelances';
  ligne: 'commercial' | 'moyenne';
  commercialRecordId: string | null;
  nom: string | null;
  joursRetenus: number | null;
  joursAbsence: number | null;
  appelsParJour: string | null;
  dureeParJourSecondes: number | null;
  premierAppel: string | null;
  appelsASurveiller: boolean;
  dureeASurveiller: boolean;
  premierAppelASurveiller: boolean;
};

export type Statistiques = {
  bloc: 'equipe' | 'freelances';
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  derniereLundi: string | null;
  derniereCa: string | null;
  derniereObjectif: string | null;
  derniereCaN1: string | null;
  derniereEcartPct: string | null;
  meilleureLundi: string | null;
  meilleureCa: string | null;
  total: string | null;
  depuis: string | null;
  periodeComplete: boolean;
  nbSemainesComparees: number;
  ecartPct: string | null;
};

/** Chiffres clés de l'Historique pour toutes les ventes (historique_total). */
export type HistoriqueTotal = Pick<Statistiques, 'derniereCa' | 'derniereCaN1' | 'derniereEcartPct' | 'meilleureCa'>;

/** Une semaine de toutes les ventes (historique_hebdo_total). `objectif` : objectif mensuel total ramené à la semaine (C62). */
export type SemaineTotal = { lundi: string; ca: string | null; caN1: string | null; objectif: string | null };

export const STATUTS: readonly string[] = ['atteint', 'non_atteint', 'dans_le_rythme', 'un_peu_en_retard', 'decroche'];

const texteOuNull = (v: unknown) => (v as string | null) ?? null;
const entierOuNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function jourCa(l: LigneSql, f: string): JourCa {
  return {
    jour: jour(l.jour, f),
    etat: l.etat as JourCa['etat'],
    ouvre: l.ouvre === true,
    ferie: texteOuNull(l.ferie),
    journeeSpeciale: texteOuNull(l.journee_speciale),
    weekEnd: l.week_end === true,
    caEquipe: montantOuNull(l.ca_equipe, f),
  };
}

export function creerLecteurPeriodes(rpc: AppelRpc) {
  async function appeler(fonction: string, args: Record<string, unknown> = {}): Promise<LigneSql[]> {
    try {
      return (await rpc(fonction, args)) as LigneSql[];
    } catch (erreur) {
      throw new Error(`${fonction} : ${erreur instanceof Error ? erreur.message : String(erreur)}`, { cause: erreur });
    }
  }
  async function constat(fonction: string, args: Record<string, unknown>): Promise<LigneConstat> {
    const [l] = await appeler(fonction, args);
    if (!l) throw new Error(`${fonction} : aucune ligne`);
    return { code: String(l.code), valeurs: l.valeurs as LigneConstat['valeurs'] };
  }

  return {
    constat: (periode: Periode, jourChoisi: string) => constat('constat_periode', { p_periode: periode, p_jour: jourChoisi }),
    constatHistorique: () => constat('constat_historique', {}),

    async parPersonne(periode: Periode, jourChoisi: string): Promise<LignePeriode[]> {
      const f = 'avancement_par_personne';
      const lignes = await appeler(f, { p_periode: periode, p_jour: jourChoisi });
      if (lignes.length === 0) throw new Error(`${f} : aucune ligne`);
      return lignes.map((l) => {
        const statut = texteOuNull(l.statut);
        if (statut !== null && !STATUTS.includes(statut)) throw new Error(`${f} : statut « ${statut} » inconnu`);
        return {
          bloc: l.bloc as BlocPeriode,
          ligne: l.ligne as LignePeriode['ligne'],
          commercialRecordId: texteOuNull(l.commercial_record_id),
          nom: texteOuNull(l.nom),
          ca: montant(l.ca, f),
          caWeekEnd: montant(l.ca_week_end, f),
          nbVentes: Number(l.nb_ventes),
          panierMoyen: montantOuNull(l.panier_moyen, f),
          objectif: montantOuNull(l.objectif, f),
          atteintPct: uneDecimale(l.atteint_pct, f),
          resteAFaire: montantOuNull(l.reste_a_faire, f),
          reperePct: uneDecimale(l.repere_pct, f),
          statut: statut as Statut | null,
          projection: montantOuNull(l.projection, f),
          joursAbsence: entierOuNull(l.jours_absence) ?? 0,
          congeJusquau: jourOuNull(l.conge_jusquau, f),
          retour: jourOuNull(l.retour, f),
        };
      });
    },

    async joursSemaine(jourChoisi: string): Promise<JourSemaine[]> {
      const f = 'ca_semaine_par_jour';
      return (await appeler(f, { p_jour: jourChoisi })).map((l) => ({ ...jourCa(l, f), ilFaudrait: montantOuNull(l.il_faudrait, f) }));
    },

    async joursMois(jourChoisi: string): Promise<JourMois[]> {
      const f = 'courbe_mois_avec_total';
      return (await appeler(f, { p_jour: jourChoisi })).map((l) => ({ ...jourCa(l, f), rythme: montantOuNull(l.rythme, f), decroche: l.decroche === true, caN1: montantOuNull(l.ca_n1, f), caTotal: montantOuNull(l.ca_total, f), rythmeTotal: montantOuNull(l.rythme_total, f), caN1Total: montantOuNull(l.ca_n1_total, f) }));
    },

    async rythme(jourChoisi: string): Promise<LigneRythme[]> {
      const f = 'rythme_appels_semaine';
      return (await appeler(f, { p_jour: jourChoisi })).map((l) => ({
        bloc: l.bloc as LigneRythme['bloc'],
        ligne: l.ligne as LigneRythme['ligne'],
        commercialRecordId: texteOuNull(l.commercial_record_id),
        nom: texteOuNull(l.nom),
        joursRetenus: entierOuNull(l.jours_retenus),
        joursAbsence: entierOuNull(l.jours_absence),
        appelsParJour: uneDecimale(l.appels_par_jour, f),
        dureeParJourSecondes: entierOuNull(l.duree_par_jour_secondes),
        premierAppel: typeof l.premier_appel === 'string' ? formaterHeure(l.premier_appel) : null,
        appelsASurveiller: l.appels_a_surveiller === true,
        dureeASurveiller: l.duree_a_surveiller === true,
        premierAppelASurveiller: l.premier_appel_a_surveiller === true,
      }));
    },

    async statistiques(): Promise<Statistiques[]> {
      const f = 'historique_statistiques';
      return (await appeler(f)).map((l) => ({
        bloc: l.bloc as Statistiques['bloc'],
        ligne: l.ligne as Statistiques['ligne'],
        commercialRecordId: texteOuNull(l.commercial_record_id),
        nom: texteOuNull(l.nom),
        derniereLundi: jourOuNull(l.derniere_lundi, f),
        derniereCa: montantOuNull(l.derniere_ca, f),
        derniereObjectif: montantOuNull(l.derniere_objectif, f),
        derniereCaN1: montantOuNull(l.derniere_ca_n1, f),
        derniereEcartPct: uneDecimale(l.derniere_ecart_pct, f),
        meilleureLundi: jourOuNull(l.meilleure_lundi, f),
        meilleureCa: montantOuNull(l.meilleure_ca, f),
        total: montantOuNull(l.total, f),
        depuis: jourOuNull(l.depuis, f),
        periodeComplete: l.periode_complete === true,
        nbSemainesComparees: Number(l.nb_semaines_comparees),
        ecartPct: uneDecimale(l.ecart_pct, f),
      }));
    },

    /** Aucune semaine terminée et complète : aucun montant. */
    async historiqueTotal(): Promise<HistoriqueTotal> {
      const f = 'historique_total';
      const [l] = await appeler(f);
      return {
        derniereCa: montantOuNull(l?.derniere_ca, f),
        derniereCaN1: montantOuNull(l?.derniere_ca_n1, f),
        derniereEcartPct: uneDecimale(l?.derniere_ecart_pct, f),
        meilleureCa: montantOuNull(l?.meilleure_ca, f),
      };
    },

    async semainesTotal(): Promise<SemaineTotal[]> {
      const f = 'historique_hebdo_total';
      return (await appeler(f)).map((l) => ({ lundi: jour(l.lundi, f), ca: montantOuNull(l.ca, f), caN1: montantOuNull(l.ca_n1, f), objectif: montantOuNull(l.objectif, f) }));
    },

    async disponibiliteN1(): Promise<DisponibiliteN1> {
      const f = 'disponibilite_n1';
      const [l] = await appeler(f);
      if (!l) throw new Error(`${f} : aucune ligne`);
      return { couverture: jourOuNull(l.couverture, f), semaines_a_partir_du: jourOuNull(l.semaines_a_partir_du, f), mois_a_partir_du: jourOuNull(l.mois_a_partir_du, f) };
    },
  };
}

export type LecteurPeriodes = ReturnType<typeof creerLecteurPeriodes>;
