import type { ReactNode } from 'react';

import { causeLisible } from '@/lib/alertes/controle-brief';
import type { JournalRegroupe } from '@/lib/alertes/journal';
import type { ControleBrief, ExecutionAlertes } from '@/lib/alertes/lecteur-pilotage';
import { accorder } from '@/lib/format/accords';
import { formaterHeure, formaterInstant, formaterJour } from '@/lib/format/affichage';
import { motifLisible } from '@/lib/format/motifs';

/** Ce que la page et le détail replié lisent du journal. */
export const JOURS_JOURNAL = 30;
export const NB_EXECUTIONS = 24;

function texteExecution(e: ExecutionAlertes): string {
  const debut = `Passage du ${formaterInstant(new Date(e.debut))}`;
  if (e.statut === 'en_cours') return `${debut} : en cours`;
  // Le message d'un échec est technique : il reste en base et dans les journaux du serveur.
  if (e.statut !== 'succes') return `${debut} : échec, à signaler à l’équipe technique`;
  const morceaux = [
    accorder(e.nbCreees ?? 0, 'évaluation', 'évaluations'),
    accorder(e.nbEnvoyees ?? 0, 'envoi', 'envois'),
    ...e.motifs.map((m) => motifLisible(m)),
    ...(e.message ? [motifLisible(e.message)] : []),
  ];
  return `${debut} : ${morceaux.join(' ; ')}`;
}

const SANS_CONTROLE: Record<string, string> = {
  week_end: 'week-end',
  jour_ferie: 'jour férié',
  brief_plus_tard: 'brief réglé plus tard dans la matinée',
};
const MESSAGE_CONTROLE: Record<string, string> = {
  non_configure: 'message non configuré',
  envoi_en_cours: 'envoi du message coupé avant la fin',
  envoye: 'message envoyé',
  echec: 'échec de l’envoi du message',
};

function texteControle(c: ControleBrief): string {
  const debut = `Contrôle du ${formaterJour(c.jour)}`;
  if (c.briefParti === null) return `${debut} : pas de contrôle, ${SANS_CONTROLE[c.motifNonControle ?? ''] ?? 'motif inconnu'}`;
  if (c.briefParti) return `${debut} : brief parti`;
  return `${debut} : brief non parti, ${causeLisible(c.cause)} ; ${MESSAGE_CONTROLE[c.statutEnvoi] ?? 'message non suivi'}`;
}

/** Contrôle du brief à 10 h 30 (lot 9.5) : son état et ses derniers passages. `null` : lecture impossible. */
export function ControlesBrief({ controles, configure }: { controles: ControleBrief[] | null; configure: boolean }) {
  return (
    <>
      <h3>Contrôle du brief à {formaterHeure('10:30')}</h3>
      <p className="note">
        État : {configure ? 'configuré' : 'non configuré'}. Si le brief n’est pas parti, l’équipe technique est prévenue sur Slack.
      </p>
      {controles === null ? (
        <p role="alert">Contrôles indisponibles : la base n’a pas répondu.</p>
      ) : controles.length === 0 ? (
        <p className="note">Aucun contrôle pour l’instant.</p>
      ) : (
        <ul>
          {controles.map((c) => (
            <li key={c.jour}>{texteControle(c)}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Contenu du bloc « Détail des évaluations » : évaluations sans alerte, stock de devis du départ, passages du moteur, contrôles du brief. */
export function Details({ journal, executions, controles }: { journal: JournalRegroupe; executions: ExecutionAlertes[] | null; controles: ReactNode }) {
  return (
    <>
      <p className="note">
        Évaluées chaque heure, heure de Paris. Aucune alerte ni brief si les ventes et les devis sont en retard ; aucune alerte d’appels (premier appel tardif, activité en baisse) si les
        appels sont en retard.
      </p>
      {journal.stockDevis > 0 && (
        <p className="note">
          {accorder(journal.stockDevis, 'devis déjà ancien', 'devis déjà anciens')} à la mise en service des alertes : jamais envoyé
          {journal.stockDevis > 1 ? 's' : ''}, à suivre dans la page Devis.
        </p>
      )}
      {journal.details.length === 0 ? (
        <p className="note">Aucune autre évaluation sur la période.</p>
      ) : (
        <ul className="journal">
          {journal.details.map((d) => (
            <li key={d.id}>
              <p>
                <strong>{d.titre}</strong> : {d.statut}
              </p>
              <pre className="message">{d.texte}</pre>
            </li>
          ))}
        </ul>
      )}
      <h3>Derniers passages</h3>
      {executions === null ? (
        <p role="alert">Passages non lus : la base n’a pas répondu.</p>
      ) : (
        <ul>
          {executions.map((e) => (
            <li key={e.id}>{texteExecution(e)}</li>
          ))}
        </ul>
      )}
      {controles}
    </>
  );
}
