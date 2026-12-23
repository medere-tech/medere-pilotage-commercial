import { Etiquette } from '@/app/_composants/icones';
import type { EtatSource } from '@/lib/ca/lecteur';
import type { Donnee, Fraicheur } from '@/lib/aujourdhui/lecteur';
import { anneeCourante, formaterHeure, formaterInstant } from '@/lib/format/affichage';
import { heureParis, jourParis } from '@/lib/temps/paris';

const NOMS: Record<Donnee, string> = { appels: 'Appels', ventes: 'Ventes', devis: 'Devis' };

/** « 11 h 41 » si c'est aujourd'hui à Paris, sinon la date entière : une heure seule ferait croire à une donnée du jour. */
export function quand(instant: string | null): string {
  if (instant === null) return 'jamais';
  const d = new Date(instant);
  return jourParis(d) === jourParis(new Date()) ? formaterHeure(heureParis(d)) : formaterInstant(d, anneeCourante());
}

/** Phrase courte de ce qui est en retard : « Appels en retard », « Ventes et devis en retard ». */
export function enRetard(fraicheur: readonly Fraicheur[]): string | null {
  const noms = fraicheur.filter((f) => f.enRetard).map((f) => NOMS[f.donnee]);
  if (noms.length === 0) return null;
  const liste = noms.map((n, i) => (i === 0 ? n : n.toLowerCase()));
  return `${liste.length === 1 ? liste[0] : `${liste.slice(0, -1).join(', ')} et ${liste.at(-1)}`} en retard`;
}

/** Heures de mise à jour, en tête d'écran. */
export function BandeauFraicheur({ fraicheur }: { fraicheur: Fraicheur[] | null }) {
  if (fraicheur === null) {
    return (
      <div className="fraicheur" role="status">
        <Etiquette ton="alerte" icone="attention">
          Heures de mise à jour non lues
        </Etiquette>
      </div>
    );
  }
  const retard = enRetard(fraicheur);
  return (
    <div className="fraicheur" role={retard ? 'status' : undefined}>
      {retard ? (
        <Etiquette ton="erreur" icone="attention">
          {retard}
        </Etiquette>
      ) : (
        <Etiquette ton="succes" icone="coche">
          À jour
        </Etiquette>
      )}
      {fraicheur.map((f) => (
        <span key={f.donnee}>
          {NOMS[f.donnee]} {quand(f.derniereMiseAJour)}
        </span>
      ))}
      <span>Prochaine mise à jour {quand(fraicheur[0]!.prochaineMiseAJour)}</span>
    </div>
  );
}

/** Même information en liste (page Plus). */
export function ListeFraicheur({ fraicheur }: { fraicheur: Fraicheur[] | null }) {
  if (fraicheur === null || fraicheur.length === 0) return <p role="alert">Heures de mise à jour non lues : la base n’a pas répondu.</p>;
  return (
    <dl className="lignes">
      {fraicheur.map((f) => (
        <div key={f.donnee}>
          <dt>{NOMS[f.donnee]}</dt>
          <dd>
            {quand(f.derniereMiseAJour)}
            {f.enRetard && ', en retard'}
          </dd>
        </div>
      ))}
      <div>
        <dt>Prochaine mise à jour</dt>
        <dd>{quand(fraicheur[0]!.prochaineMiseAJour)}</dd>
      </div>
    </dl>
  );
}

/** Détail par outil : ce qui n'est pas à jour, pas branché ou incomplet se voit d'ici. */
export function DetailOutils({ sources }: { sources: EtatSource[] | null }) {
  if (sources === null) return <p role="alert">Mises à jour non lues : la base n’a pas répondu.</p>;
  return (
    <>
      <dl className="lignes">
        {sources.map((s) => (
          <div key={s.source}>
            <dt>{s.libelle}</dt>
            <dd>{s.nonConfiguree ? <span className="etat-retard">pas encore branché, ses chiffres manquent</span> : <>{s.derniereReussite ?? 'jamais'}{s.enRetard && <span className="etat-retard">, en retard</span>}</>}</dd>
          </div>
        ))}
      </dl>
      {sources
        .filter((s) => s.avertissement !== null)
        .map((s) => (
          <p key={s.source} className="alerte">
            {s.libelle} : {s.avertissement}
          </p>
        ))}
    </>
  );
}
