import { formaterJour } from '@/lib/format/affichage';
import { PERIODES, type ClePeriode, type Historique } from '@/lib/kpi/periode';

type Props = { cle: ClePeriode; du: string; au: string; aujourdhui: string; historique: Historique | null; message: string | null };

/** « Dates libres » s'ouvre sur les dates déjà affichées. */
const adresse = (cle: ClePeriode, du: string, au: string) => (cle === 'personnalisee' && du !== '' && au !== '' ? `/kpi?${new URLSearchParams({ periode: cle, du, au })}` : `/kpi?periode=${cle}`);

/** Choix de la période : tout est dans l'adresse (liens et formulaire GET), donc retour arrière et partage. */
export function ChoixPeriode({ cle, du, au, aujourdhui, historique, message }: Props) {
  const debut = historique?.debutVentes ?? null;
  return (
    <div className="choix-vue">
      <nav aria-label="Période">
        <ul>
          {PERIODES.map((p) => (
            <li key={p.cle}>
              <a href={adresse(p.cle, du, au)} aria-current={p.cle === cle ? 'page' : undefined}>
                {p.libelle}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {cle === 'personnalisee' &&
        (historique !== null && debut !== null ? (
          <form action="/kpi" method="get" aria-label="Dates libres" className="carte dates-libres">
            <input type="hidden" name="periode" value="personnalisee" />
            <div>
              <label htmlFor="du">Du</label>
              <input id="du" name="du" type="date" required min={debut} max={aujourdhui} defaultValue={du} key={`du-${du}`} aria-describedby="limites-periode" />
            </div>
            <div>
              <label htmlFor="au">Au</label>
              <input id="au" name="au" type="date" required min={debut} max={aujourdhui} defaultValue={au} key={`au-${au}`} aria-describedby="limites-periode" />
            </div>
            <button type="submit" className="bouton bouton-fort">
              Appliquer
            </button>
            <p className="lecture" id="limites-periode">
              À partir du {formaterJour(debut)}, {historique.dureeMaxJours} jours au plus.{' '}
              {historique.debutAppels === null ? 'Les appels ne sont pas encore complets.' : `Appels complets depuis le ${formaterJour(historique.debutAppels)}.`}
            </p>
          </form>
        ) : (
          <p className="note">Dates libres indisponibles pour l’instant : l’historique disponible n’a pas pu être lu.</p>
        ))}
      {message !== null && (
        <p className="alerte" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}
