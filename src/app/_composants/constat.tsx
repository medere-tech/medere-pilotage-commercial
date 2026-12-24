import type { Phrase } from '@/lib/constats/phrases-periodes';

import { Reessayer, type Champs, type Ecran } from './carte-erreur';

/**
 * Le constat d'un écran (C32, C40), choisi par la base : une phrase, son passage clé mis en valeur,
 * puis quoi en faire. `reessayer` : données en retard, avec un bouton qui recharge la page.
 */
export function Constat({ phrase, reessayer, action, jour = null, champs }: { phrase: Phrase | null; reessayer: boolean; action?: Ecran; jour?: string | null; champs?: Champs }) {
  if (phrase === null) return <p role="alert">Constat non lu : la base n’a pas répondu.</p>;
  // Le deux-points ne commence jamais une ligne.
  const [titre, accent, suite] = [phrase.titre, phrase.accent, phrase.suite].map((t) => t?.replaceAll(' :', '\u00a0:') ?? null) as [string, string | null, string | null];
  const [avant, apres] = accent === null ? [titre, ''] : (titre.split(accent) as [string, string]);
  return (
    <div className="constat" role={reessayer ? 'status' : undefined}>
      <p className="constat-titre">
        {avant}
        {accent !== null && <em>{accent}</em>}
        {apres}
      </p>
      {suite !== null && <p className="constat-suite">{suite}</p>}
      {reessayer && <Reessayer action={action} jour={jour} champs={champs} />}
    </div>
  );
}
