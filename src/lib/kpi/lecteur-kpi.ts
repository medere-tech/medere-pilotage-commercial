import { jourOuNull, montant, montantOuNull, uneDecimale, type AppelRpc } from '../ca/lecteur.ts';
import type { LigneConstat } from '../constats/phrases.ts';
import { STATUTS, type LignePeriode, type Statut } from '../periodes/lecteur.ts';
import { jourParis } from '../temps/paris.ts';

import { TAILLE_PAGE } from './pagination.ts';
import type { DemandePeriode, Historique } from './periode.ts';

/*
 * Lecture de la vue détaillée (lot 6, lot 8). AUCUN calcul : chaque chiffre vient d'une
 * fonction SQL (taux_desinscription, ca_par_dimension, parts_type_client, jours_sans_vente,
 * variable_estime, clients_non_appeles, reglages_kpi ; conversion_appels au lot 8 ; règles C43 à
 * C48 au lot 9.3.1b) et n'est que mis en forme pour React.
 */

type LigneSql = Record<string, unknown>;

export type Dimension = 'format' | 'specialite';

type Identite = { bloc: string; ligne: 'commercial' | 'total'; commercialRecordId: string | null; nom: string | null };

export type TauxDesinscription = {
  periode: {
    debut: string;
    fin: string;
    mure: boolean;
    /** Jours de la période déjà commencés, et parmi eux ceux de moins de `delaiJours` (mention « Provisoire », C22). */
    jours: number;
    joursRecents: number;
    delaiJours: number;
  } | null;
  lignes: (Identite & {
    montantInscrit: string;
    montantDesinscrit: string;
    tauxMontantPct: string | null;
    nbInscriptions: number;
    nbDesinscriptions: number;
    tauxNombrePct: string | null;
  })[];
};

export type LigneDimension = Identite & { valeur: string | null; ca: string; nbTransactions: number };

export type ClientsParType =
  | { disponible: false; motif: string }
  | { disponible: true; lignes: (Identite & { clientRattache: boolean; typeClient: string | null; ca: string; nbClients: number; nbTransactions: number; /** Part du CA du même périmètre ; null si ce CA est nul ou négatif. */ partPct: string | null })[] };

export type LigneJoursSansVente = {
  bloc: string;
  commercialRecordId: string;
  nom: string | null;
  derniereVente: string | null;
  debutSerie: string | null;
  nbJours: number;
  aucuneVenteFenetre: boolean;
};

export type VariableEstime = {
  periode: { debut: string; fin: string; tauxPct: string } | null;
  lignes: { ligne: 'commercial' | 'total'; commercialRecordId: string | null; nom: string | null; caNet: string; variable: string }[];
};

export type ClientsNonAppeles =
  | { disponible: false; motif: string; seuilJours: number }
  | {
      disponible: true;
      /** Année N-1 (lot 8), tirée de la date du jour à Paris par la fonction SQL. */
      anneeReference: number;
      seuilJours: number;
      depuis: string;
      aircallDepuis: string | null;
      flunterDepuis: string | null;
      couvertureComplete: boolean;
      /** Plus récente des deux dates de début ; null si une source n'a aucun appel. */
      couvertureDepuis: string | null;
      sourceLimitante: 'aircall' | 'flunter';
      lignes: (Identite & {
        nbClients: number;
        nbAppeles: number;
        nbNonAppeles: number;
        nbJamaisAppeles: number;
        nbNumeroInexploitable: number;
      })[];
    };

export type Conversion = {
  periode: { debut: string; fin: string; joursMurs: number; dernierJourMur: string | null };
} & (
  | { disponible: false; motif: string }
  | {
      disponible: true;
      lignes: (Identite & {
        nbContacts: number;
        nbConvertis: number;
        nbSansClient: number;
        nbNumeroPartage: number;
        tauxPct: string | null;
        partSansClientPct: string | null;
      })[];
    }
);

export type IndicateurDecroche =
  | 'conversion' | 'signature' | 'delai_signature' | 'devis_en_attente' | 'ca_par_heure' | 'clients_a_reinscrire'
  | 'clients_non_appeles' | 'desinscriptions_montant' | 'desinscriptions_nombre' | 'jours_sans_vente' | 'variable_estime';

/** Un indicateur d'une personne ou de l'équipe (ou_ca_decroche, C43). Le repère est décidé par la base. */
export type MesureDecroche = {
  valeur: string | null;
  base: number | null;
  nb: number | null;
  montant: string | null;
  nbDetail: number | null;
  repere: 'moins_bon' | 'meilleur' | null;
  motif: string | null;
  detailMotif: string | null;
};
export type LigneDecroche = Identite & { mesures: Record<IndicateurDecroche, MesureDecroche> };

export type Tranche = 'jusqu_a_7' | 'de_8_a_30' | 'de_31_a_90' | 'archives';
export type LigneAnciennete = Identite & { tranche: Tranche; nbDevis: number; montant: string };

export type LignePart = Identite & { type: 'valeur' | 'autres' | 'non_renseigne'; valeur: string | null; nbValeurs: number; ca: string; nbTransactions: number; partPct: string | null };

export type ClientPage = {
  /** Rang dans la liste entière de la personne, à partir de 1. */
  rang: number;
  clientRecordId: string;
  specialite: string | null;
  montantReference: string;
  /** Jours de Paris écoulés depuis le dernier appel connu ; null : aucun. */
  joursDepuisAppel: number | null;
  etatAppel: 'appele' | 'jamais' | 'sans_numero';
};

export type DevisPage = { rang: number; devisRecordId: string; montant: string; creeLe: string; ancienneteJours: number; /** Plus de 30 jours (C44). */ tresAncien: boolean };

export type PersonneSuivie = { commercialRecordId: string; nom: string; bloc: string; caSeulement: boolean };

export type CleEtape = 'appels_par_jour' | 'taux_decroche' | 'conversion' | 'signature' | 'panier_moyen' | 'premier_appel';
/** Une étape de l'appel à la vente (C52) ; l'écart, le motif et la plus forte baisse sont décidés par la base. */
export type Etape = {
  etape: CleEtape;
  valeur: number | null;
  avant: number | null;
  equipe: number | null;
  ecartPct: string | null;
  base: number;
  /** Numérateur, quand l'étape en a un (contacts convertis, devis signés). */
  nb: number | null;
  motif: 'non_suivi' | 'indisponible' | 'sans_donnee' | null;
  detailMotif: string | null;
  plusForteBaisse: boolean;
};
/** Situation d'aujourd'hui, calculée avec la fiche : le mois en cours, les jours ouvrés sans vente, le total des clients à réinscrire. */
export type MoisFiche = Pick<LignePeriode, 'ca' | 'objectif' | 'atteintPct' | 'reperePct' | 'statut'>;
export type SuiviFiche = { mois: MoisFiche | null; joursSansVente: number | null; clients: { disponible: boolean; anneeReference: number | null; montantReference: string | null } | null };
export type Fiche = { etapes: Etape[]; constat: LigneConstat; sujets: LigneConstat[]; suivi: SuiviFiche };

/** Le détail de la fiche, pour une personne (fiche_detail, lot 9.7a). */
export type DetailFiche = {
  /** null : les appels enregistrés ne permettent pas de le dire. */
  clientsNonAppeles: number | null;
  devisEnAttente: number;
  devisMontant: string;
  delaiSignatureJours: string | null;
  desinscriptionsMontantPct: string | null;
  desinscriptionsNombrePct: string | null;
  /** Jours de la période trop récents pour un taux définitif (C22). */
  desinscriptionsJoursRecents: number;
  desinscriptionsDelaiJours: number;
  /** null : le lien entre les ventes et les clients n'est pas disponible sur cette période. */
  ventes: { nb: number; sansClient: { nb: number; ca: string | null; partPct: string | null } } | null;
};

export type LigneCa = Identite & { ca: string; nbTransactions: number };

export type ReglageKpi = { cle: string; valeur: string; unite: string; libelle: string };

const entier = (v: unknown): number => Number(v);
const entierOuNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const texteOuNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function identite(l: LigneSql): Identite {
  return {
    bloc: String(l.bloc),
    ligne: l.ligne as Identite['ligne'],
    commercialRecordId: texteOuNull(l.commercial_record_id),
    nom: texteOuNull(l.nom),
  };
}

function lireSuivi(s: LigneSql, f: string): SuiviFiche {
  const [mois, clients] = [s.mois as LigneSql | null, s.clients as LigneSql | null];
  const statut = mois === null ? null : texteOuNull(mois.statut);
  if (statut !== null && !STATUTS.includes(statut)) throw new Error(`${f} : statut « ${statut} » inconnu`);
  return {
    mois: mois === null ? null : { ca: montant(mois.ca, f), objectif: montantOuNull(mois.objectif, f), atteintPct: uneDecimale(mois.atteint_pct, f), reperePct: uneDecimale(mois.repere_pct, f), statut: statut as Statut | null },
    joursSansVente: entierOuNull(s.jours_sans_vente),
    clients: clients === null ? null : { disponible: clients.disponible === true, anneeReference: entierOuNull(clients.annee_reference), montantReference: montantOuNull(clients.montant_reference, f) },
  };
}

export function creerLecteurKpi(rpc: AppelRpc) {
  async function appeler(fonction: string, args: Record<string, unknown> = {}): Promise<LigneSql[]> {
    try {
      return (await rpc(fonction, args)) as LigneSql[];
    } catch (erreur) {
      throw new Error(`${fonction} : ${erreur instanceof Error ? erreur.message : String(erreur)}`, { cause: erreur });
    }
  }
  const periodeArgs = (d: DemandePeriode, aujourdhui: string | null) => ({ p_periode: d.periode, p_jour: d.jour, p_du: d.du, ...(aujourdhui === null ? {} : { p_aujourdhui: aujourdhui }) });

  return {
    /** Bornes du choix de période (lot 8 ter). */
    async historique(): Promise<Historique> {
      const f = 'historique_kpi';
      const [l] = await appeler(f);
      if (!l) throw new Error(`${f} : réponse vide`);
      return { debutVentes: jourOuNull(l.debut_ventes, f), debutAppels: jourOuNull(l.debut_appels, f), dureeMaxJours: entier(l.duree_max_jours) };
    },

    async tauxDesinscription(demande: DemandePeriode, aujourdhui: string | null = null): Promise<TauxDesinscription> {
      const f = 'taux_desinscription';
      const lignes = await appeler(f, periodeArgs(demande, aujourdhui));
      const p = lignes[0];
      return {
        periode: p ? { debut: jourOuNull(p.debut, f)!, fin: jourOuNull(p.fin, f)!, mure: p.mure === true, jours: entier(p.jours_periode), joursRecents: entier(p.jours_recents), delaiJours: entier(p.delai_jours) } : null,
        lignes: lignes.map((l) => ({
          ...identite(l),
          montantInscrit: montant(l.montant_inscrit, f),
          montantDesinscrit: montant(l.montant_desinscrit, f),
          tauxMontantPct: uneDecimale(l.taux_montant_pct, f),
          nbInscriptions: entier(l.nb_inscriptions),
          nbDesinscriptions: entier(l.nb_desinscriptions),
          tauxNombrePct: uneDecimale(l.taux_nombre_pct, f),
        })),
      };
    },

    async caParDimension(dimension: Dimension, demande: DemandePeriode, aujourdhui: string | null = null): Promise<LigneDimension[]> {
      const f = 'ca_par_dimension';
      return (await appeler(f, { p_dimension: dimension, ...periodeArgs(demande, aujourdhui) })).map((l) => ({
        ...identite(l),
        valeur: texteOuNull(l.valeur),
        ca: montant(l.ca, f),
        nbTransactions: entier(l.nb_transactions),
      }));
    },

    async clientsParType(demande: DemandePeriode, aujourdhui: string | null = null): Promise<ClientsParType> {
      const f = 'parts_type_client';
      const lignes = await appeler(f, periodeArgs(demande, aujourdhui));
      if (lignes[0]?.disponible === false) return { disponible: false, motif: String(lignes[0].motif) };
      return {
        disponible: true,
        lignes: lignes.map((l) => ({
          ...identite(l),
          clientRattache: l.client_rattache === true,
          typeClient: texteOuNull(l.type_client),
          ca: montant(l.ca, f),
          nbClients: entier(l.nb_clients),
          nbTransactions: entier(l.nb_transactions),
          partPct: uneDecimale(l.part_pct, f),
        })),
      };
    },

    /** Appels sortants de l'équipe et des freelances, bornes comprises (C3, C4). */
    async appelsPeriode(debut: string, fin: string): Promise<{ bloc: string; nbAppels: number; nbDecroches: number }[]> {
      return (await appeler('appels_periode', { p_debut: debut, p_fin: fin })).map((l) => ({ bloc: String(l.bloc), nbAppels: entier(l.nb_appels), nbDecroches: entier(l.nb_decroches) }));
    },

    /** Nombre de jours ouvrés, journées spéciales retirées (C6, C34). */
    async nbJoursOuvres(debut: string, fin: string): Promise<number> {
      return (await appeler('jours_ouvres_activite', { p_debut: debut, p_fin: fin })).length;
    },

    async joursSansVente(jour: string | null = null): Promise<LigneJoursSansVente[]> {
      const f = 'jours_sans_vente';
      return (await appeler(f, { p_jour: jour })).map((l) => ({
        bloc: String(l.bloc),
        commercialRecordId: String(l.commercial_record_id),
        nom: texteOuNull(l.nom),
        derniereVente: jourOuNull(l.derniere_vente, f),
        debutSerie: jourOuNull(l.debut_serie, f),
        nbJours: entier(l.nb_jours),
        aucuneVenteFenetre: l.aucune_vente_fenetre === true,
      }));
    },

    async variableEstime(jour: string | null = null, aujourdhui: string | null = null): Promise<VariableEstime> {
      const f = 'variable_estime';
      const lignes = await appeler(f, aujourdhui === null ? { p_jour: jour } : { p_jour: jour, p_aujourdhui: aujourdhui });
      const p = lignes[0];
      return {
        periode: p ? { debut: jourOuNull(p.debut, f)!, fin: jourOuNull(p.fin, f)!, tauxPct: montant(p.taux_pct, f) } : null,
        lignes: lignes.map((l) => ({
          ligne: l.ligne as 'commercial' | 'total',
          commercialRecordId: texteOuNull(l.commercial_record_id),
          nom: texteOuNull(l.nom),
          caNet: montant(l.ca_net, f),
          variable: montant(l.variable, f),
        })),
      };
    },

    async clientsNonAppeles(maintenant: Date | null = null): Promise<ClientsNonAppeles> {
      const f = 'clients_non_appeles';
      const lignes = await appeler(f, maintenant === null ? {} : { p_maintenant: maintenant.toISOString() });
      const p = lignes[0];
      if (!p || p.disponible !== true) {
        return { disponible: false, motif: typeof p?.motif === 'string' ? p.motif : 'réponse vide', seuilJours: entier(p?.seuil_jours) };
      }
      return {
        disponible: true,
        anneeReference: entier(p.annee_reference),
        seuilJours: entier(p.seuil_jours),
        depuis: jourOuNull(p.depuis, f)!,
        aircallDepuis: jourOuNull(p.aircall_depuis, f),
        flunterDepuis: jourOuNull(p.flunter_depuis, f),
        couvertureComplete: p.couverture_complete === true,
        couvertureDepuis: jourOuNull(p.couverture_depuis, f),
        sourceLimitante: p.source_limitante === 'flunter' ? 'flunter' : 'aircall',
        lignes: lignes.map((l) => ({
          ...identite(l),
          nbClients: entier(l.nb_clients),
          nbAppeles: entier(l.nb_appeles),
          nbNonAppeles: entier(l.nb_non_appeles),
          nbJamaisAppeles: entier(l.nb_jamais_appeles),
          nbNumeroInexploitable: entier(l.nb_numero_inexploitable),
        })),
      };
    },

    async conversion(demande: DemandePeriode, maintenant: Date | null = null): Promise<Conversion> {
      const f = 'conversion_appels';
      const args = { ...periodeArgs(demande, null), ...(maintenant === null ? {} : { p_maintenant: maintenant.toISOString() }) };
      const lignes = await appeler(f, args);
      const p = lignes[0];
      if (!p) throw new Error(`${f} : réponse vide pour la période ${demande.periode}`);
      const bornes = {
        debut: jourOuNull(p.debut, f)!,
        fin: jourOuNull(p.fin, f)!,
        joursMurs: entier(p.jours_murs),
        dernierJourMur: jourOuNull(p.dernier_jour_mur, f),
      };
      if (p.disponible !== true) return { periode: bornes, disponible: false, motif: typeof p.motif === 'string' ? p.motif : 'motif absent' };
      return {
        periode: bornes,
        disponible: true,
        lignes: lignes.map((l) => ({
          ...identite(l),
          nbContacts: entier(l.nb_contacts),
          nbConvertis: entier(l.nb_convertis),
          nbSansClient: entier(l.nb_sans_client),
          nbNumeroPartage: entier(l.nb_numero_partage),
          tauxPct: uneDecimale(l.taux_pct, f),
          partSansClientPct: uneDecimale(l.part_sans_client_pct, f),
        })),
      };
    },

    /** Premier et dernier jour de la période, tels que les autres fonctions les calculent. */
    async bornes(d: DemandePeriode): Promise<{ debut: string; fin: string }> {
      const f = 'bornes_periode';
      const [l] = await appeler(f, periodeArgs(d, null));
      if (!l) throw new Error(`${f} : réponse vide`);
      return { debut: jourOuNull(l.debut, f)!, fin: jourOuNull(l.fin, f)! };
    },

    async caParLigne(debut: string, fin: string, aujourdhui: string): Promise<LigneCa[]> {
      const f = 'ca_par_ligne';
      return (await appeler(f, { p_debut: debut, p_fin: fin, p_aujourdhui: aujourdhui })).map((l) => ({ ...identite(l), ca: montant(l.ca, f), nbTransactions: entier(l.nb_transactions) }));
    },

    /** C43 : une entrée par personne, dans l'ordre de la base (équipe, freelances, puis total de l'équipe). */
    async ouCaDecroche(d: DemandePeriode): Promise<LigneDecroche[]> {
      const f = 'ou_ca_decroche';
      const personnes = new Map<string, LigneDecroche>();
      for (const l of await appeler(f, periodeArgs(d, null))) {
        const qui = identite(l);
        const cle = qui.commercialRecordId ?? qui.bloc;
        const p = personnes.get(cle) ?? { ...qui, mesures: {} as LigneDecroche['mesures'] };
        p.mesures[l.indicateur as IndicateurDecroche] = {
          valeur: uneDecimale(l.valeur, f),
          base: entierOuNull(l.base),
          nb: entierOuNull(l.nb),
          montant: montantOuNull(l.montant, f),
          nbDetail: entierOuNull(l.nb_detail),
          repere: l.repere as MesureDecroche['repere'],
          motif: texteOuNull(l.motif),
          detailMotif: texteOuNull(l.detail_motif),
        };
        personnes.set(cle, p);
      }
      if (personnes.size === 0) throw new Error(`${f} : réponse vide`);
      return [...personnes.values()];
    },

    async constat(d: DemandePeriode): Promise<LigneConstat> {
      const f = 'constat_vue_detaillee';
      const [l] = await appeler(f, periodeArgs(d, null));
      if (!l) throw new Error(`${f} : réponse vide`);
      return { code: String(l.code), valeurs: l.valeurs as LigneConstat['valeurs'] };
    },

    async devisParAnciennete(): Promise<LigneAnciennete[]> {
      const f = 'devis_par_anciennete';
      return (await appeler(f)).map((l) => ({ ...identite(l), tranche: l.tranche as Tranche, nbDevis: entier(l.nb_devis), montant: montant(l.montant, f) }));
    },

    async parts(dimension: Dimension, d: DemandePeriode): Promise<LignePart[]> {
      const f = 'parts_par_dimension';
      return (await appeler(f, { p_dimension: dimension, ...periodeArgs(d, null) })).map((l) => ({
        ...identite(l),
        type: l.type as LignePart['type'],
        valeur: texteOuNull(l.valeur),
        nbValeurs: entier(l.nb_valeurs),
        ca: montant(l.ca, f),
        nbTransactions: entier(l.nb_transactions),
        partPct: uneDecimale(l.part_pct, f),
      }));
    },

    /** C46 : une page des clients à réinscrire d'une personne. Au-delà de la fin : aucune ligne, et un total inconnu (0). */
    async clientsAReinscrirePage(commercial: string, decalage: number): Promise<{ total: number; lignes: ClientPage[] }> {
      const f = 'clients_a_reinscrire_page';
      const lignes = await appeler(f, { p_commercial: commercial, p_limite: TAILLE_PAGE, p_decalage: decalage });
      return {
        total: entier(lignes[0]?.nb_total ?? 0),
        lignes: lignes.map((l) => ({
          rang: entier(l.rang),
          clientRecordId: String(l.client_record_id),
          specialite: texteOuNull(l.specialite),
          montantReference: montant(l.montant_reference ?? 0, f),
          joursDepuisAppel: entierOuNull(l.jours_depuis_appel),
          etatAppel: l.etat_appel as ClientPage['etatAppel'],
        })),
      };
    },

    /** C55 : une page des devis à relancer d'une personne, du plus ancien au plus récent. */
    async devisARelancerPage(commercial: string, decalage: number): Promise<{ total: number; montantTotal: string; lignes: DevisPage[] }> {
      const f = 'devis_a_relancer_page';
      const lignes = await appeler(f, { p_commercial: commercial, p_limite: TAILLE_PAGE, p_decalage: decalage });
      return {
        total: entier(lignes[0]?.nb_total ?? 0),
        montantTotal: montant(lignes[0]?.montant_total ?? 0, f),
        lignes: lignes.map((l) => ({
          rang: entier(l.rang),
          devisRecordId: String(l.devis_record_id),
          montant: montant(l.montant ?? 0, f),
          creeLe: jourParis(new Date(String(l.cree_le))),
          ancienneteJours: entier(l.anciennete_jours),
          tresAncien: l.tres_ancien === true,
        })),
      };
    },

    /** Personnes suivies, dans l'ordre des écrans : équipe, CA seulement, puis freelances. */
    async personnes(): Promise<PersonneSuivie[]> {
      return (await appeler('ordre_personnes')).map((l) => ({ commercialRecordId: String(l.commercial_record_id), nom: texteOuNull(l.nom) ?? 'Sans nom', bloc: String(l.bloc), caSeulement: l.perimetre === 'equipe_ca_seulement' }));
    },

    /** C52 à C54 : étapes, constat et sujets d'une personne ; null si elle n'est pas suivie. */
    async fiche(commercial: string, d: DemandePeriode): Promise<Fiche | null> {
      const f = 'fiche_commercial';
      const [l] = await appeler(f, { p_commercial: commercial, ...periodeArgs(d, null) });
      if (!l) return null;
      const nombre = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      return {
        etapes: (l.etapes as LigneSql[]).map((e) => ({
          etape: e.etape as CleEtape,
          valeur: nombre(e.valeur),
          avant: nombre(e.avant),
          equipe: nombre(e.equipe),
          ecartPct: uneDecimale(e.ecart_pct, f),
          base: entier(e.base),
          nb: entierOuNull(e.nb),
          motif: texteOuNull(e.motif) as Etape['motif'],
          detailMotif: texteOuNull(e.detail_motif),
          plusForteBaisse: e.plus_forte_baisse === true,
        })),
        constat: l.constat as LigneConstat,
        sujets: l.sujets as LigneConstat[],
        suivi: lireSuivi(l.suivi as LigneSql, f),
      };
    },

    /** Une seule ligne, pour une seule personne : rien n'est lu pour le reste de l'équipe. */
    async ficheDetail(commercial: string, d: DemandePeriode): Promise<DetailFiche> {
      const f = 'fiche_detail';
      const [l] = await appeler(f, { p_commercial: commercial, ...periodeArgs(d, null) });
      if (!l) throw new Error(`${f}(${commercial}) : réponse vide`);
      return {
        clientsNonAppeles: l.clients_non_appeles_connus === true ? entier(l.clients_non_appeles) : null,
        devisEnAttente: entier(l.devis_en_attente),
        devisMontant: montant(l.devis_montant, f),
        delaiSignatureJours: uneDecimale(l.delai_signature_jours, f),
        desinscriptionsMontantPct: uneDecimale(l.desinscriptions_montant_pct, f),
        desinscriptionsNombrePct: uneDecimale(l.desinscriptions_nombre_pct, f),
        desinscriptionsJoursRecents: entier(l.desinscriptions_jours_recents),
        desinscriptionsDelaiJours: entier(l.desinscriptions_delai_jours),
        ventes: l.types_connus === true ? { nb: entier(l.ventes), sansClient: { nb: entier(l.ventes_sans_client), ca: montantOuNull(l.ca_sans_client, f), partPct: uneDecimale(l.part_sans_client_pct, f) } } : null,
      };
    },

    async reglages(): Promise<ReglageKpi[]> {
      return (await appeler('reglages_kpi')).map((l) => ({
        cle: String(l.cle),
        valeur: montant(l.valeur, 'reglages_kpi'),
        unite: String(l.unite),
        libelle: String(l.libelle),
      }));
    },
  };
}

export type LecteurKpi = ReturnType<typeof creerLecteurKpi>;
