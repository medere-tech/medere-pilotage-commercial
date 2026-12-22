import { jourOuNull, montant, uneDecimale, type AppelRpc } from '../ca/lecteur.ts';

import type { DemandePeriode, Historique } from './periode.ts';

/*
 * Lecture de la vue détaillée (lot 6, lot 8). AUCUN calcul : chaque chiffre vient d'une
 * fonction SQL (taux_desinscription, ca_par_dimension, clients_par_type, jours_sans_vente,
 * variable_estime, clients_non_appeles, reglages_kpi ; conversion_appels au lot 8) et
 * n'est que mis en forme pour React.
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
  | { disponible: true; lignes: (Identite & { clientRattache: boolean; typeClient: string | null; ca: string; nbClients: number; nbTransactions: number })[] };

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

export type ReglageKpi = { cle: string; valeur: string; unite: string; libelle: string };

const entier = (v: unknown): number => Number(v);
const texteOuNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function identite(l: LigneSql): Identite {
  return {
    bloc: String(l.bloc),
    ligne: l.ligne as Identite['ligne'],
    commercialRecordId: texteOuNull(l.commercial_record_id),
    nom: texteOuNull(l.nom),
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
      const f = 'clients_par_type';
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
        })),
      };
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
