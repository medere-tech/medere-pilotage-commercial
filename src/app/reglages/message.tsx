import type { EtatAbsence } from '@/lib/absences/enregistrer';
import type { EtatJournee } from '@/lib/journees/enregistrer';

/** Résultat d'une saisie : accepté, ou refusé avec chaque raison. */
export function Message({ etat }: { etat: EtatAbsence | EtatJournee }) {
  if (!etat.message) return null;
  return (
    <div className={etat.statut === 'refuse' ? 'alerte' : 'message-ok'} role={etat.statut === 'refuse' ? 'alert' : 'status'}>
      <p>{etat.message}</p>
      {Object.values(etat.erreurs).map((e) => (
        <p className="message-erreur" key={e}>
          {e}
        </p>
      ))}
    </div>
  );
}
