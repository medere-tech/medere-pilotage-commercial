import { formaterEuros, formaterEurosRonds } from '@/lib/format/affichage';

/*
 * Courbes en SVG rendues côté serveur, sans librairie ni JavaScript dans le navigateur. Les
 * valeurs arrivent de la base en texte au centime ; elles ne sont converties en nombre ici que
 * pour placer les points (géométrie), jamais pour calculer un indicateur. Une valeur absente
 * (null) coupe la ligne : elle n'est jamais tracée à 0.
 *
 * Deux tracés, un par taille d'écran, pour que les textes restent lisibles sur téléphone sans être
 * nombreux. Info-bulle native (<title>) sur chaque point, et tableau des valeurs exactes.
 */

export type PointCourbe = {
  cle: string;
  libelle: string;
  /** Textes de l'axe : null, rien d'écrit sous ce point. */
  axe: string | null;
  axeTelephone: string | null;
  /** Ce qu'on écrit dans le tableau quand la valeur manque. */
  siVide: string;
};
export type SerieCourbe = { nom: string; valeurs: (string | null)[] };

type Cadre = { largeur: number; hauteur: number; gauche: number; droite: number; haut: number; bas: number };
const ORDINATEUR: Cadre = { largeur: 1040, hauteur: 280, gauche: 64, droite: 14, haut: 14, bas: 30 };
const TELEPHONE: Cadre = { largeur: 330, hauteur: 230, gauche: 54, droite: 8, haut: 12, bas: 28 };

function chemins(points: ({ x: number; y: number } | null)[]): string[] {
  const resultat: string[] = [];
  let courant: string[] = [];
  for (const p of [...points, null]) {
    if (p !== null) courant.push(`${courant.length === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    else if (courant.length > 0) {
      resultat.push(courant.join(' '));
      courant = [];
    }
  }
  return resultat;
}

/** Ligne en marches : un palier par jour, le changement à mi-chemin. L'objectif change d'une semaine à l'autre, jamais en pente. */
function marches(points: ({ x: number; y: number } | null)[]): ({ x: number; y: number } | null)[] {
  return points.flatMap((p, i) => {
    const suivant = points[i + 1];
    if (p === null || !suivant || suivant.y === p.y) return [p];
    const x = (p.x + suivant.x) / 2;
    return [p, { x, y: p.y }, { x, y: suivant.y }];
  });
}

/** Graduations rondes (0, 1 000, 2 000…) qui contiennent toutes les valeurs. */
export function graduations(min: number, max: number): number[] {
  const brut = (max - min) / 4 || 1;
  const puissance = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 2.5, 5, 10].find((k) => k * puissance >= brut)! * puissance;
  const debut = Math.floor(min / pas);
  return Array.from({ length: Math.ceil(max / pas) - debut + 1 }, (_, i) => (debut + i) * pas);
}

function etendue(series: readonly SerieCourbe[]): [number, number] {
  const nombres = series.flatMap((s) => s.valeurs.filter((v): v is string => v !== null).map(Number));
  return [Math.min(0, ...nombres), Math.max(0, ...nombres)];
}

type Donnees = { points: PointCourbe[]; serie: SerieCourbe; reference: SerieCourbe | null; repere: SerieCourbe | null; marques: ReadonlySet<string>; avecPoints: boolean };

function Trace({ cadre: c, nom, classe, points, serie, reference, repere, marques, avecPoints }: Donnees & { cadre: Cadre; nom: string; classe: string }) {
  const telephone = c === TELEPHONE;
  const grille = graduations(...etendue([serie, ...(reference ? [reference] : []), ...(repere ? [repere] : [])]));
  const [min, max] = [grille[0]!, grille.at(-1)!];
  const largeur = c.largeur - c.gauche - c.droite;
  const x = (i: number) => c.gauche + (points.length <= 1 ? largeur / 2 : (i * largeur) / (points.length - 1));
  const y = (v: number) => c.haut + (1 - (v - min) / (max - min || 1)) * (c.hauteur - c.haut - c.bas);
  const place = (s: SerieCourbe) => s.valeurs.map((v, i) => (v === null ? null : { x: x(i), y: y(Number(v)) }));
  const principale = place(serie);
  const dernier = principale.reduce((trouve, p, i) => (p === null ? trouve : i), -1);
  // Montant sous un jour qui décroche, seulement si le précédent écrit est assez loin pour rester lisible.
  const montants = points.reduce<number[]>((ecrits, p, i) => (marques.has(p.cle) && principale[i] !== null && (ecrits.length === 0 || x(i) - x(ecrits.at(-1)!) >= 60) ? [...ecrits, i] : ecrits), []);
  return (
    <svg className={classe} viewBox={`0 0 ${c.largeur} ${c.hauteur}`} role="img" aria-label={nom}>
      {grille.map((g) => (
        <g key={g}>
          <line className={g === 0 ? 'base' : 'grille'} x1={c.gauche} x2={c.largeur - c.droite} y1={y(g)} y2={y(g)} />
          <text className="axe" x={c.gauche - 8} y={y(g) + 4} textAnchor="end">
            {formaterEurosRonds(g.toFixed(2))}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const texte = telephone ? p.axeTelephone : p.axe;
        return texte === null ? null : (
          <text key={p.cle} className="axe" x={x(i)} y={c.hauteur - 8} textAnchor="middle">
            {texte}
          </text>
        );
      })}
      {repere && chemins(marches(place(repere))).map((d) => <path key={d} d={d} className="trait trait-repere" />)}
      {reference && chemins(place(reference)).map((d) => <path key={d} d={d} className="trait trait-reference" />)}
      {chemins(principale).map((d) => (
        <path key={d} d={d} className="trait" />
      ))}
      {principale.map((p, i) => {
        if (p === null) return null;
        const { cle, libelle } = points[i]!;
        const marque = marques.has(cle);
        return (
          <g key={cle}>
            {marque ? <circle cx={p.x} cy={p.y} r={5} className="point-marque" /> : (avecPoints || i === dernier) && <circle cx={p.x} cy={p.y} r={i === dernier ? 5 : 3.5} className="point" />}
            {montants.includes(i) && (
              <text className="axe montant-marque" x={p.x} y={p.y + 20 > c.hauteur - c.bas ? p.y - 12 : p.y + 20} textAnchor={p.x < c.gauche + 24 ? 'start' : p.x > c.largeur - 30 ? 'end' : 'middle'}>
                {formaterEurosRonds(serie.valeurs[i]!)}
              </text>
            )}
            <circle cx={p.x} cy={p.y} r={10} className="cible">
              <title>{`${libelle} : ${formaterEuros(serie.valeurs[i]!)}${marque ? ', jour qui décroche' : ''}`}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}

function Valeurs({ nom, points, series }: { nom: string; points: PointCourbe[]; series: SerieCourbe[] }) {
  return (
    <details className="calcul">
      <summary>Voir les valeurs</summary>
      <div className="defilement" role="region" aria-label={`Valeurs : ${nom}`} tabIndex={0}>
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
            {points.map((p, i) => (
              <tr key={p.cle}>
                <th scope="row">{p.libelle}</th>
                {series.map((s) => (
                  <td key={s.nom} className="nombre">
                    {s.valeurs[i] === null || s.valeurs[i] === undefined ? p.siVide : formaterEuros(s.valeurs[i]!)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Une série sans aucune valeur ne prend ni place ni légende. */
const presente = (s: SerieCourbe | null) => (s !== null && s.valeurs.some((v) => v !== null) ? s : null);

/** Courbe principale d'un écran : la période, l'an dernier en tirets s'il est disponible, et l'objectif en pointillés. */
export function Courbe({ nom, points, serie, marques = new Set(), avecPoints = false, legendeMarque = null, ...reste }: { nom: string; points: PointCourbe[]; serie: SerieCourbe; reference?: SerieCourbe | null; repere?: SerieCourbe | null; marques?: ReadonlySet<string>; avecPoints?: boolean; legendeMarque?: string | null }) {
  const [reference, repere] = [presente(reste.reference ?? null), presente(reste.repere ?? null)];
  const donnees = { nom, points, serie, reference, repere, marques, avecPoints };
  return (
    <div className="courbe">
      <ul className="legende">
        <li>
          <Trait classe="" />
          {serie.nom}
        </li>
        {reference && (
          <li>
            <Trait classe="trait-reference" />
            {reference.nom}
          </li>
        )}
        {repere && (
          <li>
            <Trait classe="trait-repere" />
            {repere.nom}
          </li>
        )}
        {legendeMarque !== null && marques.size > 0 && (
          <li>
            <svg width="14" height="14" aria-hidden="true">
              <circle cx="7" cy="7" r="5" className="point-marque" />
            </svg>
            {legendeMarque}
          </li>
        )}
      </ul>
      <Trace {...donnees} cadre={ORDINATEUR} classe="hors-telephone" />
      <Trace {...donnees} cadre={TELEPHONE} classe="hors-ordinateur" />
      <Valeurs nom={nom} points={points} series={[serie, ...(reference ? [reference] : []), ...(repere ? [repere] : [])]} />
    </div>
  );
}

function Trait({ classe }: { classe: string }) {
  return (
    <svg width="24" height="10" aria-hidden="true">
      <line x1="0" x2="24" y1="5" y2="5" className={`trait ${classe}`} />
    </svg>
  );
}

/** Plus grand et plus petit CA d'un groupe de petites courbes, pour les dessiner toutes à la même échelle. */
export function echelleCommune(series: readonly SerieCourbe[]): [number, number] {
  return etendue(series);
}

/** Petite courbe d'une personne : aucun texte dans le dessin, même échelle que ses voisines. */
export function PetiteCourbe({ nom, points, serie, reference: ref, echelle: [min, max] }: { nom: string; points: PointCourbe[]; serie: SerieCourbe; reference: SerieCourbe; echelle: [number, number] }) {
  const reference = presente(ref);
  const [L, H] = [240, 76];
  const place = (s: SerieCourbe) => s.valeurs.map((v, i) => (v === null ? null : { x: 4 + (i * (L - 12)) / Math.max(1, points.length - 1), y: 6 + (1 - (Number(v) - min) / (max - min || 1)) * (H - 12) }));
  const principale = place(serie);
  const fin = principale.filter((p) => p !== null).at(-1);
  const base = 6 + (1 - (0 - min) / (max - min || 1)) * (H - 12);
  return (
    <div className="courbe">
      <svg viewBox={`0 0 ${L} ${H}`} role="img" aria-label={`CA par semaine : ${nom}`} data-max={max}>
        <line className="base" x1={0} x2={L} y1={base} y2={base} />
        {reference && chemins(place(reference)).map((d) => <path key={d} d={d} className="trait trait-reference" />)}
        {chemins(principale).map((d) => (
          <path key={d} d={d} className="trait" />
        ))}
        {fin && <circle cx={fin.x} cy={fin.y} r={4} className="point" />}
        {principale.map((p, i) =>
          p === null ? null : (
            <rect key={points[i]!.cle} x={p.x - 2.2} y={0} width={4.4} height={H} className="cible">
              <title>{`${points[i]!.libelle} : ${formaterEuros(serie.valeurs[i]!)}`}</title>
            </rect>
          ),
        )}
      </svg>
      <Valeurs nom={nom} points={points} series={[serie, ...(reference ? [reference] : [])]} />
    </div>
  );
}
