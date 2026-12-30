import { LIBELLES_SOURCES, estSource, type Source } from '../collecte/sources.ts';
import { formaterHeure, formaterInstant } from '../format/affichage.ts';

/*
 * Lecture des écrans du CA. AUCUN calcul ici (CLAUDE.md) : chaque chiffre vient
 * d'une fonction SQL (migration du lot 2) et n'est que mis en forme pour React.
 * Le transport est injecté : `supabase.rpc` en production (lecteur-supabase.ts),
 * une base de test sérialisée comme PostgREST ailleurs.
 */

export type AppelRpc = (fonction: string, args: Record<string, unknown>) => Promise<unknown[]>;

export type Bloc = 'equipe' | 'freelances' | 'non_attribue' | 'en_attente' | 'total';

export type LigneCa = {
  bloc: Bloc;
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  perimetre: string | null;
  /** Montant exact en texte, deux décimales (ex. « 12345.60 »). */
  ca: string;
  caWeekEnd: string;
  nbTransactions: number;
};

export type SyntheseSemaine = {
  aujourdhui: string;
  caEquipe: string;
  objectif: string | null;
  resteAFaire: string | null;
  joursOuvresSemaine: number;
  /** n : jours ouvrés de la semaine strictement avant aujourd'hui. */
  joursOuvresTermines: number;
  /** Jours ouvrés non terminés, aujourd'hui compris s'il est ouvré. */
  joursOuvresRestants: number;
  /** CA de l'équipe sur tous les jours terminés de la semaine. */
  caJoursTermines: string;
  /** CA des jours ouvrés terminés / n, arrondi pour l'affichage ; null si n = 0. */
  rythme: string | null;
  /** Null si n = 0 : l'écran affiche la date de projectionDisponibleLe. */
  projection: string | null;
  /** Lendemain du premier jour ouvré de la période : premier jour où la projection existe ; null sans jour ouvré. */
  projectionDisponibleLe: string | null;
};

/** Synthèse du mois (fonction synthese_mois, règle C12). */
export type SyntheseMois = {
  aujourdhui: string;
  caEquipe: string;
  joursOuvresPeriode: number;
  joursOuvresTermines: number;
  joursOuvresRestants: number;
  caJoursTermines: string;
  rythme: string | null;
  projection: string | null;
  projectionDisponibleLe: string | null;
};

/** Ligne de la vue mois (fonction ca_mois) : CA à date, ventes, panier (C13), objectif (null tant que Q7 est ouverte). */
export type LigneMois = LigneCa & { nbVentes: number; panierMoyen: string | null; objectif: string | null };

export type JourMois = { jour: string; ouvre: boolean; ferie: string | null; weekEnd: boolean; termine: boolean; caEquipe: string | null };

export type ReferenceComparaison = 'semaine_precedente' | 'semaine_n1' | 'mois_precedent' | 'mois_n1';

export type MotifSansComparaison = 'aucun_jour_ecoule' | 'semaine_absente_n1' | 'reference_non_couverte';

export type LigneComparaison = {
  /** « total » : toutes les ventes (lot 9.8). */
  bloc: 'equipe' | 'freelances' | 'non_attribue' | 'total';
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  ca: string;
  caReference: string | null;
  ecart: string | null;
  /** Pourcentage à une décimale ; null si la référence n'est pas strictement positive ou indisponible. */
  ecartPct: string | null;
};

/** Comparaison à périmètre égal (règle C15) : lignes de comparaison_ca et ligne de total, par comparaison_ca_avec_total. */
export type Comparaison = {
  reference: ReferenceComparaison;
  debut: string;
  fin: string;
  refDebut: string | null;
  refFin: string | null;
  /** Jours ouvrés terminés de la période en cours. */
  k: number;
  /** Jours ouvrés de la référence comparés (inférieur à k si la référence est plus courte). */
  kReference: number;
  dernierJour: string | null;
  refDernierJour: string | null;
  disponible: boolean;
  motif: MotifSansComparaison | null;
  couverture: string | null;
  lignes: LigneComparaison[];
};

export type SemaineHistorique = {
  lundi: string;
  semaineIso: number;
  anneeIso: number;
  enCours: boolean;
  disponible: boolean;
  lundiN1: string | null;
  n1Disponible: boolean;
  motifN1: MotifSansComparaison | null;
  bloc: 'equipe' | 'freelances';
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  /** Null : semaine non couverte (jamais 0). */
  ca: string | null;
  caN1: string | null;
  /** Premier jour couvert (réglage Q21 ou données, le plus tardif) ; null : rien n'est couvert. */
  couverture: string | null;
};

export type MoyenneActivite = {
  bloc: 'equipe' | 'freelances';
  commercialRecordId: string;
  nom: string | null;
  /** Une décimale, en texte ; null sans jour ouvré terminé. */
  appelsParJour: string | null;
  dureeParJourSecondes: number | null;
  heureMoyennePremierAppel: string | null;
  joursAvecAppel: number;
  appelsHorsJoursOuvres: number;
  dureeHorsJoursOuvresSecondes: number;
  /** Lot 8 bis (C27) : jours ouvrés terminés de la semaine moins les jours d'absence (diviseur des moyennes). */
  joursRetenus: number;
  /** Jours d'absence exclus des moyennes (jours ouvrés terminés seulement). */
  joursAbsence: number;
};

export type EtatSource = {
  source: Source;
  libelle: string;
  derniereReussite: string | null;
  enRetard: boolean;
  /** Dernière exécution « non configurée » : la clé manque (lot 3). */
  nonConfiguree: boolean;
  /** Avertissement de la dernière réussite (contrôle de volume, rattachement). */
  avertissement: string | null;
};

/** Une ligne d'activite_jour (migration du lot 3) : chaque valeur vient de la base, telle quelle. */
export type LigneActivite = {
  bloc: 'equipe' | 'freelances';
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  heurePremierAppel: string | null;
  heureDernierAppel: string | null;
  nbAppels: number;
  dureeTotaleSecondes: number;
  nbDecroches: number;
  /** Taux en texte à une décimale (« 60.0 »), null sans appel. */
  tauxDecrochePct: string | null;
  contactsUniques: number;
  plusLongTrouSecondes: number | null;
  /** Début du plus long trou (C29), « 11 h 41 ». */
  plusLongTrouDebut: string | null;
  /** Mêmes heures telles que la base les rend (« HH:MM »), pour placer la barre de la journée. */
  heuresBrutes: { premier: string | null; dernier: string | null; trouDebut: string | null };
};

export type LigneDevisJour = {
  bloc: 'equipe' | 'freelances' | 'non_attribue';
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  devisEnvoyes: number;
  montantEnvoyes: string;
  devisSignes: number;
  montantSignes: string;
};

export type AnomalieCommercial = { nom: string | null; motif: string };

const MOTIFS: Record<string, string> = {
  perimetre_vide_ou_inconnu: 'périmètre dans le dashboard vide ou inconnu',
  nom_en_double: 'nom vide ou partagé avec un autre commercial actif',
};

const JOUR = /^\d{4}-\d{2}-\d{2}$/;

/** Heure de la base (« HH:MM ») → « 11 h 41 » ; null si absente. */
const heure = (v: unknown): string | null => (typeof v === 'string' ? formaterHeure(v) : null);

/** Valeur du paramètre « jour » de l'adresse : un jour AAAA-MM-JJ valide, sinon null (le jour de Paris). */
export function jourDemande(valeur: string | string[] | undefined): string | null {
  if (typeof valeur !== 'string' || !JOUR.test(valeur)) return null;
  const date = new Date(`${valeur}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === valeur ? valeur : null;
}

export function montant(valeur: unknown, contexte: string): string {
  // PostgREST rend un numeric en nombre JSON ; ce n'est qu'une mise en forme à deux décimales.
  if (typeof valeur === 'number' && Number.isFinite(valeur)) return valeur.toFixed(2);
  if (typeof valeur === 'string' && /^-?\d+\.\d{2}$/.test(valeur)) return valeur;
  throw new Error(`${contexte} : montant illisible`);
}

export function montantOuNull(valeur: unknown, contexte: string): string | null {
  return valeur === null || valeur === undefined ? null : montant(valeur, contexte);
}

export function jour(valeur: unknown, contexte: string): string {
  if (typeof valeur === 'string' && JOUR.test(valeur)) return valeur;
  throw new Error(`${contexte} : jour illisible`);
}

type LigneSql = Record<string, unknown>;

function entierOuNull(valeur: unknown): number | null {
  return valeur === null || valeur === undefined ? null : Number(valeur);
}

function taux(valeur: unknown, contexte: string): string | null {
  if (valeur === null || valeur === undefined) return null;
  // numeric(5,1) arrive en nombre JSON : mise en forme à une décimale, sans calcul.
  if (typeof valeur === 'number' && Number.isFinite(valeur)) return valeur.toFixed(1);
  if (typeof valeur === 'string' && /^\d+\.\d$/.test(valeur)) return valeur;
  throw new Error(`${contexte} : taux illisible`);
}

function seuil(valeur: unknown, contexte: string): string {
  // numeric(12,2) : « 30.00 » ou 30 → « 30 » ; une valeur décimale garde ses décimales.
  const texte = montant(valeur, contexte);
  return texte.endsWith('.00') ? texte.slice(0, -3) : texte;
}

export function jourOuNull(valeur: unknown, contexte: string): string | null {
  return valeur === null || valeur === undefined ? null : jour(valeur, contexte);
}

export function uneDecimale(valeur: unknown, contexte: string): string | null {
  if (valeur === null || valeur === undefined) return null;
  // numeric(12,1) arrive en nombre JSON : mise en forme à une décimale, sans calcul.
  if (typeof valeur === 'number' && Number.isFinite(valeur)) return valeur.toFixed(1);
  if (typeof valeur === 'string' && /^-?\d+\.\d$/.test(valeur)) return valeur;
  throw new Error(`${contexte} : valeur à une décimale illisible`);
}

/** Arguments d'une fonction SQL : « aujourd'hui » n'est transmis que pour une horloge simulée (tests, recette). */
function argsPeriode(jourChoisi: string | null, aujourdhui: string | null): Record<string, unknown> {
  return aujourdhui === null ? { p_jour: jourChoisi } : { p_jour: jourChoisi, p_aujourdhui: aujourdhui };
}

function ligneCa(l: LigneSql, fonction: string): LigneCa {
  return {
    bloc: l.bloc as Bloc,
    ligne: l.ligne as LigneCa['ligne'],
    commercialRecordId: (l.commercial_record_id as string | null) ?? null,
    nom: (l.nom as string | null) ?? null,
    perimetre: (l.perimetre as string | null) ?? null,
    ca: montant(l.ca, fonction),
    caWeekEnd: montant(l.ca_week_end, fonction),
    nbTransactions: Number(l.nb_transactions),
  };
}

export function creerLecteurTableauDeBord(rpc: AppelRpc) {
  async function appeler(fonction: string, args: Record<string, unknown> = {}): Promise<LigneSql[]> {
    try {
      return (await rpc(fonction, args)) as LigneSql[];
    } catch (erreur) {
      throw new Error(`${fonction} : ${erreur instanceof Error ? erreur.message : String(erreur)}`, { cause: erreur });
    }
  }

  return {
    async caJour(jourChoisi: string | null) {
      const lignes = await appeler('ca_jour', { p_jour: jourChoisi });
      if (lignes.length === 0) throw new Error('ca_jour : aucune ligne');
      return { jour: jour(lignes[0]!.jour, 'ca_jour'), lignes: lignes.map((l) => ligneCa(l, 'ca_jour')) };
    },

    async caSemaine(jourChoisi: string | null) {
      const [lignes, syntheses] = await Promise.all([
        appeler('ca_semaine', { p_jour: jourChoisi }),
        appeler('synthese_semaine', { p_jour: jourChoisi }),
      ]);
      const s = syntheses[0];
      if (lignes.length === 0 || !s) throw new Error('ca_semaine : aucune ligne');
      const synthese: SyntheseSemaine = {
        aujourdhui: jour(s.aujourdhui, 'synthese_semaine'),
        caEquipe: montant(s.ca_equipe, 'synthese_semaine'),
        objectif: montantOuNull(s.objectif, 'synthese_semaine'),
        resteAFaire: montantOuNull(s.reste_a_faire, 'synthese_semaine'),
        joursOuvresSemaine: Number(s.jours_ouvres_semaine),
        joursOuvresTermines: Number(s.jours_ouvres_termines),
        joursOuvresRestants: Number(s.jours_ouvres_restants),
        caJoursTermines: montant(s.ca_jours_termines, 'synthese_semaine'),
        rythme: montantOuNull(s.rythme, 'synthese_semaine'),
        projection: montantOuNull(s.projection, 'synthese_semaine'),
        projectionDisponibleLe: jourOuNull(s.projection_disponible_le, 'synthese_semaine'),
      };
      return {
        lundi: jour(lignes[0]!.lundi, 'ca_semaine'),
        dimanche: jour(lignes[0]!.dimanche, 'ca_semaine'),
        lignes: lignes.map((l) => ligneCa(l, 'ca_semaine')),
        synthese,
      };
    },

    /** Comparaison à périmètre égal (comparaison_ca_avec_total) ; null : aujourd'hui. */
    async comparaison(reference: ReferenceComparaison, jourChoisi: string | null, aujourdhui: string | null = null): Promise<Comparaison> {
      const f = 'comparaison_ca_avec_total';
      const lignes = await appeler(f, { p_reference: reference, ...argsPeriode(jourChoisi, aujourdhui) });
      const e = lignes[0];
      if (!e) throw new Error(`${f} : aucune ligne`);
      return {
        reference: e.reference as ReferenceComparaison,
        debut: jour(e.debut, f),
        fin: jour(e.fin, f),
        refDebut: jourOuNull(e.ref_debut, f),
        refFin: jourOuNull(e.ref_fin, f),
        k: Number(e.k),
        kReference: Number(e.k_reference),
        dernierJour: jourOuNull(e.dernier_jour, f),
        refDernierJour: jourOuNull(e.ref_dernier_jour, f),
        disponible: e.disponible === true,
        motif: (e.motif as MotifSansComparaison | null) ?? null,
        couverture: jourOuNull(e.couverture, f),
        lignes: lignes.map(
          (l): LigneComparaison => ({
            bloc: l.bloc as LigneComparaison['bloc'],
            ligne: l.ligne as LigneComparaison['ligne'],
            commercialRecordId: (l.commercial_record_id as string | null) ?? null,
            nom: (l.nom as string | null) ?? null,
            ca: montant(l.ca, f),
            caReference: montantOuNull(l.ca_reference, f),
            ecart: montantOuNull(l.ecart, f),
            ecartPct: uneDecimale(l.ecart_pct, f),
          }),
        ),
      };
    },

    /** Vue mois : lignes (ca_mois), synthèse C12 (synthese_mois) et CA par jour (ca_mois_par_jour). */
    async caMois(jourChoisi: string | null, aujourdhui: string | null = null) {
      const args = argsPeriode(jourChoisi, aujourdhui);
      const [lignes, syntheses, jours] = await Promise.all([appeler('ca_mois', args), appeler('synthese_mois', args), appeler('ca_mois_par_jour', args)]);
      const s = syntheses[0];
      if (lignes.length === 0 || !s) throw new Error('ca_mois : aucune ligne');
      const synthese: SyntheseMois = {
        aujourdhui: jour(s.aujourdhui, 'synthese_mois'),
        caEquipe: montant(s.ca_equipe, 'synthese_mois'),
        joursOuvresPeriode: Number(s.jours_ouvres_periode),
        joursOuvresTermines: Number(s.jours_ouvres_termines),
        joursOuvresRestants: Number(s.jours_ouvres_restants),
        caJoursTermines: montant(s.ca_jours_termines, 'synthese_mois'),
        rythme: montantOuNull(s.rythme, 'synthese_mois'),
        projection: montantOuNull(s.projection, 'synthese_mois'),
        projectionDisponibleLe: jourOuNull(s.projection_disponible_le, 'synthese_mois'),
      };
      return {
        debut: jour(lignes[0]!.debut, 'ca_mois'),
        fin: jour(lignes[0]!.fin, 'ca_mois'),
        lignes: lignes.map(
          (l): LigneMois => ({
            ...ligneCa(l, 'ca_mois'),
            nbVentes: Number(l.nb_ventes),
            panierMoyen: montantOuNull(l.panier_moyen, 'ca_mois'),
            objectif: montantOuNull(l.objectif, 'ca_mois'),
          }),
        ),
        synthese,
        jours: jours.map(
          (j): JourMois => ({
            jour: jour(j.jour, 'ca_mois_par_jour'),
            ouvre: j.ouvre === true,
            ferie: (j.ferie as string | null) ?? null,
            weekEnd: j.week_end === true,
            termine: j.termine === true,
            caEquipe: montantOuNull(j.ca_equipe, 'ca_mois_par_jour'),
          }),
        ),
      };
    },

    /** Historique hebdomadaire sur 52 semaines, superposé à N-1 (historique_hebdo) ; `commercial` : ses lignes seulement. */
    async historique(aujourdhui: string | null = null, commercial: string | null = null): Promise<SemaineHistorique[]> {
      const lignes = await appeler('historique_hebdo', { ...(aujourdhui === null ? {} : { p_aujourdhui: aujourdhui }), ...(commercial === null ? {} : { p_commercial: commercial }) });
      const f = 'historique_hebdo';
      return lignes.map((l) => ({
        lundi: jour(l.lundi, f),
        semaineIso: Number(l.semaine_iso),
        anneeIso: Number(l.annee_iso),
        enCours: l.en_cours === true,
        disponible: l.disponible === true,
        lundiN1: jourOuNull(l.lundi_n1, f),
        n1Disponible: l.n1_disponible === true,
        motifN1: (l.motif_n1 as MotifSansComparaison | null) ?? null,
        bloc: l.bloc as SemaineHistorique['bloc'],
        ligne: l.ligne as SemaineHistorique['ligne'],
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        nom: (l.nom as string | null) ?? null,
        ca: montantOuNull(l.ca, f),
        caN1: montantOuNull(l.ca_n1, f),
        couverture: jourOuNull(l.couverture, f),
      }));
    },

    /** Moyennes d'activité de la semaine (moyennes_activite_semaine). */
    async moyennesActivite(jourChoisi: string | null, aujourdhui: string | null = null) {
      const f = 'moyennes_activite_semaine';
      const lignes = await appeler(f, argsPeriode(jourChoisi, aujourdhui));
      if (lignes.length === 0) throw new Error(`${f} : aucune ligne`);
      return {
        lundi: jour(lignes[0]!.lundi, f),
        dimanche: jour(lignes[0]!.dimanche, f),
        joursOuvresTermines: Number(lignes[0]!.jours_ouvres_termines),
        lignes: lignes.map(
          (l): MoyenneActivite => ({
            bloc: l.bloc as MoyenneActivite['bloc'],
            commercialRecordId: String(l.commercial_record_id),
            nom: (l.nom as string | null) ?? null,
            appelsParJour: uneDecimale(l.appels_par_jour, f),
            dureeParJourSecondes: entierOuNull(l.duree_par_jour_secondes),
            heureMoyennePremierAppel: heure(l.heure_moyenne_premier_appel),
            joursAvecAppel: Number(l.jours_avec_appel),
            appelsHorsJoursOuvres: Number(l.appels_hors_jours_ouvres),
            dureeHorsJoursOuvresSecondes: Number(l.duree_hors_jours_ouvres_secondes),
            joursRetenus: Number(l.jours_retenus),
            joursAbsence: Number(l.jours_absence),
          }),
        ),
      };
    },

    async etatCollectes(): Promise<EtatSource[]> {
      const lignes = await appeler('etat_collectes');
      return lignes
        .filter((l): l is LigneSql & { source: Source } => typeof l.source === 'string' && estSource(l.source))
        .map((l) => ({
          source: l.source,
          libelle: LIBELLES_SOURCES[l.source],
          derniereReussite: typeof l.derniere_reussite === 'string' ? formaterInstant(new Date(l.derniere_reussite)) : null,
          enRetard: l.en_retard === true,
          nonConfiguree: l.non_configuree === true,
          avertissement: typeof l.avertissement === 'string' ? l.avertissement : null,
        }));
    },

    /** Activité téléphonique d'un jour de Paris (fonction SQL activite_jour) ; null : aujourd'hui. */
    async activiteJour(jourChoisi: string | null) {
      const lignes = await appeler('activite_jour', { p_jour: jourChoisi });
      if (lignes.length === 0) throw new Error('activite_jour : aucune ligne');
      return {
        jour: jour(lignes[0]!.jour, 'activite_jour'),
        seuilDecrocheSecondes: seuil(lignes[0]!.seuil_decroche_secondes, 'activite_jour'),
        lignes: lignes.map(
          (l): LigneActivite => ({
            bloc: l.bloc as LigneActivite['bloc'],
            ligne: l.ligne as LigneActivite['ligne'],
            commercialRecordId: (l.commercial_record_id as string | null) ?? null,
            nom: (l.nom as string | null) ?? null,
            heurePremierAppel: heure(l.heure_premier_appel),
            heureDernierAppel: heure(l.heure_dernier_appel),
            nbAppels: Number(l.nb_appels),
            dureeTotaleSecondes: Number(l.duree_totale_secondes),
            nbDecroches: Number(l.nb_decroches),
            tauxDecrochePct: taux(l.taux_decroche_pct, 'activite_jour'),
            contactsUniques: Number(l.contacts_uniques),
            plusLongTrouSecondes: entierOuNull(l.plus_long_trou_secondes),
            plusLongTrouDebut: heure(l.plus_long_trou_debut),
            heuresBrutes: {
              premier: (l.heure_premier_appel as string | null) ?? null,
              dernier: (l.heure_dernier_appel as string | null) ?? null,
              trouDebut: (l.plus_long_trou_debut as string | null) ?? null,
            },
          }),
        ),
      };
    },

    /** Devis du jour (fonction SQL devis_jour), par les blocs du CA. */
    async devisJour(jourChoisi: string | null) {
      const lignes = await appeler('devis_jour', { p_jour: jourChoisi });
      if (lignes.length === 0) throw new Error('devis_jour : aucune ligne');
      return {
        jour: jour(lignes[0]!.jour, 'devis_jour'),
        lignes: lignes.map(
          (l): LigneDevisJour => ({
            bloc: l.bloc as LigneDevisJour['bloc'],
            ligne: l.ligne as LigneDevisJour['ligne'],
            commercialRecordId: (l.commercial_record_id as string | null) ?? null,
            nom: (l.nom as string | null) ?? null,
            devisEnvoyes: Number(l.devis_envoyes),
            montantEnvoyes: montant(l.montant_envoyes, 'devis_jour'),
            devisSignes: Number(l.devis_signes),
            montantSignes: montant(l.montant_signes, 'devis_jour'),
          }),
        ),
      };
    },

    async anomalies(): Promise<AnomalieCommercial[]> {
      const lignes = await appeler('anomalies_commerciaux');
      return lignes.map((l) => ({ nom: (l.nom as string | null) ?? null, motif: MOTIFS[String(l.motif)] ?? String(l.motif) }));
    },
  };
}

export type LecteurTableauDeBord = ReturnType<typeof creerLecteurTableauDeBord>;
