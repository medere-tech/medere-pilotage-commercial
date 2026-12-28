import { Etiquette } from '@/app/_composants/icones';
import type { EtatSource } from '@/lib/ca/lecteur';
import type { Donnee, Fraicheur } from '@/lib/aujourdhui/lecteur';
import { anneeCourante, formaterHeure, formaterInstant } from '@/lib/format/affichage';
import { enumerer } from '@/lib/format/noms';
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
  return `${enumerer(liste)} en retard`;
}

/** La plus ancienne des heures, jamais la plus flatteuse. */
function laPlusAncienne(lignes: readonly Fraicheur[]): string | null {
  const instants = lignes.map((f) => f.derniereMiseAJour).filter((x) => x !== null);
  return instants.length === 0 ? null : quand(instants.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)));
}

/** Heures de mise à jour, en tête d'écran. */
export function BandeauFraicheur({ fraicheur, horsLigne = false }: { fraicheur: Fraicheur[] | null; horsLigne?: boolean }) {
  if (horsLigne) {
    return (
      <div className="fraicheur" role="status">
        <Etiquette ton="erreur" icone="attention">
          Hors ligne
        </Etiquette>
        {fraicheur !== null && fraicheur.length > 0 && <span>Dernières données reçues : {laPlusAncienne(fraicheur) ?? 'jamais'}</span>}
      </div>
    );
  }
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
  const justes = fraicheur.filter((f) => !f.enRetard);
  // Une seule heure pour les trois : écrite une fois, comme le matin dans la maquette.
  const heures = new Set(fraicheur.map((f) => quand(f.derniereMiseAJour)));
  const groupes = heures.size === 1 && retard === null ? [fraicheur] : fraicheur.map((f) => [f]);
  const ancienne = laPlusAncienne(retard === null ? fraicheur : justes); // téléphone, une ligne
  const nommer = (l: readonly Fraicheur[]) => enumerer(l.map((f, i) => (i === 0 ? NOMS[f.donnee] : NOMS[f.donnee].toLowerCase())));
  return (
    <div className="fraicheur" role={retard ? 'status' : undefined}>
      {retard ? (
        <Etiquette ton="alerte" icone="horloge">
          {retard}
        </Etiquette>
      ) : (
        <Etiquette ton="succes" icone="coche">
          À jour
        </Etiquette>
      )}
      {groupes.map((g) => (
        <span key={g[0]!.donnee} className={g[0]!.enRetard ? 'en-retard hors-telephone' : 'hors-telephone'}>
          {nommer(g)} {quand(g[0]!.derniereMiseAJour)}
        </span>
      ))}
      {retard === null && <span className="hors-telephone">Prochaine mise à jour {quand(fraicheur[0]!.prochaineMiseAJour)}</span>}
      {ancienne !== null && <span className="hors-ordinateur">{retard === null ? `${ancienne}, prochaine ${quand(fraicheur[0]!.prochaineMiseAJour).replace(/^(?=\d)/, 'à ')}` : `${nommer(justes)} ${ancienne}`}</span>}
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
