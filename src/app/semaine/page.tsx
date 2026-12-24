import { quand } from '@/app/_aujourdhui/fraicheur';
import { CarteErreur } from '@/app/_composants/carte-erreur';
import { Chiffre, Ecart, totalEquipe } from '@/app/_composants/chiffres';
import { TableauComparaison, TableauMoyennes } from '@/app/_composants/comparaisons';
import { ConstatEcran } from '@/app/_composants/constat';
import { AnomaliesCommerciaux } from '@/app/_composants/etat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete, NavigationPeriode } from '@/app/_composants/navigation';
import { TetePage } from '@/app/_composants/tete';
import { CarteEquipe } from '@/app/_periodes/equipe';
import { Freelances, Personnes } from '@/app/_periodes/personnes';
import { PiedPeriode } from '@/app/_periodes/pied';
import { JourParJour, RythmeAppels } from '@/app/_periodes/semaine';
import { exigerAcces } from '@/lib/acces/garde';
import { creerLecteurAujourdhuiSupabase } from '@/lib/aujourdhui/lecteur-supabase';
import { jourDemande, type Comparaison } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { phraseRetard } from '@/lib/constats/phrases';
import { nommerJours, phrasePeriode, raisonN1 } from '@/lib/constats/phrases-periodes';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour } from '@/lib/format/affichage';
import { creerLire } from '@/lib/lecture';
import { creerLecteurPeriodesSupabase } from '@/lib/periodes/lecteur-supabase';
import { creerDepotReglagesSupabase } from '@/lib/reglages/depot-reglages-supabase';
import { valeurFormulaire } from '@/lib/reglages/validation';
import { decalerJour, jourParis } from '@/lib/temps/paris';

export const dynamic = 'force-dynamic';

const lire = creerLire('écran semaine');

/** Seuils « à surveiller », pour les écrire en toutes lettres. */
async function lireSeuils() {
  const reglages = await creerDepotReglagesSupabase().lire();
  const de = (cle: string) => {
    const r = reglages.find((x) => x.cle === cle);
    if (!r) throw new Error(`réglage « ${cle} » absent`);
    return r;
  };
  return { ecart: de('seuil_ecart_net_pct').valeur, limite: valeurFormulaire(de('heure_limite_premier_appel')) };
}

const montantAlors = (c: Comparaison | null) => {
  const reference = c?.disponible ? (totalEquipe(c)?.caReference ?? null) : null;
  return reference === null ? null : <small className="hors-telephone">{formaterEuros(reference)} au même stade</small>;
};

/**
 * Semaine en cours (lot 9.2b, maquette) : le constat, l'équipe face à son objectif, jour par jour, puis
 * par personne, et le rythme d'appels. « ?jour= » montre la semaine de ce jour. Aucun calcul :
 * chaque chiffre vient de la base (C28, C35 à C40).
 */
export default async function Semaine({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const ca = creerLecteurSupabase();
  const ecran = creerLecteurAujourdhuiSupabase();
  const periodes = creerLecteurPeriodesSupabase();
  const aujourdhui = jourParis(new Date());
  const demande = jourDemande((await searchParams).jour);
  const jour = demande ?? aujourdhui;

  const [a, lignes, fraicheur, constat, jours, precedente, anDernier] = await Promise.all([
    lire('équipe', () => ecran.avancement('semaine', jour)),
    lire('par personne', () => periodes.parPersonne('semaine', jour)),
    lire('fraîcheur', () => ecran.fraicheur()),
    lire('constat', () => periodes.constat('semaine', jour)),
    lire('jour par jour', () => periodes.joursSemaine(jour)),
    lire('semaine précédente', () => ca.comparaison('semaine_precedente', jour)),
    lire('an dernier', () => ca.comparaison('semaine_n1', jour)),
  ]);
  if (a === null || lignes === null) {
    return (
      <>
        <EnTete actif="semaine" />
        <main id="contenu" className="aujourdhui">
          <TetePage titre={demande === null ? titreEcran('semaine') : 'Semaine choisie'} precision={null} fraicheur={fraicheur} horsLigne />
          <CarteErreur action="/semaine" jour={demande} />
        </main>
      </>
    );
  }
  const [rythme, seuils, moyennes, disponibilite, anomalies, sources] = await Promise.all([
    lire('rythme d’appels', () => periodes.rythme(jour)),
    lire('seuils', lireSeuils),
    lire('appels du week-end', () => ca.moyennesActivite(jour)),
    lire('disponibilité de l’an dernier', () => periodes.disponibiliteN1()),
    lire('anomalies', () => ca.anomalies()),
    lire('mises à jour', () => ca.etatCollectes()),
  ]);

  const enCours = a.debut <= aujourdhui && aujourdhui <= a.fin;
  const finie = a.fin < aujourdhui;
  const dates = `du ${formaterJour(a.debut)} au ${formaterJour(a.fin)}`;
  const duree = accorder(a.joursOuvres, 'jour ouvré', 'jours ouvrés');
  const equipe = lignes.find((l) => l.bloc === 'equipe' && l.ligne === 'total') ?? null;
  const joursOuvres = (jours ?? []).filter((j) => j.ouvre);
  const terminesNommes = joursOuvres.filter((j) => j.etat === 'termine').map((j) => j.jour);
  const phrase = constat === null ? null : phrasePeriode(constat, undefined, { joursRestants: joursOuvres.filter((j) => j.etat === 'a_venir').map((j) => j.jour), feries: a.feries.map((f) => f.jour) });
  const retard = fraicheur !== null && (enCours || constat?.code === 'donnees_en_retard') ? phraseRetard(fraicheur, aujourdhui) : null;
  const appels = enCours ? (fraicheur?.find((f) => f.donnee === 'appels' && f.enRetard) ?? null) : null;
  const navigation = (
    <NavigationPeriode
      chemin="/semaine"
      jourChoisi={a.debut}
      precedent={{ jour: decalerJour(a.debut, -7), libelle: 'Semaine précédente' }}
      suivant={{ jour: decalerJour(a.debut, 7), libelle: 'Semaine suivante' }}
      libelleChoix="Semaine contenant le"
    />
  );
  const tete = <TetePage titre={enCours ? titreEcran('semaine') : `Semaine ${dates}`} precision={enCours ? `${dates}, ${duree}` : duree} fraicheur={fraicheur} />;

  if (a.debut > aujourdhui) {
    return (
      <>
        <EnTete actif="semaine" />
        <main id="contenu" className="aujourdhui">
          {tete}
          {navigation}
          <section className="carte pas-commencee">
            <h2>Cette semaine n’a pas commencé.</h2>
            <p>Ses chiffres arriveront à partir du {formaterJour(a.debut)}.</p>
          </section>
        </main>
      </>
    );
  }

  return (
    <>
      <EnTete actif="semaine" />
      <main id="contenu" className="aujourdhui">
        {tete}
        {!enCours && navigation}
        <ConstatEcran code={constat?.code} phrase={phrase} retard={retard} action="/semaine" jour={demande} />
        {anomalies !== null && <AnomaliesCommerciaux anomalies={anomalies} />}
        <div className="cartes">
          <CarteEquipe a={a} periode="semaine" titreTelephone="CA de la semaine" statut={equipe?.statut ?? null} finie={finie}>
            <Chiffre nom="Face à la semaine précédente" court="Semaine précédente">
              <Ecart comparaison={precedente} />{' '}
              {montantAlors(precedente)}
            </Chiffre>
            <Chiffre nom="Face à l’an dernier" court="An dernier">
              <Ecart comparaison={anDernier} aPartirDu={disponibilite?.semaines_a_partir_du} />{' '}
              {montantAlors(anDernier)}
            </Chiffre>
          </CarteEquipe>
          <JourParJour jours={jours} caWeekEnd={equipe?.caWeekEnd ?? null} />
        </div>
        <Personnes
          lignes={lignes}
          periode="semaine"
          debut={a.debut}
          finie={finie}
          titre="CA de la semaine, par commercial"
          explication={`Objectif personnel du mois ramené à ${duree}.${finie ? '' : ' Trait noir : repère des jours terminés.'}`}
          comparaisons={[
            { titre: 'Semaine précédente', court: 'Sem. préc.', comparaison: precedente },
            { titre: 'An dernier', court: 'An dernier', comparaison: anDernier, aPartirDu: disponibilite?.semaines_a_partir_du },
          ]}
          joursEcoules={a.joursOuvresEcoules}
          notes={
            <>
              {(precedente === null || anDernier === null) && <p role="alert">Comparaisons non lues : la base n’a pas répondu.</p>}
              {precedente?.disponible && (
                <p>
                  Les comparaisons portent sur le même nombre de jours ouvrés terminés{terminesNommes.length > 0 && ` : ${nommerJours(terminesNommes)}`}. Le CA du week-end est compté dans sa semaine.
                </p>
              )}
            </>
          }
          calcul={
            <>
              <p>Comparaisons sans la journée en cours ni le week-end.</p>
              {anDernier?.motif === 'reference_non_couverte' && disponibilite !== null && <p>{raisonN1(disponibilite, 'semaine')}</p>}
            </>
          }
        />
        <Freelances lignes={lignes} />
        <RythmeAppels lignes={rythme} seuils={seuils} arretes={appels === null ? null : quand(appels.derniereMiseAJour)} />
        {precedente !== null && anDernier !== null && precedente.k > 0 && (
          <details className="carte discret">
            <summary>Détail des comparaisons, en euros</summary>
            <TableauComparaison id="detail-precedente" comparaison={precedente} />
            <TableauComparaison id="detail-an-dernier" comparaison={anDernier} />
          </details>
        )}
        {moyennes !== null && (
          <details className="carte discret">
            <summary>Appels du week-end et des jours fériés</summary>
            <TableauMoyennes id="detail-moyennes" titre="Équipe" lignes={moyennes.lignes} bloc="equipe" />
            <TableauMoyennes id="detail-moyennes-freelances" titre="Freelances" lignes={moyennes.lignes} bloc="freelances" />
          </details>
        )}
        <PiedPeriode lignes={lignes} total="Total de la semaine" sources={sources} />
        {enCours && (
          <details className="carte discret">
            <summary>Voir une autre semaine</summary>
            {navigation}
          </details>
        )}
      </main>
    </>
  );
}
