import type { ReactNode } from 'react';

import type { Avancement } from '@/lib/aujourdhui/lecteur';
import type { Comparaison } from '@/lib/ca/lecteur';
import { CA_TOTAL } from '@/lib/constats/phrases';
import { formaterEcartPct, formaterEuros, formaterJour, formaterPct } from '@/lib/format/affichage';
import type { Statut } from '@/lib/periodes/lecteur';

import { Icone } from './icones';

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

/**
 * CA de l'équipe et, juste à côté, CA de toutes les ventes : même taille, même relief (lot 9.8). Le total vient de
 * la base ; null, il n'a pas été lu. `children` : ce qui accompagne le CA de l'équipe (objectif).
 */
export function DeuxCa({ equipe, total, moyen = false, children }: { equipe: ReactNode; total: ReactNode | null; moyen?: boolean; children?: ReactNode }) {
  const classe = moyen ? 'grand moyen' : 'grand';
  return (
    <div className="deux-ca">
      <div>
        <p className="nom-ca">CA équipe</p>
        <p className={classe}>
          <strong>{equipe}</strong>
          {children !== undefined && <> {children}</>}
        </p>
      </div>
      <div>
        <p className="nom-ca">{CA_TOTAL}</p>
        <p className={classe}>
          <strong>{total ?? 'non lu'}</strong>
        </p>
      </div>
    </div>
  );
}

/** Ce que compte le total, pour « Comment c'est calculé ». */
export const CalculTotal = () => <p>CA total : toutes les ventes, équipe, freelances, Direct DPC, anciens commerciaux et ventes pas encore attribuées. L’objectif et la projection restent ceux de l’équipe.</p>;

/** CA de toutes les ventes d'une période, dans des lignes rendues par la base. */
export const caToutesVentes = (lignes: readonly { bloc: string; ligne: string; ca: string }[] | null): string | null => lignes?.find((l) => l.bloc === 'total' && l.ligne === 'total')?.ca ?? null;

/** Ligne de l'équipe dans une comparaison. */
export const totalEquipe = (c: Comparaison | null) => c?.lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total') ?? null;
/** Ligne de toutes les ventes, seulement si la comparaison existe : sinon celle de l'équipe dit déjà pourquoi. */
export const totalCompare = (c: Comparaison | null) => (c?.disponible ? (c.lignes.find((l) => l.bloc === 'total' && l.ligne === 'total') ?? null) : null);

/** Écart de toutes les ventes ; sans pourcentage, la référence est nulle ou négative. */
export const EcartTotal = ({ pct }: { pct: string | null }) => (pct === null ? <b className="attente">Pas de période comparable</b> : <EcartPct pct={pct} />);

/**
 * Écart de l'équipe avec une période passée, ou la raison de son absence : jamais un pourcentage sur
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

export function Ecart({ comparaison: c, aPartirDu = null }: { comparaison: Comparaison | null; aPartirDu?: string | null }) {
  if (c === null) return <b className="attente">non lu</b>;
  const pct = totalEquipe(c)?.ecartPct ?? null;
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
