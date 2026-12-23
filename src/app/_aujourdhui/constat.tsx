import { Reessayer } from '@/app/_composants/carte-erreur';
import { phraseConstat, type LigneConstat } from '@/lib/constats/phrases';

/** Le constat du jour (C32), choisi par la base : une phrase, son passage clé mis en valeur, puis quoi en faire. */
export function Constat({ constat, reessayer }: { constat: LigneConstat | null; reessayer: boolean }) {
  if (constat === null) return <p role="alert">Constat du jour non lu : la base n’a pas répondu.</p>;
  const { titre, accent, suite } = phraseConstat(constat);
  const [avant, apres] = accent === null ? [titre, ''] : (titre.split(accent) as [string, string]);
  return (
    <div className="constat" role={reessayer ? 'status' : undefined}>
      <p className="constat-titre">
        {avant}
        {accent !== null && <em>{accent}</em>}
        {apres}
      </p>
      {suite !== null && <p className="constat-suite">{suite}</p>}
      {reessayer && <Reessayer jour={null} />}
    </div>
  );
}
