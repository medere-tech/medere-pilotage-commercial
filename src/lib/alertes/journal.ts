import { anneeCourante, formaterHeure, formaterInstant, formaterJour } from '../format/affichage.ts';
import { motifLisible } from '../format/motifs.ts';
import { heureParis, jourParis } from '../temps/paris.ts';

import type { LigneJournal } from './lecteur-pilotage.ts';
import { formaterMessage } from './message.ts';

/*
 * Page Alertes (lot 8 ter) : le journal regroupé comme la directrice commerciale l'a reçu. Un message = un brief
 * (ses alertes sont dans son contenu) ou une alerte partie seule. Tout le reste (rien à
 * signaler, jamais envoyé) va dans le détail. Aucun calcul : regroupement et textes seuls.
 */
const REGLES: Record<string, string> = {
  equipe_mercredi: 'Équipe sous le seuil (mercredi)',
  baisse_n1: 'Baisse face à la même semaine de l’année précédente',
  devis_non_signe: 'Devis non signé',
  jours_sans_vente: 'Jours sans vente',
  premier_appel_tardif: 'Premier appel tardif',
  activite_en_baisse: 'Activité du jour en baisse',
  objectif_mi_mois: 'Objectif du mois à mi-mois',
};

/** Envois réels ou attendus : ces lignes sont des messages, pas du détail. */
const STATUTS_MESSAGE: Record<string, string> = {
  a_envoyer: 'en attente d’envoi',
  envoi_en_cours: 'envoi en cours',
  echec: 'échec de l’envoi sur Slack (trois essais au plus, un par heure)',
  expiree: 'pas d’envoi sur Slack : délai dépassé',
};

export type MessageRecu = { id: number; titre: string; statut: string; contenu: string; devis: string[] };
export type DetailEvaluation = { id: number; titre: string; statut: string; texte: string };
export type JournalRegroupe = { messages: MessageRecu[]; details: DetailEvaluation[]; stockDevis: number };

function contenu(l: LigneJournal): string {
  try {
    return formaterMessage({ id: l.id, regle: l.regle as never, cle: l.cle, commercial_record_id: l.commercialRecordId, valeurs: l.valeurs });
  } catch (erreur) {
    console.error(`journal des alertes, ligne ${l.id} : ${(erreur as Error).message}`);
    return 'Contenu illisible : à signaler à l’équipe technique.';
  }
}

export function regrouperJournal(lignes: LigneJournal[], annee: string = anneeCourante()): JournalRegroupe {
  const jourEvalue = (l: LigneJournal) => jourParis(new Date(l.evalueeLe));
  const titre = (l: LigneJournal) => (l.regle === 'brief_matin' ? `Brief du ${formaterJour(jourEvalue(l), annee)}` : `Alerte du ${formaterJour(jourEvalue(l), annee)}`);
  const estMessage = (l: LigneJournal) => l.declenchee && l.briefId === null && (l.statutEnvoi === 'envoye' || l.statutEnvoi in STATUTS_MESSAGE);
  const briefsMontres = new Set(lignes.filter((l) => l.regle === 'brief_matin' && estMessage(l)).map((l) => l.id));

  const statutMessage = (l: LigneJournal): string => {
    if (l.statutEnvoi !== 'envoye') return STATUTS_MESSAGE[l.statutEnvoi]!;
    const envoye = l.regle === 'brief_matin' ? 'envoyé sur Slack' : 'envoyée sur Slack';
    if (l.envoyeLe === null) return envoye;
    const envoi = new Date(l.envoyeLe);
    return jourParis(envoi) === jourEvalue(l) ? `${envoye} à ${formaterHeure(heureParis(envoi))}` : `${envoye} le ${formaterInstant(envoi, annee)}`;
  };
  const statutDetail = (l: LigneJournal): string => {
    if (!l.declenchee) return 'pas d’alerte';
    if (l.briefId !== null) return `dans le brief du ${formaterJour(jourEvalue(l), annee)}`;
    if (l.statutEnvoi === 'non_configure') return 'pas d’envoi : Slack n’était pas encore branché';
    return 'pas d’envoi sur Slack';
  };
  const texteDetail = (l: LigneJournal): string => {
    if (l.declenchee) return contenu(l);
    const qui = typeof l.valeurs.nom === 'string' ? `${l.valeurs.nom} : ` : '';
    return typeof l.valeurs.motif === 'string' ? `${qui}${motifLisible(l.valeurs.motif, annee)}.` : `${qui}seuil non franchi.`;
  };

  const messages: MessageRecu[] = [];
  const details: DetailEvaluation[] = [];
  let stockDevis = 0;
  for (const l of lignes) {
    if (estMessage(l)) {
      // Le brief ne donne que le compte des devis passés au-delà du seuil : leur détail va dans son bloc.
      const devis = l.regle === 'brief_matin' ? lignes.filter((d) => d.briefId === l.id && d.regle === 'devis_non_signe').map(contenu) : [];
      messages.push({ id: l.id, titre: titre(l), statut: statutMessage(l), contenu: contenu(l), devis });
    } else if (l.statutEnvoi === 'etat_initial') {
      stockDevis += 1;
    } else if (l.briefId === null || !briefsMontres.has(l.briefId)) {
      details.push({
        id: l.id,
        titre: l.regle === 'brief_matin' ? titre(l) : `${REGLES[l.regle] ?? 'Autre alerte'}, ${formaterJour(jourEvalue(l), annee)}`,
        statut: statutDetail(l),
        texte: texteDetail(l),
      });
    }
  }
  return { messages, details, stockDevis };
}
