import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';

import { Jauge, PasEncore } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import { EtiquetteStatut, lienObjectifs } from '@/app/_periodes/equipe';
import { jours, Ligne, NonLu } from '@/app/_vue-detaillee/commun';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterEurosRonds, formaterJour, formaterNombre, formaterPct, formaterReglage } from '@/lib/format/affichage';
import type { ClientsParType, LigneCa, LigneDecroche, PersonneSuivie, TauxDesinscription, VariableEstime } from '@/lib/kpi/lecteur-kpi';
import type { ClePeriode } from '@/lib/kpi/periode';
import type { LignePeriode } from '@/lib/periodes/lecteur';

/* « La carte du mois » et « Le détail » de la fiche. Affichage seul : chaque chiffre vient d'une fonction de la base déjà lue par un autre écran. */

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const PLUS_TARD = 'Pas encore disponible';

type Lignes<T> = Promise<T[] | null>;
const deLaPersonne = <T extends { commercialRecordId: string | null }>(lignes: readonly T[] | null, p: PersonneSuivie) => lignes?.find((l) => l.commercialRecordId === p.commercialRecordId);

/** Un chiffre qui arrive après le reste de la carte ne la retient pas. */
const Attendu = ({ children }: { children: ReactNode }) => <Suspense fallback={<span className="attente">quelques secondes</span>}>{children}</Suspense>;

async function SansVente({ decroche, personne }: { decroche: Lignes<LigneDecroche>; personne: PersonneSuivie }) {
  const nb = deLaPersonne(await decroche, personne)?.mesures.jours_sans_vente.nb ?? null;
  return nb === null ? <span role="alert">non lu</span> : <>{formaterNombre(nb)}</>;
}

export function MoisAttente() {
  return <div className="carte carte-du-mois squelette" aria-hidden="true" />;
}

/** Le mois du dernier jour de la période. « Semaine en cours » et « jours sans vente » décrivent aujourd'hui : absents d'un mois passé. */
export async function CarteDuMois(p: { personne: PersonneSuivie; jour: string; aujourdhui: string; mois: Lignes<LignePeriode>; semaine: Lignes<LignePeriode>; decroche: Lignes<LigneDecroche>; variable: Promise<VariableEstime | null> }) {
  const [mois, semaine, variable] = await Promise.all([p.mois, p.semaine, p.variable]);
  const enCours = p.jour.slice(0, 7) === p.aujourdhui.slice(0, 7);
  const date = new Date(`${p.jour}T12:00:00Z`);
  const nom = (p.jour.slice(0, 4) === p.aujourdhui.slice(0, 4) ? MOIS : MOIS_ANNEE).format(date);
  const m = deLaPersonne(mois, p.personne);
  const s = deLaPersonne(semaine, p.personne);
  const v = deLaPersonne(variable?.lignes ?? null, p.personne);
  const freelance = p.personne.bloc !== 'equipe';
  return (
    <section className="carte carte-du-mois" aria-labelledby="t-du-mois">
      <div className="carte-tete">
        <h2 id="t-du-mois">{nom.charAt(0).toUpperCase() + nom.slice(1)}</h2>
        {m && m.statut !== null && <EtiquetteStatut statut={m.statut} />}
      </div>
      {!m ? (
        <NonLu quoi="CA du mois non lu" />
      ) : (
        <>
          <p className="grand moyen">
            <strong>{formaterEuros(m.ca)}</strong> <span>{m.objectif !== null ? `sur ${formaterEurosRonds(m.objectif)}` : freelance ? 'freelance, sans objectif' : 'Objectif pas encore disponible'}</span>
          </p>
          <Jauge a={enCours ? m : { ...m, reperePct: null }} statut={m.statut} repere="repère du dernier jour ouvré terminé" />
          {m.objectif === null && !freelance && (
            <p className="legende-jauge">
              <Link href={lienObjectifs(p.jour)}>Saisir son objectif</Link>
            </p>
          )}
          <dl className="lignes">
            {!freelance && <Ligne nom="Atteint">{m.atteintPct === null ? <PasEncore>{PLUS_TARD}</PasEncore> : formaterPct(m.atteintPct)}</Ligne>}
            {enCours && (
              <Ligne nom="Semaine en cours">
                {semaine === null ? <span role="alert">non lu</span> : !s ? '-' : s.congeJusquau !== null ? 'En congé' : `${formaterEuros(s.ca)}${s.atteintPct === null ? '' : `, ${formaterPct(s.atteintPct)}`}`}
              </Ligne>
            )}
            {enCours && (
              <Ligne nom="Jours ouvrés sans vente">
                <Attendu>
                  <SansVente decroche={p.decroche} personne={p.personne} />
                </Attendu>
              </Ligne>
            )}
            {(v || variable === null) && <Ligne nom="Variable estimé">{v ? formaterEuros(v.variable) : <span role="alert">non lu</span>}</Ligne>}
          </dl>
        </>
      )}
      {v && variable?.periode && <p className="note">Variable : {formaterReglage(variable.periode.tauxPct)} % du CA net du mois</p>}
    </section>
  );
}

const CA_DE: Record<ClePeriode, string> = { semaine: 'CA de la semaine', semaine_precedente: 'CA de la semaine précédente', mois: 'CA du mois', mois_precedent: 'CA du mois précédent', '90_jours': 'CA sur 90 jours', personnalisee: 'CA de la période' };

export const DetailAttente = () => (
  <section className="carte carte-detail" aria-labelledby="t-detail">
    <h2 id="t-detail">Le détail</h2>
    <div className="squelette squelette-question" aria-hidden="true" />
  </section>
);

export async function Detail(p: { personne: PersonneSuivie; aujourdhui: string; cle: ClePeriode; ca: Lignes<LigneCa>; decroche: Lignes<LigneDecroche>; types: Promise<ClientsParType | null>; taux: Promise<TauxDesinscription | null>; joursSansAppel: Promise<string | null> }) {
  const [ca, decroche, types, taux, delai] = await Promise.all([p.ca, p.decroche, p.types, p.taux, p.joursSansAppel]);
  const montant = deLaPersonne(ca, p.personne);
  const m = deLaPersonne(decroche, p.personne)?.mesures;
  const nonLu = <span role="alert">non lu</span>;
  const indisponible = <span className="attente">Non disponible</span>;
  const duType = types?.disponible ? types.lignes.filter((l) => l.commercialRecordId === p.personne.commercialRecordId) : [];
  const inconnus = duType.find((l) => !l.clientRattache);
  const [desMontant, desNombre] = [m?.desinscriptions_montant, m?.desinscriptions_nombre];
  const provisoire = taux !== null && taux.periode !== null && taux.periode.joursRecents > 0 ? taux.periode : null;
  return (
    <section className="carte carte-detail" aria-labelledby="t-detail">
      <h2 id="t-detail">Le détail</h2>
      <dl className="lignes">
        <Ligne nom={CA_DE[p.cle]}>{ca === null ? nonLu : formaterEuros(montant?.ca ?? '0.00')}</Ligne>
        {!p.personne.caSeulement && (
          <>
            <Ligne nom="Contacts joints">{!m ? nonLu : m.conversion.motif === 'indisponible' ? indisponible : formaterNombre(m.conversion.base ?? 0)}</Ligne>
            <Ligne nom="Convertis en vente">{!m ? nonLu : m.conversion.motif === 'indisponible' ? indisponible : formaterNombre(m.conversion.nb ?? 0)}</Ligne>
          </>
        )}
        <Ligne nom="Ventes sans client connu">
          {types === null ? nonLu : !types.disponible ? <PasEncore>{PLUS_TARD}</PasEncore> : duType.length === 0 ? 'Aucune vente' : !inconnus ? 'Aucune' : inconnus.partPct === null ? formaterEuros(inconnus.ca) : `${formaterPct(inconnus.partPct)} du CA`}
        </Ligne>
        {!p.personne.caSeulement && (
          <>
            <Ligne nom="CA par heure au téléphone">
              <PasEncore>{PLUS_TARD}</PasEncore>
            </Ligne>
            <Ligne nom={delai === null ? 'Clients non appelés depuis longtemps' : `Clients non appelés depuis ${delai} jours`}>
              {!m ? nonLu : m.clients_non_appeles.motif === 'indisponible' ? indisponible : formaterNombre(m.clients_non_appeles.nb ?? 0)}
            </Ligne>
          </>
        )}
        <Ligne nom="Devis en attente">{!m ? nonLu : (m.devis_en_attente.nb ?? 0) === 0 ? 'Aucun' : `${formaterNombre(m.devis_en_attente.nb!)}, pour ${formaterEuros(m.devis_en_attente.montant!)}`}</Ligne>
        <Ligne nom="Délai moyen de signature">{!m ? nonLu : m.delai_signature.valeur === null ? 'Aucun devis signé' : jours(m.delai_signature.valeur)}</Ligne>
        <Ligne nom="Part du Direct DPC">
          <PasEncore>{PLUS_TARD}</PasEncore>
        </Ligne>
        <Ligne nom="Désinscriptions">
          {!m ? nonLu : desMontant?.valeur == null ? 'Aucun inscrit' : `${formaterPct(desMontant.valeur)} du montant${desNombre?.valeur == null ? '' : `, ${formaterPct(desNombre.valeur)} en nombre`}`}
        </Ligne>
      </dl>
      {provisoire !== null && (
        <p>
          <Etiquette ton="alerte" icone="horloge">
            {`Désinscriptions provisoires pendant ${accorder(provisoire.delaiJours, 'jour', 'jours')}`}
          </Etiquette>
        </p>
      )}
      <p className="note">{p.personne.caSeulement ? 'Devis en attente' : 'Devis en attente et clients non appelés'} : situation d’aujourd’hui, {formaterJour(p.aujourdhui)}, quelle que soit la période.</p>
    </section>
  );
}
