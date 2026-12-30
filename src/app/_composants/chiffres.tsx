import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Avancement } from '@/lib/aujourdhui/lecteur';
import type { Comparaison } from '@/lib/ca/lecteur';
import { formaterEcartPct, formaterEuros, formaterJour, formaterPct } from '@/lib/format/affichage';
import type { Periode, Statut } from '@/lib/periodes/lecteur';
import { nomMois } from '@/lib/reglages/affichage';

import { Etiquette, Icone } from './icones';

/* Chiffres communs à KPI du jour, Semaine, Mois et Historique. Affichage seul : la largeur d'une jauge est le pourcentage rendu par la base. */

const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

const TONS: Record<Statut, string> = { atteint: ' jauge-atteint', dans_le_rythme: '', un_peu_en_retard: ' jauge-retard', decroche: ' jauge-decroche', non_atteint: ' jauge-decroche' };

export function Jauge({ a, fine = false, statut = null, repere = 'repère de ce soir' }: { a: Pick<Avancement, 'atteintPct' | 'reperePct'>; fine?: boolean; statut?: Statut | null; repere?: string }) {
  if (a.atteintPct === null) return null;
  const position = a.reperePct === null ? '' : `, ${repere} : ${formaterPct(a.reperePct)}`;
  return (
    <div className={`jauge${fine ? ' jauge-fine' : ''}${statut === null ? '' : TONS[statut]}`} role="img" aria-label={`${formaterPct(a.atteintPct)} de l’objectif atteint${position}`}>
      <span className="jauge-plein" style={{ width: `${Math.min(100, Math.max(0, Number(a.atteintPct)))}%` }} />
      {a.reperePct !== null && <span className="jauge-repere" style={{ left: `${Number(a.reperePct)}%` }} />}
    </div>
  );
}

/** Écart en pourcentage, flèche et signe : jamais la couleur seule. */
export function EcartPct({ pct }: { pct: string }) {
  const n = Number(pct);
  return (
    <b className={n > 0 ? 'hausse' : n < 0 ? 'baisse' : undefined}>
      {n !== 0 && <Icone nom={n > 0 ? 'hausse' : 'baisse'} taille={12} trait={2.6} />}
      {formaterEcartPct(pct)}
    </b>
  );
}

/** Une carte de CA : celle de l'équipe, ou celle de toutes les ventes (lot 9.9). Même forme, mêmes règles, chacune son objectif. */
export type Pour = 'equipe' | 'total';

/** Ce que compte le total et d'où vient son objectif, pour « Comment c'est calculé ». */
export const CalculTotal = ({ periode = null }: { periode?: Periode | null }) => (
  <>
    <p>CA total : toutes les ventes, équipe, freelances, Direct DPC, anciens commerciaux et ventes pas encore attribuées.</p>
    {periode === 'mois' && <p>Objectif : l’objectif mensuel total saisi dans la page Réglages.</p>}
    {periode === 'semaine' && <p>Objectif : l’objectif mensuel total divisé par 4. Une semaine sur deux mois prend de chacun la part de ses jours ouvrés.</p>}
  </>
);

/** Adresse de la saisie des objectifs du mois qui contient ce jour. */
export const lienObjectifs = (jour: string) => ({ pathname: '/reglages', query: { mois: jour.slice(0, 7) }, hash: 'objectifs' });

/** État « Objectif manquant » de la maquette, pour l'objectif mensuel total. */
export const ObjectifManquant = ({ mois }: { mois: string }) => (
  <div className="objectif-manquant">
    <Etiquette ton="neutre" icone="horloge">
      Objectif manquant
    </Etiquette>
    <p>Aucun objectif saisi pour {nomMois(mois)}. Le pourcentage d’atteinte s’affichera ensuite.</p>
    <Link href={lienObjectifs(mois)}>Saisir l’objectif</Link>
  </div>
);

/** CA de toutes les ventes d'une période, dans des lignes rendues par la base. */
export const caToutesVentes = (lignes: readonly { bloc: string; ligne: string; ca: string }[] | null): string | null => lignes?.find((l) => l.bloc === 'total' && l.ligne === 'total')?.ca ?? null;

/** Ligne de l'équipe, ou de toutes les ventes, dans une comparaison. */
export const ligneDe = (c: Comparaison | null, pour: Pour) => c?.lignes.find((l) => l.bloc === pour && l.ligne === 'total') ?? null;

/**
 * Écart de l'équipe, ou de toutes les ventes, avec une période passée, ou la raison de son absence : jamais un pourcentage sur
 * une référence incomplète. `aPartirDu` : première période comparable, donnée par la base.
 */
/** « Disponible à partir de février 2027 » : la première période comparable, donnée par la base ; null si l'écart manque pour une autre raison. */
export function disponibleLe(c: Comparaison | null, aPartirDu: string | null = null): string | null {
  if (c?.motif !== 'reference_non_couverte' || c.couverture === null) return null;
  const debut = aPartirDu ?? `${Number(c.couverture.slice(0, 4)) + 1}${c.couverture.slice(4)}`;
  return `Disponible à partir de ${MOIS_ANNEE.format(new Date(`${debut}T12:00:00Z`))}`;
}

/** État « pas encore disponible » de la maquette : l'horloge et quand le chiffre arrivera. */
export const PasEncore = ({ children }: { children: string }) => (
  <span className="pas-encore">
    <Icone nom="horloge" taille={14} trait={1.8} />
    {children}
  </span>
);

export function Ecart({ comparaison: c, aPartirDu = null, pour = 'equipe' }: { comparaison: Comparaison | null; aPartirDu?: string | null; pour?: Pour }) {
  if (c === null) return <b className="attente">non lu</b>;
  const pct = ligneDe(c, pour)?.ecartPct ?? null;
  if (pct !== null) return <EcartPct pct={pct} />;
  const plusTard = disponibleLe(c, aPartirDu);
  if (plusTard !== null) return <PasEncore>{plusTard}</PasEncore>;
  if (c.motif === 'aucun_jour_ecoule') return <b className="attente">Après le premier jour ouvré terminé</b>;
  return <b className="attente">Pas de période comparable</b>;
}

/** Deux libellés, un par taille d'écran : la maquette du téléphone est plus courte. */
export const Selon = ({ ordinateur, telephone }: { ordinateur: ReactNode; telephone: ReactNode }) => (
  <>
    <span className="hors-telephone">{ordinateur}</span>{' '}
    <span className="hors-ordinateur">{telephone}</span>
  </>
);

export function Chiffre({ nom, court, classe, children }: { nom: string; court?: string; classe?: string; children: ReactNode }) {
  return (
    <div className={classe}>
      <dt>{court === undefined ? nom : <Selon ordinateur={nom} telephone={court} />}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export const projection = (a: Pick<Avancement, 'projection' | 'projectionDisponibleLe'>) =>
  a.projection !== null ? formaterEuros(a.projection) : <span className="attente">{a.projectionDisponibleLe ? `À partir du ${formaterJour(a.projectionDisponibleLe)}` : 'Pas encore disponible'}</span>;

/** Carte dont la lecture a échoué : dit, jamais un zéro. */
export function CarteNonLue({ titre, id, classe }: { titre: string; id?: string; classe?: string }) {
  return (
    <section className={classe === undefined ? 'carte' : `carte ${classe}`} aria-labelledby={id}>
      <h2 id={id}>{titre}</h2>
      <p role="alert">Chiffre non lu : la base n’a pas répondu.</p>
    </section>
  );
}
