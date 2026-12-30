import { Suspense } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { TableauAttente } from '@/app/_composants/attentes';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { CalculTotal, CarteNonLue, Chiffre, EcartPct, PasEncore, Selon } from '@/app/_composants/chiffres';
import { ConstatAttente, ConstatEcran } from '@/app/_composants/constat';
import { Courbe, echelleCommune, PetiteCourbe, pointsDesSemaines, semaineDu } from '@/app/_composants/courbe';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { NomPersonne } from '@/app/_composants/nom';
import { TetePage } from '@/app/_composants/tete';
import { MisesAJour } from '@/app/_replis/mises-a-jour';
import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import type { SemaineHistorique } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { CA_TOTAL, phraseRetard } from '@/lib/constats/phrases';
import { noteSaisonnalite, phraseHistorique, raisonN1, type DisponibiliteN1 } from '@/lib/constats/phrases-periodes';
import { formaterEuros, formaterEurosRonds, formaterJour } from '@/lib/format/affichage';
import { creerLire } from '@/lib/lecture';
import type { HistoriqueTotal, Statistiques } from '@/lib/periodes/lecteur';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('écran historique');
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** Une carte par personne : nom, écart avec l'an dernier s'il existe, courbe, total. */
function CartePersonne({ s, semaines, echelle }: { s: Statistiques; semaines: SemaineHistorique[]; echelle: [number, number] }) {
  const nom = s.nom ?? 'Sans nom';
  return (
    <article className="carte carte-historique">
      <div className="carte-tete">
        <h3>
          <NomPersonne id={s.commercialRecordId} nom={s.nom} />
        </h3>
        {s.ecartPct !== null && <EcartPct pct={s.ecartPct} />}
      </div>
      <PetiteCourbe nom={nom} points={pointsDesSemaines(semaines)} serie={{ nom: '12 derniers mois', valeurs: semaines.map((x) => x.ca) }} reference={{ nom: 'Un an plus tôt', valeurs: semaines.map((x) => x.caN1) }} echelle={echelle} />
      <p className="note hors-telephone">{s.total === null || s.depuis === null ? 'Pas encore disponible' : `${formaterEurosRonds(s.total)} ${s.periodeComplete ? 'sur 12 mois' : `depuis le ${formaterJour(s.depuis)}`}`}</p>
    </article>
  );
}

const premiereComparaison = (d: DisponibiliteN1 | null) => (d?.semaines_a_partir_du ? `Disponible à partir de ${MOIS_ANNEE.format(new Date(`${d.semaines_a_partir_du}T12:00:00Z`))}` : 'Pas encore disponible');

/** Dernière semaine complète, l'an dernier, l'écart et la meilleure semaine : équipe ou toutes les ventes. */
function ChiffresCles({ lundi, c, plusTard }: { lundi: string; c: HistoriqueTotal; plusTard: string }) {
  return (
    <dl className="chiffres quatre">
      <Chiffre nom={`Dernière semaine complète, ${semaineDu(lundi)}`} court={`Semaine ${semaineDu(lundi)}`}>
        <Selon ordinateur={formaterEuros(c.derniereCa!)} telephone={formaterEurosRonds(c.derniereCa!)} />
      </Chiffre>
      <Chiffre nom="Même semaine l’an dernier" classe={c.derniereEcartPct === null ? undefined : 'hors-telephone'} court="Face à l’an dernier">
        {c.derniereCaN1 === null ? <PasEncore>{plusTard}</PasEncore> : formaterEuros(c.derniereCaN1)}
      </Chiffre>
      {c.derniereEcartPct !== null && (
        <Chiffre nom="Écart" court="Face à l’an dernier">
          <EcartPct pct={c.derniereEcartPct} />
        </Chiffre>
      )}
      {c.meilleureCa !== null && (
        <Chiffre nom="Meilleure semaine" classe="hors-telephone">
          {formaterEuros(c.meilleureCa)}
        </Chiffre>
      )}
    </dl>
  );
}

/**
 * Historique (lot 9.2b, maquette) : 52 semaines de CA, l'équipe puis chaque personne, face à la même semaine
 * de l'an dernier (C14, C39). Une semaine aux ventes incomplètes n'a pas de point : la ligne
 * s'interrompt, jamais de 0 inventé. Aucun calcul : chaque chiffre vient de la base.
 */
export default async function Historique() {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const ca = creerLecteurSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();
  const periodes = creerLecteurPeriodesSupabase();
  const [statistiques, fraicheur] = await Promise.all([lire('chiffres clés', () => periodes.statistiques()), lire('fraîcheur', () => ecran.fraicheur())]);

  const tete = <TetePage titre={titreEcran('historique')} precision="CA par semaine, 12 derniers mois" precisionTelephone="CA par semaine sur 12 mois" fraicheur={fraicheur} retour="/plus" fraicheurTelephone={false} horsLigne={statistiques === null} />;
  if (statistiques === null) {
    return (
      <>
        <EnTete actif="historique" />
        <main id="contenu" className="aujourdhui">
          {tete}
          <CarteErreur action="/historique" jour={null} />
        </main>
      </>
    );
  }

  const equipe = statistiques.find((s) => s.bloc === 'equipe' && s.ligne === 'total') ?? null;
  const n1 = (equipe?.nbSemainesComparees ?? 0) > 0;
  // Ordre des lectures : le haut de la page d'abord (src/lib/lectures-gardees.ts).
  const constat = lire('constat', () => periodes.constatHistorique());
  const semainesLues = lire('semaines', () => ca.historique());
  const semainesTotalLues = lire('semaines, CA total', () => periodes.semainesTotal());
  const totalLu = lire('CA total', () => periodes.historiqueTotal());
  const disponibiliteLue = lire('disponibilité de l’an dernier', () => periodes.disponibiliteN1());
  // Regroupement pour l'affichage seulement : chaque valeur vient telle quelle de la base.
  const de = (semaines: SemaineHistorique[] | null, s: Pick<Statistiques, 'bloc' | 'ligne' | 'commercialRecordId'>) => (semaines ?? []).filter((x) => x.bloc === s.bloc && x.ligne === s.ligne && x.commercialRecordId === s.commercialRecordId);

  async function leConstat() {
    const [c, total] = await Promise.all([constat, totalLu]);
    return <ConstatEcran code={c?.code} phrase={c === null ? null : phraseHistorique(c, undefined, total?.derniereCa ?? null)} retard={fraicheur === null ? null : phraseRetard(fraicheur, jourParis(new Date()))} action="/historique" />;
  }

  async function carteEquipe() {
    const [semaines, disponibilite, toutes] = await Promise.all([semainesLues, disponibiliteLue, semainesTotalLues]);
    // Chaque semaine du total, à la place de la même semaine de l'équipe.
    const parLundi = new Map((toutes ?? []).map((s) => [s.lundi, s]));
    const total = de(semaines, { bloc: 'equipe', ligne: 'total', commercialRecordId: null });
    const saison = noteSaisonnalite(null, n1);
    return (
      <section className="carte" aria-labelledby="t-equipe">
        {semaines === null ? (
          <>
            <h2 id="t-equipe">Équipe</h2>
            <p role="alert">Courbes non lues : la base n’a pas répondu.</p>
          </>
        ) : (
          <Courbe
            titre={{ id: 't-equipe', texte: 'Équipe et CA total' }}
            echelle="semaines"
            nom="CA de l’équipe et CA total par semaine"
            points={pointsDesSemaines(total)}
            serie={{ nom: 'Équipe, 12 derniers mois', valeurs: total.map((s) => s.ca) }}
            reference={{ nom: 'Équipe, un an plus tôt', valeurs: total.map((s) => s.caN1) }}
            repere={equipe?.derniereObjectif ? { nom: `Objectif de ${formaterEurosRonds(equipe.derniereObjectif)}`, valeurs: total.map(() => equipe.derniereObjectif) } : null}
            total={
              toutes === null
                ? null
                : {
                    serie: { nom: 'CA total, 12 derniers mois', valeurs: total.map((s) => parLundi.get(s.lundi)?.ca ?? null) },
                    reference: { nom: 'CA total, un an plus tôt', valeurs: total.map((s) => parLundi.get(s.lundi)?.caN1 ?? null) },
                    repere: { nom: 'Objectif du CA total, par semaine', valeurs: total.map((s) => parLundi.get(s.lundi)?.objectif ?? null) },
                  }
            }
          />
        )}
        {semaines !== null && toutes === null && <p role="alert">Courbe du CA total non lue : la base n’a pas répondu.</p>}
        {equipe !== null && equipe.derniereLundi !== null && <ChiffresCles lundi={equipe.derniereLundi} c={equipe} plusTard={premiereComparaison(disponibilite)} />}
        <div className="sous-courbe">
          {saison !== null && <p className="saison">{saison}</p>}
        </div>
        <Calcul>
          {!n1 && disponibilite !== null && <p>{raisonN1(disponibilite, 'semaine')}</p>}
          <p>CA net de l’équipe du lundi au dimanche, freelances non compris. La dernière semaine de la courbe est en cours. Une semaine sans ventes complètes n’a pas de point.</p>
          <p>L’objectif tracé est celui d’aujourd’hui, sur toute la période : les anciens objectifs ne sont pas connus de l’outil.</p>
          <p>L’objectif du CA total suit l’objectif mensuel total de chaque mois saisi, divisé par 4. Une semaine sans objectif saisi n’a pas de ligne.</p>
        </Calcul>
      </section>
    );
  }

  /** Les chiffres clés de toutes les ventes : la même carte que ceux de l'équipe. */
  async function carteTotal() {
    const [c, disponibilite] = await Promise.all([totalLu, disponibiliteLue]);
    if (c === null) return <CarteNonLue id="t-total" titre={CA_TOTAL} />;
    return (
      <section className="carte" aria-labelledby="t-total">
        <h2 id="t-total">{CA_TOTAL}</h2>
        {equipe?.derniereLundi && c.derniereCa !== null ? <ChiffresCles lundi={equipe.derniereLundi} c={c} plusTard={premiereComparaison(disponibilite)} /> : <p className="vide">Aucune semaine complète pour l’instant.</p>}
        <Calcul>
          <CalculTotal />
        </Calcul>
      </section>
    );
  }

  async function cartesPersonnes(statistiques: Statistiques[]) {
    const semaines = await semainesLues;
    const personnes = (bloc: Statistiques['bloc']) => statistiques.filter((s) => s.bloc === bloc && s.ligne === 'commercial').map((s) => ({ s, semaines: de(semaines, s) }));
    const groupes = { equipe: personnes('equipe'), freelances: personnes('freelances') };
    const echelle = echelleCommune([...groupes.equipe, ...groupes.freelances].flatMap((g) => [{ nom: 'CA', valeurs: g.semaines.map((x) => x.ca) }, { nom: 'un an plus tôt', valeurs: g.semaines.map((x) => x.caN1) }]));
    return (
      <>
        <section className="groupe-historique" aria-labelledby="t-personnes">
          <div className="carte-tete">
            <h2 id="t-personnes">Par commercial</h2>
            <p className="note hors-telephone">Même échelle partout{n1 && ', écart sur 12 mois'}.</p>
          </div>
          <div className="petites-courbes">
            {groupes.equipe.map((g) => (
              <CartePersonne key={g.s.commercialRecordId} {...g} echelle={echelle} />
            ))}
          </div>
        </section>
        {groupes.freelances.length > 0 && (
          <section className="groupe-historique" aria-labelledby="t-freelances">
            <div className="carte-tete">
              <h2 id="t-freelances">Freelances</h2>
              <p className="note">Suivis à part, non comptés dans le CA de l’équipe</p>
            </div>
            <div className="petites-courbes">
              {groupes.freelances.map((g) => (
                <CartePersonne key={g.s.commercialRecordId} {...g} echelle={echelle} />
              ))}
            </div>
          </section>
        )}
      </>
    );
  }

  return (
    <>
      <EnTete actif="historique" />
      <main id="contenu" className="aujourdhui">
        {tete}
        <Suspense fallback={<ConstatAttente />}>
          {leConstat()}
        </Suspense>
        <Suspense fallback={<TableauAttente titre="Équipe" />}>
          {carteEquipe()}
        </Suspense>
        <Suspense fallback={<TableauAttente titre={CA_TOTAL} />}>
          {carteTotal()}
        </Suspense>
        <Suspense fallback={<TableauAttente titre="Par commercial" classe="groupe-historique" />}>
          {cartesPersonnes(statistiques)}
        </Suspense>
        <MisesAJour />
      </main>
    </>
  );
}
