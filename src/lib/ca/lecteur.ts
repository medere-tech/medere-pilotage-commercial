import { LIBELLES_SOURCES, estSource, type Source } from '@/lib/collecte/sources';
import { formaterDateHeureParis } from '@/lib/temps/paris';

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
  /** Null si n = 0 : l'écran affiche « Projection disponible demain ». */
  projection: string | null;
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
  bloc: 'equipe' | 'freelances' | 'non_rattache';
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

export type AnomalieAppels = { source: string; cleRattachement: string; nbAppels: number };

export type AnomalieCommercial = { nom: string | null; motif: string };

const MOTIFS: Record<string, string> = {
  perimetre_vide_ou_inconnu: 'Périmètre dashboard vide ou inconnu',
  nom_en_double: 'hubspot_name vide ou partagé avec un autre actif',
};

const JOUR = /^\d{4}-\d{2}-\d{2}$/;

/** Valeur du paramètre « jour » de l'adresse : un jour AAAA-MM-JJ valide, sinon null (le jour de Paris). */
export function jourDemande(valeur: string | string[] | undefined): string | null {
  if (typeof valeur !== 'string' || !JOUR.test(valeur)) return null;
  const date = new Date(`${valeur}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === valeur ? valeur : null;
}

function montant(valeur: unknown, contexte: string): string {
  // PostgREST rend un numeric en nombre JSON ; ce n'est qu'une mise en forme à deux décimales.
  if (typeof valeur === 'number' && Number.isFinite(valeur)) return valeur.toFixed(2);
  if (typeof valeur === 'string' && /^-?\d+\.\d{2}$/.test(valeur)) return valeur;
  throw new Error(`${contexte} : montant illisible`);
}

function montantOuNull(valeur: unknown, contexte: string): string | null {
  return valeur === null || valeur === undefined ? null : montant(valeur, contexte);
}

function jour(valeur: unknown, contexte: string): string {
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
      };
      return {
        lundi: jour(lignes[0]!.lundi, 'ca_semaine'),
        dimanche: jour(lignes[0]!.dimanche, 'ca_semaine'),
        lignes: lignes.map((l) => ligneCa(l, 'ca_semaine')),
        synthese,
      };
    },

    async etatCollectes(): Promise<EtatSource[]> {
      const lignes = await appeler('etat_collectes');
      return lignes
        .filter((l): l is LigneSql & { source: Source } => typeof l.source === 'string' && estSource(l.source))
        .map((l) => ({
          source: l.source,
          libelle: LIBELLES_SOURCES[l.source],
          derniereReussite: typeof l.derniere_reussite === 'string' ? formaterDateHeureParis(new Date(l.derniere_reussite)) : null,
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
            heurePremierAppel: (l.heure_premier_appel as string | null) ?? null,
            heureDernierAppel: (l.heure_dernier_appel as string | null) ?? null,
            nbAppels: Number(l.nb_appels),
            dureeTotaleSecondes: Number(l.duree_totale_secondes),
            nbDecroches: Number(l.nb_decroches),
            tauxDecrochePct: taux(l.taux_decroche_pct, 'activite_jour'),
            contactsUniques: Number(l.contacts_uniques),
            plusLongTrouSecondes: entierOuNull(l.plus_long_trou_secondes),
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

    /** Appels sortants sans commercial sur 30 jours (fonction SQL anomalies_appels) ; null : maintenant, heure de la base. */
    async anomaliesAppels(maintenant: Date | null = null): Promise<AnomalieAppels[]> {
      const lignes = await appeler('anomalies_appels', maintenant ? { p_maintenant: maintenant.toISOString() } : {});
      return lignes.map((l) => ({ source: String(l.source), cleRattachement: String(l.cle_rattachement), nbAppels: Number(l.nb_appels) }));
    },

    async anomalies(): Promise<AnomalieCommercial[]> {
      const lignes = await appeler('anomalies_commerciaux');
      return lignes.map((l) => ({ nom: (l.nom as string | null) ?? null, motif: MOTIFS[String(l.motif)] ?? String(l.motif) }));
    },
  };
}

export type LecteurTableauDeBord = ReturnType<typeof creerLecteurTableauDeBord>;
