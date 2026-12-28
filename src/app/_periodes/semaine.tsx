import { Fragment } from 'react';

import { Calcul } from '@/app/_aujourdhui/calcul';
import { Selon } from '@/app/_composants/chiffres';
import { NomPersonne } from '@/app/_composants/nom';
import { formaterDecimale, formaterDureeHeures, formaterEuros, formaterEurosRonds, formaterHeure, formaterJour, formaterReglage } from '@/lib/format/affichage';
import type { JourSemaine, LigneRythme } from '@/lib/periodes/lecteur';

/** Jour par jour : ce qui est fait, puis ce qu'il faudrait faire chaque jour qui reste (C28). La hauteur n'est que du dessin. */
export function JourParJour({ jours, caWeekEnd }: { jours: JourSemaine[] | null; caWeekEnd: string | null }) {
  const barres = (jours ?? [])
    .filter((j) => !j.weekEnd)
    .map((j) => {
      const prevu = j.etat === 'a_venir' && j.ouvre;
      const montant = prevu ? j.ilFaudrait : j.caEquipe;
      return {
        cle: j.jour,
        jour: formaterJour(j.jour),
        // Un férié n'affiche un montant que s'il y a eu des ventes ce jour-là.
        montant: j.ferie !== null && (montant === null || Number(montant) === 0) ? null : montant,
        texte: j.ferie !== null ? 'Férié' : prevu && montant === null ? 'À venir' : null,
        etat: j.ferie !== null ? 'férié' : prevu ? (montant === null ? '' : 'il faudrait') : j.etat === 'en_cours' ? 'en cours' : 'fait',
        prevu,
      };
    });
  if (caWeekEnd !== null) barres.push({ cle: 'week-end', jour: 'week-end', montant: caWeekEnd, texte: null, etat: 'compté ici', prevu: false });
  const max = Math.max(1, ...barres.map((b) => Number(b.montant ?? 0)));
  return (
    <section className="carte carte-jours" aria-labelledby="t-jours">
      <h2 id="t-jours">Jour par jour</h2>
      {jours === null ? (
        <p role="alert">Jours non lus : la base n’a pas répondu.</p>
      ) : (
        <ul className="jours">
          {barres.map((b) => (
            <li key={b.cle}>
              {b.montant === null ? (
                <b>{b.texte}</b>
              ) : (
                <b title={formaterEuros(b.montant)}>
                  <span className="hors-telephone">{formaterEuros(b.montant)}</span>
                  <span className="hors-ordinateur">{formaterEurosRonds(b.montant)}</span>
                </b>
              )}
              <span className={`jour-barre${b.prevu ? ' jour-prevu' : Number(b.montant ?? 0) === 0 ? ' jour-vide' : ''}`} style={{ height: `${Math.max(3, (Math.max(0, Number(b.montant ?? 0)) / max) * 117).toFixed(0)}px` }} aria-hidden="true" />{' '}
              <span className="jour-nom">
                {b.jour.split(' ').map((m, i) => (
                  <Fragment key={m}>
                    {i > 0 && ' '}
                    <span>{m}</span>
                  </Fragment>
                ))}
              </span>{' '}
              <span className="jour-etat">{b.etat === 'il faudrait' ? <Selon ordinateur={b.etat} telephone="visé" /> : b.etat === 'compté ici' ? <span className="hors-telephone">{b.etat}</span> : b.etat}</span>
            </li>
          ))}
        </ul>
      )}
      <Calcul>
        <p>Il faudrait : ce qui reste à faire pour l’objectif de la semaine, partagé entre les jours ouvrés après aujourd’hui.</p>
        <p>Le CA du samedi et du dimanche compte dans la semaine. Sur téléphone, les montants de ce graphique sont arrondis à l’euro.</p>
      </Calcul>
    </section>
  );
}

const MENTION = 'à surveiller';

function Mesure({ valeur, signalee }: { valeur: string | null; signalee: boolean }) {
  if (valeur === null) return <>-</>;
  return signalee ? <span className="tardif">{`${valeur}, ${MENTION}`}</span> : <>{valeur}</>;
}

/** Rythme d'appels (C38) : moyennes par jour, avec la moyenne de l'équipe et ce qui est à surveiller. */
export function RythmeAppels({ lignes, seuils, arretes }: { lignes: LigneRythme[] | null; seuils: { ecart: string; limite: string } | null; arretes: string | null }) {
  const ordre = lignes === null ? [] : [...lignes.filter((l) => l.bloc === 'equipe' && l.ligne === 'commercial'), ...lignes.filter((l) => l.ligne === 'moyenne'), ...lignes.filter((l) => l.bloc === 'freelances')];
  const horsMoyenne = (l: LigneRythme) => l.ligne === 'commercial' && l.joursRetenus === 0 && (l.joursAbsence ?? 0) > 0;
  const mesures = (l: LigneRythme) => [
    { titre: 'Appels par jour', court: 'Appels', valeur: l.appelsParJour === null ? null : formaterDecimale(l.appelsParJour), signalee: l.appelsASurveiller },
    { titre: 'Temps au téléphone', court: 'Au téléphone', valeur: l.dureeParJourSecondes === null ? null : formaterDureeHeures(l.dureeParJourSecondes), signalee: l.dureeASurveiller },
    { titre: 'Premier appel', court: 'Premier appel', valeur: l.premierAppel, signalee: l.premierAppelASurveiller },
  ];
  const vide = lignes !== null && lignes.every((l) => l.appelsParJour === null && !horsMoyenne(l));
  return (
    <section className="carte carte-journee" aria-labelledby="t-rythme">
      <div className="carte-tete">
        <div>
          <h2 id="t-rythme">
            <Selon ordinateur="Rythme d’appels, en moyenne par jour" telephone="Rythme d’appels" />
          </h2>
          <p className="note">
            <Selon ordinateur="Jours d’absence exclus. « À surveiller » : nettement sous la moyenne de l’équipe." telephone="Moyennes par jour, hors absences" />
          </p>
        </div>
        {arretes !== null && <p className="retard">Appels arrêtés à {arretes}</p>}
      </div>
      {lignes === null ? (
        <p role="alert" className="notes">Rythme d’appels non lu : la base n’a pas répondu.</p>
      ) : vide ? (
        <p className="notes vide">Les moyennes arrivent après un premier jour ouvré terminé, hors journée spéciale.</p>
      ) : (
        <>
          <div className="defilement tableau-large" role="region" aria-labelledby="t-rythme" tabIndex={0}>
            <table className="tableau-periode tableau-rythme">
              <thead>
                <tr>
                  <th scope="col">Commercial</th>
                  <th scope="col" className="nombre">Appels par jour</th>
                  <th scope="col" className="nombre">Temps au téléphone</th>
                  <th scope="col" className="nombre">Premier appel</th>
                </tr>
              </thead>
              <tbody>
                {ordre.map((l) => (
                  <tr key={l.commercialRecordId ?? 'moyenne'} className={l.ligne === 'moyenne' ? 'ligne-total' : undefined}>
                    <th scope="row">
                      {l.ligne === 'moyenne' ? 'Moyenne équipe' : <NomPersonne id={l.commercialRecordId} nom={l.nom} />}
                      {l.bloc === 'freelances' && <small>Freelance, non comparé</small>}
                    </th>
                    {horsMoyenne(l) ? (
                      <>
                        <td className="nombre raison">En congé, hors moyenne</td>
                        <td colSpan={2} />
                      </>
                    ) : (
                      mesures(l).map((m) => (
                        <td key={m.titre} className="nombre">
                          <Mesure valeur={m.valeur} signalee={m.signalee} />
                        </td>
                      ))
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="cartes-telephone rythme-telephone">
            {ordre.map((l) => (
              <li key={l.commercialRecordId ?? 'moyenne'} className={l.ligne === 'moyenne' ? 'moyenne' : undefined}>
                <b>{l.ligne === 'moyenne' ? 'Équipe' : <NomPersonne id={l.commercialRecordId} nom={l.nom} />}</b>{' '}
                {horsMoyenne(l) ? (
                  <span className="raison">En congé, hors moyenne</span>
                ) : (
                  <dl className="chiffres trois">
                    {mesures(l).map((m) => (
                      <div key={m.titre}>
                        <dt>{m.court}</dt>
                        <dd>
                          <Mesure valeur={m.valeur} signalee={false} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="notes">
        <Calcul>
          <p>
            À surveiller, appels et temps au téléphone : {seuils === null ? 'nettement' : `au moins ${formaterReglage(seuils.ecart)} %`} sous la moyenne de l’équipe. À surveiller, premier appel : heure moyenne après{' '}
            {seuils === null ? 'l’heure limite des alertes' : formaterHeure(seuils.limite)}, la même limite que l’alerte. Ces seuils se changent dans la page Réglages.
          </p>
          <p>Moyennes des jours ouvrés terminés. Appels sortants Aircall et Flunter, comptés une seule fois quand les deux outils voient le même. Les journées spéciales ne comptent pas. La moyenne de l’équipe ne compte ni les freelances ni les personnes suivies sur le CA seulement.</p>
          <p>Durée des appels Flunter : prise telle que Flunter la donne. On ne sait pas encore si elle inclut la sonnerie.</p>
        </Calcul>
      </div>
    </section>
  );
}
