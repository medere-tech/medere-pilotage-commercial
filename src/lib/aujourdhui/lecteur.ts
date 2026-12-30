import { jour, jourOuNull, montant, montantOuNull, uneDecimale, type AppelRpc } from '../ca/lecteur.ts';
import { STATUTS, type Statut } from '../periodes/lecteur.ts';
import type { LigneATraiter, LigneConstat, LigneQuiVaBien } from '../constats/phrases.ts';

/*
 * Lecture de l'écran Aujourd'hui (lot 9.1b). AUCUN calcul : chaque chiffre vient d'une
 * fonction SQL du lot 9.1a (règles C28 à C34) ou d'un lot précédent, et n'est que mis en forme.
 */
type LigneSql = Record<string, unknown>;

export type Donnee = 'appels' | 'ventes' | 'devis';
export type Fraicheur = { donnee: Donnee; derniereMiseAJour: string | null; enRetard: boolean; prochaineMiseAJour: string };

/** Avancement de l'équipe sur la semaine ou le mois (avancement_equipe, C12 et C28), ou des mêmes colonnes pour toutes les ventes. */
export type Avancement = {
  debut: string;
  fin: string;
  ca: string;
  objectif: string | null;
  atteintPct: string | null;
  resteAFaire: string | null;
  depassement: string | null;
  joursOuvres: number;
  joursOuvresEcoules: number;
  reperePct: string | null;
  projection: string | null;
  projectionDisponibleLe: string | null;
  feries: { jour: string; libelle: string }[];
};

/** Le CA total face à l'objectif mensuel total (avancement_total, C62). `moisSansObjectif` : le mois à saisir. */
export type AvancementTotal = Avancement & { statut: Statut | null; moisSansObjectif: string | null };

/** Jour ouvré précédent : CA de l'équipe et de toutes les ventes. */
export type JourPrecedent = { jour: string; caEquipe: string; caTotal: string };
export type LigneOrdre = { commercialRecordId: string; nom: string | null; perimetre: string; bloc: 'equipe' | 'freelances' };
export type PlusLongTrou = { bloc: 'equipe' | 'freelances'; nom: string | null; dureeSecondes: number };
export type SoirWeekEnd = {
  bloc: 'equipe' | 'freelances';
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  appelsSoir: number | null;
  appelsWeekEnd: number | null;
  ventesSoir: number;
  ventesWeekEnd: number;
};
export type PremierAppel = { commercialRecordId: string; tardif: boolean };

function entierOuNull(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

export function creerLecteurAujourdhui(rpc: AppelRpc) {
  async function appeler(fonction: string, args: Record<string, unknown> = {}): Promise<LigneSql[]> {
    try {
      return (await rpc(fonction, args)) as LigneSql[];
    } catch (erreur) {
      throw new Error(`${fonction} : ${erreur instanceof Error ? erreur.message : String(erreur)}`, { cause: erreur });
    }
  }

  const ligneAvancement = (l: LigneSql, ca: unknown, f: string): Avancement => ({
    debut: jour(l.debut, f),
    fin: jour(l.fin, f),
    ca: montant(ca, f),
    objectif: montantOuNull(l.objectif, f),
    atteintPct: uneDecimale(l.atteint_pct, f),
    resteAFaire: montantOuNull(l.reste_a_faire, f),
    depassement: montantOuNull(l.depassement, f),
    joursOuvres: Number(l.jours_ouvres),
    joursOuvresEcoules: Number(l.jours_ouvres_ecoules),
    reperePct: uneDecimale(l.repere_pct, f),
    projection: montantOuNull(l.projection, f),
    projectionDisponibleLe: jourOuNull(l.projection_disponible_le, f),
    feries: ((l.feries as LigneSql[] | null) ?? []).map((x) => ({ jour: jour(x.jour, f), libelle: String(x.libelle) })),
  });
  async function uneLigne(f: string, periode: 'semaine' | 'mois', jourChoisi: string | null): Promise<LigneSql> {
    const [l] = await appeler(f, jourChoisi === null ? { p_periode: periode } : { p_periode: periode, p_jour: jourChoisi });
    if (!l) throw new Error(`${f} : aucune ligne`);
    return l;
  }

  return {
    async fraicheur(): Promise<Fraicheur[]> {
      const lignes = await appeler('fraicheur_ecran');
      if (lignes.length === 0) throw new Error('fraicheur_ecran : aucune ligne');
      return lignes.map((l) => ({
        donnee: l.donnee as Donnee,
        derniereMiseAJour: (l.derniere_mise_a_jour as string | null) ?? null,
        // Fail-closed : tout ce qui n'est pas explicitement à jour est en retard.
        enRetard: l.en_retard !== false,
        prochaineMiseAJour: String(l.prochaine_mise_a_jour),
      }));
    },

    async constat(): Promise<LigneConstat> {
      const [l] = await appeler('constat_aujourdhui');
      if (!l) throw new Error('constat_aujourdhui : aucune ligne');
      return { code: String(l.code), valeurs: l.valeurs as LigneConstat['valeurs'] };
    },

    /** `jourChoisi` : un jour de la période voulue ; null, la période en cours. */
    async avancement(periode: 'semaine' | 'mois', jourChoisi: string | null = null): Promise<Avancement> {
      const f = 'avancement_equipe';
      const l = await uneLigne(f, periode, jourChoisi);
      return ligneAvancement(l, l.ca_equipe, f);
    },

    async avancementTotal(periode: 'semaine' | 'mois', jourChoisi: string | null = null): Promise<AvancementTotal> {
      const f = 'avancement_total';
      const l = await uneLigne(f, periode, jourChoisi);
      const statut = (l.statut as Statut | null) ?? null;
      if (statut !== null && !STATUTS.includes(statut)) throw new Error(`${f} : statut « ${statut} » inconnu`);
      return { ...ligneAvancement(l, l.ca, f), statut, moisSansObjectif: jourOuNull(l.mois_sans_objectif, f) };
    },

    async jourPrecedent(jourChoisi: string | null): Promise<JourPrecedent> {
      const f = 'ca_jour_precedent_avec_total';
      const [l] = await appeler(f, { p_jour: jourChoisi });
      if (!l) throw new Error(`${f} : aucune ligne`);
      return { jour: jour(l.jour, f), caEquipe: montant(l.ca_equipe, f), caTotal: montant(l.ca_total, f) };
    },

    async aTraiter(): Promise<(LigneATraiter & { commercialRecordId: string | null })[]> {
      return (await appeler('a_traiter')).map((l) => ({
        categorie: String(l.categorie),
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        nom: (l.nom as string | null) ?? null,
        retour: jourOuNull(l.retour, 'a_traiter'),
        motifs: l.motifs as LigneATraiter['motifs'],
      }));
    },

    async quiVaBien(): Promise<LigneQuiVaBien[]> {
      return (await appeler('ce_qui_va_bien')).map((l) => ({ fait: String(l.fait), nom: (l.nom as string | null) ?? null, valeurs: l.valeurs as LigneQuiVaBien['valeurs'] }));
    },

    async ordre(): Promise<LigneOrdre[]> {
      return (await appeler('ordre_personnes')).map((l) => ({
        commercialRecordId: String(l.commercial_record_id),
        nom: (l.nom as string | null) ?? null,
        perimetre: String(l.perimetre),
        bloc: l.bloc as LigneOrdre['bloc'],
      }));
    },

    /** Personne du plus long trou de chaque groupe (C29), déjà choisie par la base. */
    async plusLongsTrous(jourChoisi: string | null): Promise<PlusLongTrou[]> {
      return (await appeler('plus_long_trou_jour', { p_jour: jourChoisi })).map((l) => ({ bloc: l.bloc as PlusLongTrou['bloc'], nom: (l.nom as string | null) ?? null, dureeSecondes: Number(l.duree_secondes) }));
    },

    async soirWeekEnd(jourChoisi: string): Promise<SoirWeekEnd[]> {
      return (await appeler('soir_week_end', { p_debut: jourChoisi, p_fin: jourChoisi })).map((l) => ({
        bloc: l.bloc as SoirWeekEnd['bloc'],
        ligne: l.ligne as SoirWeekEnd['ligne'],
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        appelsSoir: entierOuNull(l.appels_soir),
        appelsWeekEnd: entierOuNull(l.appels_week_end),
        ventesSoir: Number(l.ventes_soir),
        ventesWeekEnd: Number(l.ventes_week_end),
      }));
    },

    /**
     * Premiers appels après l'heure limite, par la règle des alertes (C18) et sur les mêmes
     * jours qu'elles : jours ouvrés hors journées spéciales. Vide les autres jours.
     */
    async premiersAppels(jourChoisi: string): Promise<PremierAppel[]> {
      if ((await appeler('jours_ouvres_activite', { p_debut: jourChoisi, p_fin: jourChoisi })).length === 0) return [];
      return (await appeler('alertes_activite', { p_jour: jourChoisi })).map((l) => ({ commercialRecordId: String(l.commercial_record_id), tardif: l.premier_appel_tardif === true }));
    },

    /** Alertes déclenchées aujourd'hui : pastille du menu. */
    async nbAlertes(): Promise<number> {
      const [l] = await appeler('nb_alertes_du_jour');
      if (!l || !Number.isInteger(l.nb)) throw new Error('nb_alertes_du_jour : nombre attendu');
      return Number(l.nb);
    },
  };
}

export type LecteurAujourdhui = ReturnType<typeof creerLecteurAujourdhui>;
