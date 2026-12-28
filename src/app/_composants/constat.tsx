import type { Phrase } from '@/lib/constats/phrases';
import type { Annuaire } from '@/lib/format/noms';

import { Reessayer, type Champs, type Ecran } from './carte-erreur';
import { Icone } from './icones';
import { TexteAvecNoms } from './nom';

const PERSONNE: Annuaire = new Map();

// Le deux-points ne commence jamais une ligne.
const propre = (t: string) => t.replaceAll(' :', '\u00a0:');

function Texte({ titre: t, accent: a, suite, classe = '', annuaire }: { titre: string; accent: string | null; suite: string | null; classe?: string; annuaire: Annuaire }) {
  const [titre, accent] = [propre(t), a === null ? null : propre(a)];
  const [avant, apres] = accent === null ? [titre, ''] : (titre.split(accent) as [string, string]);
  return (
    <>
      <p className={`constat-titre${classe}`}>
        {avant}
        {accent !== null && <em>{accent}</em>}
        {apres}
      </p>
      {suite !== null && (
        <p className={`constat-suite${classe}`}>
          <TexteAvecNoms texte={propre(suite)} annuaire={annuaire} />
        </p>
      )}
    </>
  );
}

/** Le constat d'un écran (C32, C40), choisi par la base : une phrase, son passage clé mis en valeur, puis quoi en faire. */
export function Constat({ phrase, annuaire = PERSONNE }: { phrase: Phrase | null; annuaire?: Annuaire }) {
  if (phrase === null) return <p role="alert">Constat non lu : la base n’a pas répondu.</p>;
  return (
    <div className="constat">
      <Texte {...phrase} annuaire={annuaire} classe={phrase.court ? ' hors-telephone' : ''} />
      {phrase.court && <Texte {...phrase.court} annuaire={annuaire} classe=" hors-ordinateur" />}
    </div>
  );
}

export function ConstatAttente() {
  return (
    <div>
      <p className="lecture" role="status">
        Lecture du constat en cours
      </p>
      <div className="squelette squelette-phrase" aria-hidden="true" />
    </div>
  );
}

/** Données en retard (maquette) : ce qui manque, ce qui reste juste, et un bouton qui recharge la page. */
export function BandeauRetard({ phrase, action, jour = null, champs }: { phrase: Phrase; action?: Ecran; jour?: string | null; champs?: Champs }) {
  const { titre, suite } = phrase.court ?? phrase;
  return (
    <div className="bandeau-retard" role="status">
      <Icone nom="horloge" />
      <div>
        <p className="hors-telephone">
          <b>{propre(phrase.titre)}</b> {phrase.suite}
        </p>
        <p className="hors-ordinateur">
          <b>{propre(titre)}</b>
          <span>{suite}</span>
        </p>
      </div>
      <Reessayer action={action} jour={jour} champs={champs} />
    </div>
  );
}

/**
 * Haut d'un écran : le bandeau si des données sont en retard, puis le constat. La base ne juge pas quand
 * les données de l'écran manquent (C32, C40) : le bandeau remplace alors le constat.
 */
export function ConstatEcran({ code, phrase, retard, annuaire, ...cible }: { code: string | undefined; phrase: Phrase | null; retard: Phrase | null; annuaire?: Annuaire; action?: Ecran; jour?: string | null; champs?: Champs }) {
  return (
    <>
      {retard !== null && <BandeauRetard phrase={retard} {...cible} />}
      {!(retard !== null && code === 'donnees_en_retard') && <Constat phrase={phrase} annuaire={annuaire} />}
    </>
  );
}
