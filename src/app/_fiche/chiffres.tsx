import Link from 'next/link';

import { Jauge, PasEncore } from '@/app/_composants/chiffres';
import { Etiquette } from '@/app/_composants/icones';
import { EtiquetteStatut, lienObjectifs } from '@/app/_periodes/equipe';
import { jours, Ligne, NonLu } from '@/app/_vue-detaillee/commun';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterEurosRonds, formaterJour, formaterNombre, formaterPct, formaterReglage } from '@/lib/format/affichage';
import type { DetailFiche, Fiche, LigneCa, MoisFiche, PersonneSuivie, VariableEstime } from '@/lib/kpi/lecteur-kpi';
import type { ClePeriode } from '@/lib/kpi/periode';
import type { LignePeriode } from '@/lib/periodes/lecteur';

/* « La carte du mois » et « Le détail » de la fiche. Affichage seul : chaque chiffre vient d'une fonction de la base déjà lue par un autre écran. */

const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long' });
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const PLUS_TARD = 'Pas encore disponible';

type Lignes<T> = Promise<T[] | null>;
const deLaPersonne = <T extends { commercialRecordId: string | null }>(lignes: readonly T[] | null, p: PersonneSuivie) => lignes?.find((l) => l.commercialRecordId === p.commercialRecordId);

export function MoisAttente() {
  return <div className="carte carte-du-mois squelette" aria-hidden="true" />;
}

/** Le mois du dernier jour de la période. « Semaine en cours » et « jours sans vente » décrivent aujourd'hui : absents d'un mois passé. */
export async function CarteDuMois(p: { personne: PersonneSuivie; jour: string; aujourdhui: string; mois: Promise<MoisFiche | null>; semaine: Lignes<LignePeriode>; fiche: Promise<Fiche | null>; variable: Promise<VariableEstime | null> }) {
  const [m, semaine, variable, fiche] = await Promise.all([p.mois, p.semaine, p.variable, p.fiche]);
  const sansVente = fiche?.suivi.joursSansVente ?? null;
  const enCours = p.jour.slice(0, 7) === p.aujourdhui.slice(0, 7);
  const date = new Date(`${p.jour}T12:00:00Z`);
  const nom = (p.jour.slice(0, 4) === p.aujourdhui.slice(0, 4) ? MOIS : MOIS_ANNEE).format(date);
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
              <Ligne nom="Jours ouvrés sans vente">{sansVente === null ? <span role="alert">non lu</span> : formaterNombre(sansVente)}</Ligne>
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

export async function Detail(p: { personne: PersonneSuivie; aujourdhui: string; cle: ClePeriode; ca: Lignes<LigneCa>; fiche: Promise<Fiche | null>; detail: Promise<DetailFiche | null>; joursSansAppel: Promise<string | null> }) {
  const [ca, fiche, d, delai] = await Promise.all([p.ca, p.fiche, p.detail, p.joursSansAppel]);
  const montant = deLaPersonne(ca, p.personne);
  // Contacts joints et convertis (C26) : déjà comptés par l'étape de la fiche.
  const contacts = fiche?.etapes.find((e) => e.etape === 'conversion');
  const nonLu = <span role="alert">non lu</span>;
  const indisponible = <span className="attente">Non disponible</span>;
  const inconnus = d?.ventes?.sansClient;
  const provisoire = d !== null && d.desinscriptionsJoursRecents > 0;
  return (
    <section className="carte carte-detail" aria-labelledby="t-detail">
      <h2 id="t-detail">Le détail</h2>
      <dl className="lignes">
        <Ligne nom={CA_DE[p.cle]}>{ca === null ? nonLu : formaterEuros(montant?.ca ?? '0.00')}</Ligne>
        {!p.personne.caSeulement && (
          <>
            <Ligne nom="Contacts joints">{!contacts ? nonLu : contacts.motif === 'indisponible' ? indisponible : formaterNombre(contacts.base)}</Ligne>
            <Ligne nom="Convertis en vente">{!contacts ? nonLu : contacts.motif === 'indisponible' ? indisponible : formaterNombre(contacts.nb ?? 0)}</Ligne>
          </>
        )}
        <Ligne nom="Ventes sans client connu">
          {d === null ? nonLu : !inconnus ? <PasEncore>{PLUS_TARD}</PasEncore> : d.ventes!.nb === 0 ? 'Aucune vente' : inconnus.nb === 0 ? 'Aucune' : inconnus.partPct === null ? formaterEuros(inconnus.ca ?? '0.00') : `${formaterPct(inconnus.partPct)} du CA`}
        </Ligne>
        {!p.personne.caSeulement && (
          <>
            <Ligne nom="CA par heure au téléphone">
              <PasEncore>{PLUS_TARD}</PasEncore>
            </Ligne>
            <Ligne nom={delai === null ? 'Clients non appelés depuis longtemps' : `Clients non appelés depuis ${delai} jours`}>
              {d === null ? nonLu : d.clientsNonAppeles === null ? indisponible : formaterNombre(d.clientsNonAppeles)}
            </Ligne>
          </>
        )}
        <Ligne nom="Devis en attente">{d === null ? nonLu : d.devisEnAttente === 0 ? 'Aucun' : `${formaterNombre(d.devisEnAttente)}, pour ${formaterEuros(d.devisMontant)}`}</Ligne>
        <Ligne nom="Délai moyen de signature">{d === null ? nonLu : d.delaiSignatureJours === null ? 'Aucun devis signé' : jours(d.delaiSignatureJours)}</Ligne>
        <Ligne nom="Part du Direct DPC">
          <PasEncore>{PLUS_TARD}</PasEncore>
        </Ligne>
        <Ligne nom="Désinscriptions">
          {d === null ? nonLu : d.desinscriptionsMontantPct === null ? 'Aucun inscrit' : `${formaterPct(d.desinscriptionsMontantPct)} du montant${d.desinscriptionsNombrePct === null ? '' : `, ${formaterPct(d.desinscriptionsNombrePct)} en nombre`}`}
        </Ligne>
      </dl>
      {provisoire && (
        <p>
          <Etiquette ton="alerte" icone="horloge">
            {`Désinscriptions provisoires pendant ${accorder(d.desinscriptionsDelaiJours, 'jour', 'jours')}`}
          </Etiquette>
        </p>
      )}
      <p className="note">{p.personne.caSeulement ? 'Devis en attente' : 'Devis en attente et clients non appelés'} : situation d’aujourd’hui, {formaterJour(p.aujourdhui)}, quelle que soit la période.</p>
    </section>
  );
}
