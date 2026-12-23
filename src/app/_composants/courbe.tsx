import { formaterEuros } from '@/lib/format/affichage';

/*
 * Courbe en SVG rendue côté serveur, sans librairie ni JavaScript dans le
 * navigateur (lot 4). Les valeurs arrivent de la base en texte au centime ; elles
 * ne sont converties en nombre ici que pour placer les points (géométrie), jamais
 * pour calculer un indicateur. Une valeur absente (null) coupe la ligne : elle
 * n'est jamais tracée à 0.
 *
 * Lisibilité : deux séries au plus, couleurs de la palette catégorielle validée
 * (bleu puis orange), la seconde en tirets pour ne pas dépendre de la couleur ;
 * légende, info-bulle native (<title>) sur chaque point, et tableau des valeurs.
 */

export type SerieCourbe = { nom: string; valeurs: (string | null)[] };

const LARGEUR = 640;
const HAUTEUR = 220;
const MARGE = { gauche: 72, droite: 12, haut: 12, bas: 30 };
const CLASSES = ['serie-1', 'serie-2'] as const;

const AXE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });

function segments(points: ({ x: number; y: number } | null)[]): string[] {
  const resultat: string[] = [];
  let courant: string[] = [];
  for (const p of points) {
    if (p === null) {
      if (courant.length > 0) resultat.push(courant.join(' '));
      courant = [];
    } else {
      courant.push(`${courant.length === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
  }
  if (courant.length > 0) resultat.push(courant.join(' '));
  return resultat;
}

export function Courbe(props: { id: string; titre: string; description: string; abscisses: { cle: string; libelle: string }[]; series: SerieCourbe[] }) {
  const { id, titre, description, abscisses, series } = props;
  if (series.length === 0 || series.length > CLASSES.length) throw new Error(`Courbe « ${titre} » : 1 ou 2 séries attendues, ${series.length} reçues`);
  const nombres = series.flatMap((s) => s.valeurs.filter((v): v is string => v !== null).map(Number));
  const max = Math.max(0, ...nombres);
  const min = Math.min(0, ...nombres);
  const etendue = max - min || 1;
  const largeurUtile = LARGEUR - MARGE.gauche - MARGE.droite;
  const hauteurUtile = HAUTEUR - MARGE.haut - MARGE.bas;
  const x = (i: number) => MARGE.gauche + (abscisses.length <= 1 ? largeurUtile / 2 : (i * largeurUtile) / (abscisses.length - 1));
  const y = (v: number) => MARGE.haut + hauteurUtile - ((v - min) / etendue) * hauteurUtile;
  const graduations = [0, 1, 2, 3, 4].map((i) => min + (etendue * i) / 4);
  const pas = Math.max(1, Math.ceil(abscisses.length / 5));
  // Libellés de l'axe : assez espacés pour des dates entières, le dernier toujours écrit, calé à droite.
  const dernier = abscisses.length - 1;
  const ecrit = (i: number) => i === dernier || (i % pas === 0 && dernier - i >= pas);

  return (
    <figure className="courbe" aria-labelledby={`${id}-titre`}>
      <figcaption id={`${id}-titre`}>{titre}</figcaption>
      <svg viewBox={`0 0 ${LARGEUR} ${HAUTEUR}`} role="img" aria-label={`${titre}. ${description}`}>
        {graduations.map((g) => (
          <g key={g}>
            <line className="grille" x1={MARGE.gauche} x2={LARGEUR - MARGE.droite} y1={y(g)} y2={y(g)} />
            <text className="axe" x={MARGE.gauche - 6} y={y(g) + 4} textAnchor="end">
              {AXE.format(g)} €
            </text>
          </g>
        ))}
        {abscisses.map((a, i) =>
          ecrit(i) ? (
            <text key={a.cle} className="axe" x={x(i)} y={HAUTEUR - 8} textAnchor={i === dernier && i > 0 ? 'end' : 'middle'}>
              {a.libelle}
            </text>
          ) : null,
        )}
        {series.map((s, n) => {
          const points = s.valeurs.map((v, i) => (v === null ? null : { x: x(i), y: y(Number(v)) }));
          return (
            <g key={s.nom} className={CLASSES[n]}>
              {segments(points).map((d) => (
                <path key={d} d={d} className="trait" />
              ))}
              {points.map((p, i) =>
                p === null ? null : (
                  <g key={abscisses[i]!.cle}>
                    <circle cx={p.x} cy={p.y} r={4} className="point" />
                    <circle cx={p.x} cy={p.y} r={10} className="cible">
                      <title>{`${s.nom}, ${abscisses[i]!.libelle} : ${formaterEuros(s.valeurs[i]!)}`}</title>
                    </circle>
                  </g>
                ),
              )}
            </g>
          );
        })}
      </svg>
      <ul className="legende">
        {series.map((s, n) => (
          <li key={s.nom}>
            <svg width="28" height="10" aria-hidden="true" className={CLASSES[n]}>
              <line x1="0" x2="28" y1="5" y2="5" className="trait" />
            </svg>
            {s.nom}
          </li>
        ))}
      </ul>
      <details>
        <summary>Voir les valeurs</summary>
        <div className="defilement">
          <table>
            <thead>
              <tr>
                <th scope="col">Période</th>
                {series.map((s) => (
                  <th key={s.nom} scope="col" className="nombre">
                    {s.nom}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {abscisses.map((a, i) => (
                <tr key={a.cle}>
                  <th scope="row">{a.libelle}</th>
                  {series.map((s) => (
                    <td key={s.nom} className="nombre">
                      {s.valeurs[i] === null || s.valeurs[i] === undefined ? 'non disponible' : formaterEuros(s.valeurs[i]!)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
