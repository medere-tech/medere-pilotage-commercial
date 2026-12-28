import { jourOuNull, montant, uneDecimale, type AppelRpc } from '../ca/lecteur.ts';
import { jourParis } from '../temps/paris.ts';

/*
 * Lecture des écrans du lot 5 (devis en attente, signature C16, clients à réinscrire
 * C17, journal des alertes). AUCUN calcul : chaque chiffre vient d'une fonction SQL
 * de la migration du lot 5 et n'est que mis en forme pour React.
 */

type LigneSql = Record<string, unknown>;

export type LigneDevisEnAttente = {
  bloc: string;
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  nbDevis: number;
  montant: string;
  ancienneteMoyenneJours: string | null;
  ancienneteMaxJours: number | null;
};

export type DevisEnAttente = { devisRecordId: string; commercialRecordId: string | null; nom: string | null; bloc: string; montant: string; /** Jour de création, à Paris. */
  creeLe: string;
  ancienneteJours: number };

/** Devis envoyés trop anciens pour être relancés (C33) : hors des devis en attente et des relances. */
export type DevisArchives = { nb: number; montant: string; seuilJours: number; liste: (DevisEnAttente & { creeLe: string })[] };

export type PeriodeSignature = 'semaine' | 'mois' | '90_jours' | 'personnalisee';

export type LigneSignature = {
  periode: PeriodeSignature;
  debut: string;
  fin: string;
  bloc: string;
  ligne: 'commercial' | 'total';
  commercialRecordId: string | null;
  nom: string | null;
  nbCrees: number;
  nbSignes: number;
  tauxPct: string | null;
  delaiMoyenJours: string | null;
  nbSignesSansDate: number;
};

export type SyntheseClients =
  | { disponible: false; motif: string }
  | {
      disponible: true;
      anneeReference: number;
      lignes: {
        bloc: string;
        ligne: 'commercial' | 'total';
        commercialRecordId: string | null;
        nom: string | null;
        nbClients: number;
        nbReinscrits: number;
        nbAReinscrire: number;
        montantReference: string;
      }[];
    };

export type ClientAReinscrire = { clientRecordId: string; commercialRecordId: string | null; nom: string | null; bloc: string; montantReference: string };

export type LigneJournal = {
  id: number;
  regle: string;
  cle: string;
  periodeDebut: string | null;
  periodeFin: string | null;
  commercialRecordId: string | null;
  devisRecordId: string | null;
  declenchee: boolean;
  valeurs: Record<string, unknown>;
  evalueeLe: string;
  statutEnvoi: string;
  /** Sort réel de l'envoi : celui du brief pour une alerte partie dedans. */
  statutEffectif: string;
  envoyeLe: string | null;
  erreurEnvoi: string | null;
  briefId: number | null;
};

export type ExecutionAlertes = { id: number; debut: string; fin: string | null; statut: string; motifs: string[]; nbCreees: number | null; nbEnvoyees: number | null; message: string | null };

export type ControleBrief = { jour: string; motifNonControle: string | null; briefParti: boolean | null; cause: string | null; statutEnvoi: string };

export type ReglageAlerte = { cle: string; valeur: string; unite: string; libelle: string };

function entier(v: unknown): number {
  return Number(v);
}

function entierOuNull(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

export function creerLecteurPilotage(rpc: AppelRpc) {
  async function appeler(fonction: string, args: Record<string, unknown> = {}): Promise<LigneSql[]> {
    try {
      return (await rpc(fonction, args)) as LigneSql[];
    } catch (erreur) {
      throw new Error(`${fonction} : ${erreur instanceof Error ? erreur.message : String(erreur)}`, { cause: erreur });
    }
  }
  const instant = (maintenant: Date | null) => (maintenant === null ? {} : { p_maintenant: maintenant.toISOString() });

  return {
    async devisEnAttente(maintenant: Date | null = null): Promise<LigneDevisEnAttente[]> {
      return (await appeler('devis_en_attente', instant(maintenant))).map((l) => ({
        bloc: String(l.bloc),
        ligne: l.ligne as LigneDevisEnAttente['ligne'],
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        nom: (l.nom as string | null) ?? null,
        nbDevis: entier(l.nb_devis),
        montant: montant(l.montant, 'devis_en_attente'),
        ancienneteMoyenneJours: uneDecimale(l.anciennete_moyenne_jours, 'devis_en_attente'),
        ancienneteMaxJours: entierOuNull(l.anciennete_max_jours),
      }));
    },

    async listeDevisEnAttente(maintenant: Date | null = null): Promise<DevisEnAttente[]> {
      return (await appeler('devis_en_attente_liste', instant(maintenant))).map((l) => ({
        devisRecordId: String(l.devis_record_id),
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        nom: (l.nom as string | null) ?? null,
        bloc: String(l.bloc),
        montant: montant(l.montant ?? 0, 'devis_en_attente_liste'),
        creeLe: jourParis(new Date(String(l.cree_le))),
        ancienneteJours: entier(l.anciennete_jours),
      }));
    },

    async devisArchives(maintenant: Date | null = null): Promise<DevisArchives> {
      const [synthese, liste] = await Promise.all([appeler('devis_archives', instant(maintenant)), appeler('devis_archives_liste', instant(maintenant))]);
      const total = synthese.find((l) => l.bloc === 'total');
      if (!total) throw new Error('devis_archives : ligne total absente');
      return {
        nb: entier(total.nb_devis),
        montant: montant(total.montant, 'devis_archives'),
        seuilJours: entier(total.seuil_jours),
        liste: liste.map((l) => ({
          devisRecordId: String(l.devis_record_id),
          commercialRecordId: (l.commercial_record_id as string | null) ?? null,
          nom: (l.nom as string | null) ?? null,
          bloc: String(l.bloc),
          montant: montant(l.montant ?? 0, 'devis_archives_liste'),
          creeLe: jourParis(new Date(String(l.cree_le))),
          ancienneteJours: entier(l.anciennete_jours),
        })),
      };
    },

    async anomaliesDevis(): Promise<{ motif: string; nb: number }[]> {
      return (await appeler('anomalies_devis')).map((l) => ({ motif: String(l.motif), nb: entier(l.nb) }));
    },

    /** `du` : début d'une période personnalisée (C16 amendée, lot 9.3.1a). */
    async signature(periode: PeriodeSignature, jourChoisi: string | null = null, aujourdhui: string | null = null, du: string | null = null): Promise<LigneSignature[]> {
      const args = { p_periode: periode, p_jour: jourChoisi, p_du: du, ...(aujourdhui === null ? {} : { p_aujourdhui: aujourdhui }) };
      return (await appeler('signature_devis', args)).map((l) => ({
        periode,
        debut: jourOuNull(l.debut, 'signature_devis')!,
        fin: jourOuNull(l.fin, 'signature_devis')!,
        bloc: String(l.bloc),
        ligne: l.ligne as LigneSignature['ligne'],
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        nom: (l.nom as string | null) ?? null,
        nbCrees: entier(l.nb_crees),
        nbSignes: entier(l.nb_signes),
        tauxPct: uneDecimale(l.taux_pct, 'signature_devis'),
        delaiMoyenJours: uneDecimale(l.delai_moyen_jours, 'signature_devis'),
        nbSignesSansDate: entier(l.nb_signes_sans_date),
      }));
    },

    /** C17 amendée (lot 8) : `aujourdhui` (AAAA-MM-JJ) fixe N ; null = date du jour à Paris, en SQL. */
    async clientsAReinscrire(aujourdhui: string | null = null): Promise<SyntheseClients> {
      const lignes = await appeler('clients_a_reinscrire', aujourdhui === null ? {} : { p_aujourdhui: aujourdhui });
      const premiere = lignes[0];
      if (!premiere || premiere.disponible !== true) {
        return { disponible: false, motif: typeof premiere?.motif === 'string' ? premiere.motif : 'réponse vide' };
      }
      return {
        disponible: true,
        anneeReference: entier(premiere.annee_reference),
        lignes: lignes.map((l) => ({
          bloc: String(l.bloc),
          ligne: l.ligne as 'commercial' | 'total',
          commercialRecordId: (l.commercial_record_id as string | null) ?? null,
          nom: (l.nom as string | null) ?? null,
          nbClients: entier(l.nb_clients),
          nbReinscrits: entier(l.nb_reinscrits),
          nbAReinscrire: entier(l.nb_a_reinscrire),
          montantReference: montant(l.montant_reference, 'clients_a_reinscrire'),
        })),
      };
    },

    async listeClientsAReinscrire(aujourdhui: string | null = null): Promise<ClientAReinscrire[]> {
      return (await appeler('clients_a_reinscrire_liste', aujourdhui === null ? {} : { p_aujourdhui: aujourdhui })).map((l) => ({
        clientRecordId: String(l.client_record_id),
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        nom: (l.nom as string | null) ?? null,
        bloc: String(l.bloc),
        montantReference: montant(l.montant_reference ?? 0, 'clients_a_reinscrire_liste'),
      }));
    },

    async journal(jours = 30, maintenant: Date | null = null): Promise<LigneJournal[]> {
      return (await appeler('journal_alertes', { p_jours: jours, ...instant(maintenant) })).map((l) => ({
        id: entier(l.id),
        regle: String(l.regle),
        cle: String(l.cle),
        periodeDebut: (l.periode_debut as string | null) ?? null,
        periodeFin: (l.periode_fin as string | null) ?? null,
        commercialRecordId: (l.commercial_record_id as string | null) ?? null,
        devisRecordId: (l.devis_record_id as string | null) ?? null,
        declenchee: l.declenchee === true,
        valeurs: (l.valeurs as Record<string, unknown>) ?? {},
        evalueeLe: String(l.evaluee_le),
        statutEnvoi: String(l.statut_envoi),
        statutEffectif: String(l.statut_effectif),
        envoyeLe: (l.envoye_le as string | null) ?? null,
        erreurEnvoi: (l.erreur_envoi as string | null) ?? null,
        briefId: entierOuNull(l.brief_id),
      }));
    },

    async executions(nombre = 24): Promise<ExecutionAlertes[]> {
      return (await appeler('executions_alertes', { p_nombre: nombre })).map((l) => ({
        id: entier(l.id),
        debut: String(l.debut),
        fin: (l.fin as string | null) ?? null,
        statut: String(l.statut),
        motifs: Array.isArray(l.motifs) ? (l.motifs as string[]) : [],
        nbCreees: entierOuNull(l.nb_creees),
        nbEnvoyees: entierOuNull(l.nb_envoyees),
        message: (l.message as string | null) ?? null,
      }));
    },

    /** Jours ouvrés du calendrier du brief, bornes comprises, du plus ancien au plus récent (lot 9.4b). */
    async joursOuvres(debut: string, fin: string): Promise<string[]> {
      return (await appeler('jours_ouvres', { p_debut: debut, p_fin: fin })).map((l) => jourOuNull(l.jour, 'jours_ouvres')!);
    },

    /** Derniers contrôles du brief à 10 h 30 (lot 9.5), du plus récent au plus ancien. */
    async controlesBrief(nombre = 10): Promise<ControleBrief[]> {
      return (await appeler('controles_brief_recents', { p_nombre: nombre })).map((l) => ({
        jour: jourOuNull(l.jour, 'controles_brief_recents')!,
        motifNonControle: (l.motif_non_controle as string | null) ?? null,
        briefParti: (l.brief_parti as boolean | null) ?? null,
        cause: (l.cause as string | null) ?? null,
        statutEnvoi: String(l.statut_envoi),
      }));
    },

    async reglages(): Promise<ReglageAlerte[]> {
      return (await appeler('reglages_alertes')).map((l) => ({
        cle: String(l.cle),
        valeur: montant(l.valeur, 'reglages_alertes'),
        unite: String(l.unite),
        libelle: String(l.libelle),
      }));
    },
  };
}

export type LecteurPilotage = ReturnType<typeof creerLecteurPilotage>;
