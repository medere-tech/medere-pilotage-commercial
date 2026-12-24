import { DetailOutils } from '@/app/_aujourdhui/fraicheur';
import { Calcul } from '@/app/_aujourdhui/calcul';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { Chiffre, EcartPct, PasEncore, Selon } from '@/app/_composants/chiffres';
import { ConstatEcran } from '@/app/_composants/constat';
import { Courbe, echelleCommune, PetiteCourbe, type PointCourbe } from '@/app/_composants/courbe';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import { TetePage } from '@/app/_composants/tete';
import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import type { SemaineHistorique } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { phraseRetard } from '@/lib/constats/phrases';
import { noteSaisonnalite, phraseHistorique, raisonN1 } from '@/lib/constats/phrases-periodes';
import { formaterEuros, formaterEurosRonds, formaterJour } from '@/lib/format/affichage';
import { creerLire } from '@/lib/lecture';
import type { Statistiques } from '@/lib/periodes/lecteur';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { decalerJour, jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('écran historique');
const MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'short' });
const MOIS_ANNEE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const semaineDu = (lundi: string) => `du ${formaterJour(lundi)} au ${formaterJour(decalerJour(lundi, 6))}`;

/** Un nom de mois au premier lundi de chaque mois ; un sur trois sur téléphone. Aucun autre texte dans le dessin. */
function pointsDe(semaines: SemaineHistorique[]): PointCourbe[] {
  return semaines.map((s, i) => {
    const nouveau = i > 0 && s.lundi.slice(0, 7) !== semaines[i - 1]!.lundi.slice(0, 7) && i < semaines.length - 1;
    const mois = MOIS.format(new Date(`${s.lundi}T12:00:00Z`));
    return { cle: s.lundi, libelle: `Semaine ${semaineDu(s.lundi)}${s.enCours ? ' (en cours)' : ''}`, axe: nouveau ? mois : null, axeTelephone: nouveau && ['01', '04', '07', '10'].includes(s.lundi.slice(5, 7)) ? mois : null, siVide: 'non disponible' };
  });
}

/** Une carte par personne : nom, écart avec l'an dernier s'il existe, courbe, total. */
function CartePersonne({ s, semaines, echelle }: { s: Statistiques; semaines: SemaineHistorique[]; echelle: [number, number] }) {
  const nom = s.nom ?? 'Sans nom';
  return (
    <article className="carte carte-historique">
      <div className="carte-tete">
        <h3>{nom}</h3>
        {s.ecartPct !== null && <EcartPct pct={s.ecartPct} />}
      </div>
      <PetiteCourbe nom={nom} points={pointsDe(semaines)} serie={{ nom: '12 derniers mois', valeurs: semaines.map((x) => x.ca) }} reference={{ nom: 'Un an plus tôt', valeurs: semaines.map((x) => x.caN1) }} echelle={echelle} />
      <p className="note hors-telephone">{s.total === null || s.depuis === null ? 'Pas encore disponible' : `${formaterEurosRonds(s.total)} ${s.periodeComplete ? 'sur 12 mois' : `depuis le ${formaterJour(s.depuis)}`}`}</p>
    </article>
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
  const [semaines, statistiques, constat, fraicheur, disponibilite, sources] = await Promise.all([
    lire('semaines', () => ca.historique()),
    lire('chiffres clés', () => periodes.statistiques()),
    lire('constat', () => periodes.constatHistorique()),
    lire('fraîcheur', () => ecran.fraicheur()),
    lire('disponibilité de l’an dernier', () => periodes.disponibiliteN1()),
    lire('mises à jour', () => ca.etatCollectes()),
  ]);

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

  // Regroupement pour l'affichage seulement : chaque valeur vient telle quelle de la base.
  const de = (s: Pick<Statistiques, 'bloc' | 'ligne' | 'commercialRecordId'>) => (semaines ?? []).filter((x) => x.bloc === s.bloc && x.ligne === s.ligne && x.commercialRecordId === s.commercialRecordId);
  const equipe = statistiques.find((s) => s.bloc === 'equipe' && s.ligne === 'total') ?? null;
  const personnes = (bloc: Statistiques['bloc']) => statistiques.filter((s) => s.bloc === bloc && s.ligne === 'commercial').map((s) => ({ s, semaines: de(s) }));
  const groupes = { equipe: personnes('equipe'), freelances: personnes('freelances') };
  const echelle = echelleCommune([...groupes.equipe, ...groupes.freelances].flatMap((g) => [{ nom: 'CA', valeurs: g.semaines.map((x) => x.ca) }, { nom: 'un an plus tôt', valeurs: g.semaines.map((x) => x.caN1) }]));
  const total = de({ bloc: 'equipe', ligne: 'total', commercialRecordId: null });
  const n1 = (equipe?.nbSemainesComparees ?? 0) > 0;
  const saison = noteSaisonnalite(null, n1);
  const plusTard = disponibilite?.semaines_a_partir_du ? `Disponible à partir de ${MOIS_ANNEE.format(new Date(`${disponibilite.semaines_a_partir_du}T12:00:00Z`))}` : 'Pas encore disponible';

  return (
    <>
      <EnTete actif="historique" />
      <main id="contenu" className="aujourdhui">
        {tete}
        <ConstatEcran code={constat?.code} phrase={constat === null ? null : phraseHistorique(constat)} retard={fraicheur === null ? null : phraseRetard(fraicheur, jourParis(new Date()))} action="/historique" />
        <section className="carte" aria-labelledby="t-equipe">
          {semaines === null ? (
            <>
              <h2 id="t-equipe">Équipe</h2>
              <p role="alert">Courbes non lues : la base n’a pas répondu.</p>
            </>
          ) : (
            <Courbe
              titre={{ id: 't-equipe', texte: 'Équipe' }}
              echelle="semaines"
              nom="CA de l’équipe par semaine"
              points={pointsDe(total)}
              serie={{ nom: '12 derniers mois', valeurs: total.map((s) => s.ca) }}
              reference={{ nom: 'Un an plus tôt', valeurs: total.map((s) => s.caN1) }}
              repere={equipe?.derniereObjectif ? { nom: `Objectif de ${formaterEurosRonds(equipe.derniereObjectif)}`, valeurs: total.map(() => equipe.derniereObjectif) } : null}
            />
          )}
          {equipe !== null && equipe.derniereLundi !== null && (
            <dl className="chiffres quatre">
              <Chiffre nom={`Dernière semaine complète, ${semaineDu(equipe.derniereLundi)}`} court={`Semaine ${semaineDu(equipe.derniereLundi)}`}>
                <Selon ordinateur={formaterEuros(equipe.derniereCa!)} telephone={formaterEurosRonds(equipe.derniereCa!)} />
              </Chiffre>
              <Chiffre nom="Même semaine l’an dernier" classe={equipe.derniereEcartPct === null ? undefined : 'hors-telephone'} court="Face à l’an dernier">
                {equipe.derniereCaN1 === null ? <PasEncore>{plusTard}</PasEncore> : formaterEuros(equipe.derniereCaN1)}
              </Chiffre>
              {equipe.derniereEcartPct !== null && (
                <Chiffre nom="Écart" court="Face à l’an dernier">
                  <EcartPct pct={equipe.derniereEcartPct} />
                </Chiffre>
              )}
              {equipe.meilleureLundi !== null && (
                <Chiffre nom="Meilleure semaine" classe="hors-telephone">
                  {formaterEuros(equipe.meilleureCa!)}
                </Chiffre>
              )}
            </dl>
          )}
          <div className="sous-courbe">
            {saison !== null && <p className="saison">{saison}</p>}
          </div>
          <Calcul>
            {!n1 && disponibilite !== null && <p>{raisonN1(disponibilite, 'semaine')}</p>}
            <p>CA net de l’équipe du lundi au dimanche, freelances non compris. La dernière semaine de la courbe est en cours. Une semaine sans ventes complètes n’a pas de point.</p>
            <p>L’objectif tracé est celui d’aujourd’hui, sur toute la période : les anciens objectifs ne sont pas connus de l’outil.</p>
          </Calcul>
        </section>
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
        <details className="carte discret">
          <summary>Détail des mises à jour, outil par outil</summary>
          <DetailOutils sources={sources} />
        </details>
      </main>
    </>
  );
}
