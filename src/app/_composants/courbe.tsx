import type { SemaineHistorique } from '@/lib/ca/lecteur';
import { formaterJour, formaterEuros, formaterEurosRonds, formaterNombre } from '@/lib/format/affichage';
import { decalerJour } from '@/lib/temps/paris';

import { Selon } from './chiffres';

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
  /** Texte de l'axe en gras : aujourd'hui. */
  fort?: boolean;
  /** Ce qu'on écrit dans le tableau quand la valeur manque. */
  siVide: string;
};
export type SerieCourbe = { nom: string; valeurs: (string | null)[] };
/** Un CA et ses deux repères : la même période un an plus tôt, l'objectif. */
export type GroupeCourbe = { serie: SerieCourbe; reference?: SerieCourbe | null; repere?: SerieCourbe | null };

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'short' });
export const semaineDu = (lundi: string) => `du ${formaterJour(lundi)} au ${formaterJour(decalerJour(lundi, 6))}`;

/** Un nom de mois au premier lundi de chaque mois ; un sur trois sur téléphone. Aucun autre texte dans le dessin. */
export function pointsDesSemaines(semaines: SemaineHistorique[]): PointCourbe[] {
  return semaines.map((s, i) => {
    const nouveau = i > 0 && s.lundi.slice(0, 7) !== semaines[i - 1]!.lundi.slice(0, 7) && i < semaines.length - 1;
    const mois = MOIS.format(new Date(`${s.lundi}T12:00:00Z`));
    return { cle: s.lundi, libelle: `Semaine ${semaineDu(s.lundi)}${s.enCours ? ' (en cours)' : ''}`, axe: nouveau ? mois : null, axeTelephone: nouveau && ['01', '04', '07', '10'].includes(s.lundi.slice(5, 7)) ? mois : null, siVide: 'non disponible' };
  });
}

type Cadre = { largeur: number; hauteur: number; gauche: number; droite: number; haut: number; bas: number };
/* Dimensions de la maquette : Mois (jours) et Historique (semaines). */
const CADRES = {
  jours: { ordinateur: { largeur: 1092, hauteur: 280, gauche: 44, droite: 24, haut: 25, bas: 30 }, telephone: { largeur: 326, hauteur: 240, gauche: 44, droite: 12, haut: 20, bas: 28 } },
  fiche: { ordinateur: { largeur: 1092, hauteur: 230, gauche: 52, droite: 12, haut: 16, bas: 30 }, telephone: { largeur: 326, hauteur: 190, gauche: 46, droite: 12, haut: 14, bas: 28 } },
  semaines: { ordinateur: { largeur: 1092, hauteur: 320, gauche: 52, droite: 12, haut: 26, bas: 30 }, telephone: { largeur: 326, hauteur: 240, gauche: 52, droite: 12, haut: 16, bas: 28 } },
} satisfies Record<string, { ordinateur: Cadre; telephone: Cadre }>;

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

type Donnees = { points: PointCourbe[]; serie: SerieCourbe; reference: SerieCourbe | null; repere: SerieCourbe | null; marques: ReadonlySet<string>; avecPoints: boolean; repereEcrit: string | null; total: { serie: SerieCourbe; reference: SerieCourbe | null; repere: SerieCourbe | null } | null };

function Trace({ cadre: c, telephone = false, nom, classe, points, serie, reference, repere, marques, avecPoints, repereEcrit, total }: Donnees & { cadre: Cadre; telephone?: boolean; nom: string; classe: string }) {
  const grille = graduations(...etendue([...toutes({ serie, reference, repere }), ...(total ? toutes(total) : [])]));
  const [min, max] = [grille[0]!, grille.at(-1)!];
  const largeur = c.largeur - c.gauche - c.droite;
  const x = (i: number) => c.gauche + (points.length <= 1 ? largeur / 2 : (i * largeur) / (points.length - 1));
  const y = (v: number) => c.haut + (1 - (v - min) / (max - min || 1)) * (c.hauteur - c.haut - c.bas);
  const place = (s: SerieCourbe) => s.valeurs.map((v, i) => (v === null ? null : { x: x(i), y: y(Number(v)) }));
  const principale = place(serie);
  const principaleTotal = total === null ? [] : place(total.serie);
  // Deux points au même endroit : chaque info-bulle donne les deux montants.
  const montantsDe = (i: number) => {
    const [e, t] = [serie.valeurs[i], total?.serie.valeurs[i]];
    if (total === null) return formaterEuros(e!);
    return [e != null && `équipe ${formaterEuros(e)}`, t != null && `CA total ${formaterEuros(t)}`].filter(Boolean).join(', ');
  };
  const finRepere = repere === null ? null : (place(repere).filter((p) => p !== null).at(-1) ?? null);
  const dernier = principale.reduce((trouve, p, i) => (p === null ? trouve : i), -1);
  // Montant sous un jour qui décroche, seulement si le précédent écrit est assez loin pour rester lisible.
  const montants = points.reduce<number[]>((ecrits, p, i) => (marques.has(p.cle) && principale[i] !== null && (ecrits.length === 0 || x(i) - x(ecrits.at(-1)!) >= 60) ? [...ecrits, i] : ecrits), []);
  return (
    <svg className={classe} viewBox={`0 0 ${c.largeur} ${c.hauteur}`} role="img" aria-label={nom}>
      {grille.map((g) => (
        <g key={g}>
          <line className={g === 0 ? 'base' : 'grille'} x1={c.gauche} x2={c.largeur - c.droite} y1={y(g)} y2={y(g)} />
          <text className="axe" x={c.gauche - 8} y={y(g) + 4} textAnchor="end">
            {formaterNombre(g)}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const texte = telephone ? p.axeTelephone : p.axe;
        return texte === null ? null : (
          <text key={p.cle} className={p.fort ? 'axe fort' : 'axe'} x={x(i)} y={c.hauteur - 8} textAnchor="middle">
            {texte}
          </text>
        );
      })}
      {repere && chemins(marches(place(repere))).map((d) => <path key={d} d={d} className="trait trait-repere" />)}
      {repereEcrit !== null && finRepere !== null && !telephone && (
        <text className="axe" x={c.largeur - c.droite} y={finRepere.y - 8} textAnchor="end">
          {repereEcrit}
        </text>
      )}
      {total?.repere && chemins(marches(place(total.repere))).map((d) => <path key={d} d={d} className="trait trait-repere trait-total" />)}
      {total?.reference && chemins(place(total.reference)).map((d) => <path key={d} d={d} className="trait trait-reference trait-total" />)}
      {chemins(principaleTotal).map((d) => (
        <path key={d} d={d} className="trait trait-total" />
      ))}
      {principaleTotal.map((p, i) =>
        p === null ? null : (
          <g key={points[i]!.cle}>
            {(avecPoints || principaleTotal.slice(i + 1).every((q) => q === null)) && <circle cx={p.x} cy={p.y} r={principaleTotal.slice(i + 1).every((q) => q === null) ? 5 : 3.5} className="point point-total" />}
            <circle cx={p.x} cy={p.y} r={10} className="cible">
              <title>{`${points[i]!.libelle} : ${montantsDe(i)}`}</title>
            </circle>
          </g>
        ),
      )}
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
              <title>{`${libelle} : ${montantsDe(i)}${marque ? ', jour qui décroche' : ''}`}</title>
            </circle>
          </g>
        );
      })}
    </svg>
  );
}

function Valeurs({ nom, titre = 'Voir les valeurs', points, series }: { nom: string; titre?: string; points: PointCourbe[]; series: SerieCourbe[] }) {
  return (
    <details className="calcul">
      <summary>{titre}</summary>
      <div className="defilement" role="region" aria-label={`${titre} : ${nom}`} tabIndex={0}>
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

const toutes = (g: GroupeCourbe): SerieCourbe[] => [g.serie, ...(g.reference ? [g.reference] : []), ...(g.repere ? [g.repere] : [])];

/**
 * Courbe principale d'un écran : la période, l'an dernier en tirets s'il est disponible, et l'objectif en pointillés.
 * `total` : les mêmes lignes pour toutes les ventes, d'une autre couleur, avec leur propre tableau de valeurs.
 */
export function Courbe({ titre, nom, points, serie, echelle, marques = new Set(), avecPoints = false, legendeMarque = null, repereEcrit = null, total: brutTotal = null, ...reste }: { titre: { id: string; texte: string; telephone?: string }; nom: string; points: PointCourbe[]; serie: SerieCourbe; echelle: keyof typeof CADRES; reference?: SerieCourbe | null; repere?: SerieCourbe | null; marques?: ReadonlySet<string>; avecPoints?: boolean; legendeMarque?: string | null; repereEcrit?: string | null; total?: GroupeCourbe | null }) {
  const [reference, repere] = [presente(reste.reference ?? null), presente(reste.repere ?? null)];
  const total = brutTotal === null ? null : { serie: brutTotal.serie, reference: presente(brutTotal.reference ?? null), repere: presente(brutTotal.repere ?? null) };
  const donnees = { nom, points, serie, reference, repere, marques, avecPoints, repereEcrit, total };
  return (
    <div className="courbe">
      <div className="carte-tete">
        <h2 id={titre.id}>{titre.telephone === undefined ? titre.texte : <Selon ordinateur={titre.texte} telephone={titre.telephone} />}</h2>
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
          {legendeMarque !== null && marques.size > 0 && (
            <li>
              <svg width="14" height="14" aria-hidden="true">
                <circle cx="7" cy="7" r="4.5" className="point-marque" />
              </svg>
              {legendeMarque}
            </li>
          )}
          {repere && (
            // Déjà écrit dans le dessin sur ordinateur : la légende ne le répète que sur téléphone.
            <li className={repereEcrit === null ? undefined : 'hors-ordinateur'}>
              <Trait classe="trait-repere" />
              {repere.nom}
            </li>
          )}
          {total &&
            ([[total.serie, ''], [total.reference, 'trait-reference'], [total.repere, 'trait-repere']] as const).map(
              ([s, classe]) =>
                s && (
                  <li key={s.nom}>
                    <Trait classe={`${classe} trait-total`.trim()} />
                    {s.nom}
                  </li>
                ),
            )}
        </ul>
      </div>
      <Trace {...donnees} cadre={CADRES[echelle].ordinateur} classe="hors-telephone" />
      <Trace {...donnees} cadre={CADRES[echelle].telephone} telephone classe="hors-ordinateur" />
      <Valeurs nom={nom} titre={total === null ? undefined : 'Voir les valeurs, équipe'} points={points} series={toutes({ serie, reference, repere })} />
      {total && <Valeurs nom={nom} titre="Voir les valeurs, CA total" points={points} series={toutes(total)} />}
    </div>
  );
}

function Trait({ classe }: { classe: string }) {
  return (
    <svg width="18" height="10" aria-hidden="true">
      <line x1="0" x2="18" y1="5" y2="5" className={`trait ${classe}`} />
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
  const [L, H] = [250, 92];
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
        {fin && <circle cx={fin.x} cy={fin.y} r={3.5} className="point" />}
        {principale.map((p, i) =>
          p === null ? null : (
            <rect key={points[i]!.cle} x={p.x - 2.2} y={0} width={4.4} height={H} className="cible">
              <title>{`${points[i]!.libelle} : ${formaterEuros(serie.valeurs[i]!)}`}</title>
            </rect>
          ),
        )}
      </svg>
    </div>
  );
}
