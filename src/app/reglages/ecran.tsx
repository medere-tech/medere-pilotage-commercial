'use client';

import { unstable_rethrow } from 'next/navigation';
import { useId, useState, useTransition, type ReactNode } from 'react';

import { Etiquette, Icone } from '@/app/_composants/icones';
import type { Absence, CommercialAbsence } from '@/lib/absences/depot-absences';
import { validerAbsence } from '@/lib/absences/validation';
import { formaterJour } from '@/lib/format/affichage';
import { nomsCourts } from '@/lib/format/noms';
import { validerJournee, type Journee } from '@/lib/journees/validation';
import { moisDecale, type Objectif } from '@/lib/objectifs/validation';
import { formaterObjectif, nomMois, periodeAbsence } from '@/lib/reglages/affichage';
import {
  absencesAffichees, cleObjectif, cleObjectifTotal, cleReglage, entreeAbsence, entreeJournee, entreeObjectif, entreeObjectifTotal, entreeReglage, journeesAffichees, modifications, montantAffiche,
  montantTotalAffiche, phrase, reprendre,
  saisieReglage, totalObjectifs, type Brouillon, type Entree,
} from '@/lib/reglages/brouillon';
import { LIBELLES } from '@/lib/reglages/libelles';
import type { EtatEnregistrement } from '@/lib/reglages/modifications';
import { champDuReglage, type Reglage } from '@/lib/reglages/validation';

import { enregistrerAction } from './actions';

export type Donnees = {
  /** null : la base n'a pas répondu pour cette partie. */
  reglages: Reglage[] | null;
  objectifs: Record<string, Objectif[]> | null;
  /** Mois → montant, seulement les mois saisis. */
  objectifsTotaux: Record<string, string> | null;
  absences: { commerciaux: CommercialAbsence[]; liste: Absence[] } | null;
  journees: Journee[] | null;
};

type Saisie = { brouillon: Brouillon; erreurs: Record<string, string>; modifier: (cle: string, entree: Entree | null) => void; bloque: boolean };

const majuscule = (texte: string) => texte.charAt(0).toUpperCase() + texte.slice(1);

/** Carte de la maquette : titre et explication à gauche, champs à droite. */
function Carte({ id, titre, explication, children }: { id: string; titre: string; explication: string; children: ReactNode }) {
  return (
    <section className="carte carte-reglage" aria-labelledby={`t-${id}`} id={id}>
      <div>
        <h2 id={`t-${id}`}>{titre}</h2>
        <p className="hors-telephone">{explication}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}

function Illisible({ quoi }: { quoi: string }) {
  return (
    <div className="alerte" role="alert">
      <p>{quoi} illisibles : la base n’a pas répondu. Rien ne peut être modifié ici pour l’instant.</p>
    </div>
  );
}

function Erreur({ id, message }: { id: string; message: string | undefined }) {
  return message === undefined ? null : (
    <span className="erreur-champ" id={id}>
      {message}
    </span>
  );
}

/** Champ d'un réglage. `suite` : le texte après le champ, à la place de l'unité ; `cache` : libellé lu seulement par un lecteur d'écran. */
function ChampReglage({ reglage, saisie, suite, cache = false, aide }: { reglage: Reglage | undefined; saisie: Saisie; suite?: string; cache?: boolean; aide?: string }) {
  const id = useId();
  if (!reglage) return null;
  const champ = champDuReglage(reglage);
  const cle = cleReglage(reglage.cle);
  const op = saisie.brouillon[cle]?.operation;
  const valeur = op?.type === 'reglage' ? op.valeur : saisieReglage(reglage);
  const erreur = saisie.erreurs[cle];
  const apres = suite ?? (champ?.type === 'number' ? champ.suffixe : '');
  return (
    <div className="champ-reglage">
      <label htmlFor={id} className={cache ? 'lecture' : undefined}>
        {LIBELLES[reglage.cle] ?? reglage.libelle}
      </label>
      <span className="saisie">
        <input
          id={id}
          name={cle}
          type={champ && champ.type !== 'number' ? champ.type : 'text'}
          inputMode={champ?.type === 'number' ? 'decimal' : undefined}
          autoComplete="off"
          className={reglage.unite === 'euros' ? 'champ-large' : champ?.type === 'number' ? 'champ-court' : undefined}
          value={valeur}
          readOnly={champ === null}
          disabled={saisie.bloque}
          onChange={(e) => saisie.modifier(cle, entreeReglage(reglage, e.target.value))}
          aria-invalid={erreur ? true : undefined}
          aria-describedby={[aide && `${id}-aide`, erreur && `${id}-erreur`].filter(Boolean).join(' ') || undefined}
        />
        {apres && <span className="unite">{apres}</span>}
      </span>
      <Erreur id={`${id}-erreur`} message={erreur} />
      {aide && (
        <span className="note" id={`${id}-aide`}>
          {aide}
        </span>
      )}
    </div>
  );
}

/** Un montant pour le CA total du mois choisi (C62). */
function ObjectifTotal({ totaux, mois, saisie }: { totaux: Record<string, string>; mois: string; saisie: Saisie }) {
  const id = useId();
  const cle = cleObjectifTotal(mois);
  const erreur = saisie.erreurs[cle];
  return (
    <div className="champ-reglage">
      <label htmlFor={id}>Objectif mensuel total</label>
      <span className="saisie">
        <input
          id={id}
          name="objectif_total"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="champ-large"
          value={montantTotalAffiche(saisie.brouillon, mois, totaux)}
          disabled={saisie.bloque}
          onChange={(e) => saisie.modifier(cle, entreeObjectifTotal(mois, totaux[mois] ?? null, e.target.value))}
          aria-invalid={erreur ? true : undefined}
          aria-describedby={`${id}-aide${erreur ? ` ${id}-erreur` : ''}`}
        />
        <span className="unite">€</span>
      </span>
      <Erreur id={`${id}-erreur`} message={erreur} />
      <span className="note" id={`${id}-aide`}>
        Pour le CA total, toutes les ventes comprises. Divisé par 4 pour la semaine.
      </span>
    </div>
  );
}

function ObjectifsDuMois({ objectifs, totaux, mois, changerMois, saisie, tout }: { objectifs: Record<string, Objectif[]>; totaux: Record<string, string> | null; mois: string; changerMois: (mois: string) => void; saisie: Saisie; tout: (b: Brouillon) => void }) {
  const id = useId();
  const liste = objectifs[mois] ?? [];
  const court = nomsCourts(liste.map((o) => o.nom));
  const suivant = moisDecale(mois, 1);
  const cible = objectifs[suivant];
  const totalDuMois = totaux === null ? '' : montantTotalAffiche(saisie.brouillon, mois, totaux);
  const total = totalObjectifs(liste.map((o) => montantAffiche(saisie.brouillon, mois, o)));
  return (
    <>
      <div className="tete-objectifs">
        <b>Objectifs du mois</b>
        <span>
          <label htmlFor={`${id}-mois`} className="libelle">
            Mois
          </label>
          <select id={`${id}-mois`} value={mois} onChange={(e) => changerMois(e.target.value)}>
            {Object.keys(objectifs)
              .sort()
              .map((m) => (
                <option key={m} value={m}>
                  {majuscule(nomMois(m, ''))}
                </option>
              ))}
          </select>
        </span>
      </div>
      {totaux === null ? (
        <div className="alerte" role="alert">
          <p>Objectif mensuel total illisible : la base n’a pas répondu. Il ne peut pas être modifié pour l’instant.</p>
        </div>
      ) : (
        <ObjectifTotal totaux={totaux} mois={mois} saisie={saisie} />
      )}
      {liste.length === 0 ? (
        <p className="note">Personne dans l’équipe pour l’instant : la liste vient d’Airtable.</p>
      ) : (
        <>
          <b className="libelle">Objectifs personnels</b>
          <div className="grille-objectifs">
            {liste.map((o) => {
              const cle = cleObjectif(mois, o.commercialRecordId);
              const champ = `${id}-${o.commercialRecordId}`;
              const nom = o.nom ?? 'Sans nom';
              return (
                <div key={o.commercialRecordId} className="champ-reglage">
                  <label htmlFor={champ}>{nom}</label>
                  <span className="saisie">
                    <input
                      id={champ}
                      name={`objectif:${o.commercialRecordId}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={montantAffiche(saisie.brouillon, mois, o)}
                      disabled={saisie.bloque}
                      onChange={(e) => saisie.modifier(cle, entreeObjectif(mois, o, e.target.value, court(nom)))}
                      aria-invalid={saisie.erreurs[cle] ? true : undefined}
                      aria-describedby={saisie.erreurs[cle] ? `${champ}-erreur` : undefined}
                    />
                    <span className="unite">€</span>
                  </span>
                  <Erreur id={`${champ}-erreur`} message={saisie.erreurs[cle]} />
                </div>
              );
            })}
          </div>
          <div className="pied-objectifs">
            <span>
              Total : <b>{total.total === null ? `pas encore disponible, ${total.nbSaisis} sur ${liste.length} saisis` : formaterObjectif(total.total)}</b>
            </span>
            {cible && (
              <button
                type="button"
                className="bouton bouton-pilule hors-telephone"
                disabled={saisie.bloque || (total.nbSaisis === 0 && totalDuMois.trim() === '')}
                onClick={() => {
                  tout(reprendre(saisie.brouillon, mois, liste, suivant, cible, court, totaux));
                  changerMois(suivant);
                }}
              >
                Reprendre ces objectifs en {nomMois(suivant)}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

/** Les alertes de la maquette. Chaque champ est un réglage lu par le moteur ; rien d'autre n'est proposé. */
const ALERTES: { titre: string; champs: [cle: string, suite: string][]; note?: string }[] = [
  { titre: 'Équipe en retard le mercredi', champs: [['seuil_alerte_mercredi_pct', '% de l’objectif'], ['heure_alerte_mercredi', 'heure d’envoi']] },
  { titre: 'Commercial en retard à mi-mois', champs: [['seuil_mi_mois_pct', '% de son objectif']], note: 'Vérifiée une fois la moitié des jours ouvrés du mois passée.' },
  { titre: 'Premier appel tardif', champs: [['heure_limite_premier_appel', 'heure limite']] },
  { titre: 'Activité du jour en baisse', champs: [['seuil_baisse_activite_pct', '% sous sa moyenne'], ['jours_min_moyenne_activite', 'jours nécessaires']], note: 'Envoyée avec le brief du matin, sur le dernier jour ouvré.' },
  { titre: 'Semaine en baisse face à l’an dernier', champs: [['seuil_baisse_n1_pct', '%']] },
  { titre: 'Devis non signé', champs: [['seuil_devis_jours', 'jours']] },
  { titre: 'Plusieurs jours sans vente', champs: [['jours_sans_vente', 'jours ouvrés']] },
];
const APPELS: [cle: string, suite?: string][] = [['seuil_decroche_secondes'], ['seuil_clients_non_appeles_jours', 'jours sans appel'], ['heure_debut_journee'], ['heure_fin_journee'], ['seuil_devis_archive_jours']];
const HORS_REPERES = new Set([
  'objectif_equipe_hebdo', 'heure_brief_matin', 'heure_fin_brief_matin', 'delai_expiration_envoi_heures',
  ...ALERTES.flatMap((a) => a.champs.map(([cle]) => cle)), ...APPELS.map(([cle]) => cle),
]);
/** Ce que le libellé seul ne dit pas. */
const AIDES: Record<string, string> = {
  seuil_ecart_net_pct: 'Sert à « À surveiller » dans Semaine en cours et à « Où ça décroche » dans Vue détaillée.',
  min_contacts_ecart_net: 'En dessous, le chiffre s’affiche sans repère.',
  min_devis_ecart_net: 'En dessous, le chiffre s’affiche sans repère.',
};

const estEntree = (e: React.KeyboardEvent, faire: () => void) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  faire();
};

function Attendu({ attente }: { attente: 'ajout' | 'modification' | 'suppression' }) {
  return <Etiquette ton="alerte" icone="attention">{{ ajout: 'À enregistrer', modification: 'Modifiée', suppression: 'Sera supprimée' }[attente]}</Etiquette>;
}

function EtatAbsence({ du, au, aujourdhui }: { du: string; au: string; aujourdhui: string }) {
  if (au < aujourdhui) return <Etiquette ton="neutre" icone="coche">Terminée</Etiquette>;
  if (du > aujourdhui) return <Etiquette ton="neutre" icone="horloge">À venir</Etiquette>;
  return <Etiquette ton="marque" icone="coche">En cours</Etiquette>;
}

function Absences({ commerciaux, liste, saisie, aujourdhui }: { commerciaux: CommercialAbsence[]; liste: Absence[]; saisie: Saisie; aujourdhui: string }) {
  const id = useId();
  const [nouvelle, setNouvelle] = useState({ commercial: '', du: '', au: '' });
  const [erreur, setErreur] = useState<string | null>(null);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const court = nomsCourts(commerciaux.map((c) => c.nom));
  const affichees = absencesAffichees(liste, saisie.brouillon);
  const ajouter = () => {
    // Même contrôle que le serveur, qui le refait : ici, seulement pour le dire tout de suite.
    const autres = affichees.filter((a) => a.attente !== 'suppression').map((a, i) => ({ ...a, id: a.id ?? -1 - i }));
    const v = validerAbsence(nouvelle, commerciaux.map((c) => c.recordId), autres);
    if (!v.ok) return setErreur((v.erreurs.commercial ?? v.erreurs.du ?? v.erreurs.au)!);
    const nom = court(commerciaux.find((c) => c.recordId === nouvelle.commercial)!.nom);
    saisie.modifier(`absence:nouvelle:${crypto.randomUUID()}`, entreeAbsence({ id: null, commercialRecordId: nouvelle.commercial, nom, du: nouvelle.du, au: nouvelle.au }, null));
    setNouvelle({ commercial: '', du: '', au: '' });
    setErreur(null);
  };
  return (
    <>
      <div className="ajout" role="group" aria-label="Nouvelle absence">
        <div>
          <label htmlFor="absence-qui">Qui</label>
          <select id="absence-qui" value={nouvelle.commercial} disabled={saisie.bloque} onChange={(e) => setNouvelle({ ...nouvelle, commercial: e.target.value })}>
            <option value="">Choisir</option>
            {commerciaux.map((c) => (
              <option key={c.recordId} value={c.recordId}>
                {c.nom}
              </option>
            ))}
          </select>
        </div>
        {(['du', 'au'] as const).map((bord) => (
          <div key={bord}>
            <label htmlFor={`absence-${bord}`}>{majuscule(bord)}</label>
            <input id={`absence-${bord}`} type="date" value={nouvelle[bord]} disabled={saisie.bloque} onKeyDown={(e) => estEntree(e, ajouter)} onChange={(e) => setNouvelle({ ...nouvelle, [bord]: e.target.value })} />
          </div>
        ))}
        <button type="button" className="bouton bouton-pilule" disabled={saisie.bloque} onClick={ajouter}>
          Ajouter
        </button>
        {erreur && (
          <span className="erreur-champ" role="alert">
            {erreur}
          </span>
        )}
      </div>
      {affichees.length === 0 ? (
        <p className="note">Aucune absence saisie.</p>
      ) : (
        <ul className="lignes-reglage">
          {affichees.map((a) => {
            const nom = commerciaux.find((c) => c.recordId === a.commercialRecordId)?.nom ?? a.nom ?? 'Commercial inconnu';
            const enregistree = a.origine;
            return (
              <li key={a.cle} className={a.attente === 'suppression' ? 'supprimee' : undefined}>
                <p className="nom">{nom}</p>
                <div className="dates">
                  {ouverte === a.cle && enregistree ? (
                    <span className="saisie">
                      {(['du', 'au'] as const).map((bord) => (
                        <span key={bord} className="saisie">
                          <label htmlFor={`${id}-${a.cle}-${bord}`}>{bord}</label>
                          <input id={`${id}-${a.cle}-${bord}`} type="date" value={a[bord]} disabled={saisie.bloque} onChange={(e) => saisie.modifier(a.cle, entreeAbsence({ ...a, nom: court(nom), [bord]: e.target.value }, enregistree))} />
                        </span>
                      ))}
                    </span>
                  ) : (
                    a.du && a.au ? periodeAbsence(a) : 'dates incomplètes'
                  )}
                  {enregistree && a.attente === null && a.au >= aujourdhui && <p className="note">retour le {formaterJour(enregistree.retour)}</p>}
                  <Erreur id={`${id}-${a.cle}-erreur`} message={saisie.erreurs[a.cle]} />
                </div>
                {a.attente === null ? <EtatAbsence du={a.du} au={a.au} aujourdhui={aujourdhui} /> : <Attendu attente={a.attente} />}
                <span className="actions">
                  {enregistree && a.attente !== 'suppression' && ouverte !== a.cle && (
                    <button type="button" className="bouton-lien" disabled={saisie.bloque} onClick={() => setOuverte(a.cle)} aria-label={`Modifier les dates de l’absence de ${nom}, ${periodeAbsence(enregistree)}`}>
                      Modifier
                    </button>
                  )}
                  {a.attente === null && enregistree ? (
                    <button
                      type="button"
                      className="bouton-lien"
                      disabled={saisie.bloque}
                      onClick={() => {
                        setOuverte(null);
                        saisie.modifier(a.cle, entreeAbsence({ ...enregistree, nom: court(nom) }, enregistree, true));
                      }}
                      aria-label={`Supprimer l’absence de ${nom}, ${periodeAbsence(enregistree)}`}
                    >
                      Supprimer
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="bouton-lien"
                      disabled={saisie.bloque}
                      onClick={() => {
                        setOuverte(null);
                        saisie.modifier(a.cle, null);
                      }}
                      aria-label={`${enregistree ? 'Rétablir' : 'Retirer'} l’absence de ${nom}`}
                    >
                      {enregistree ? 'Rétablir' : 'Retirer'}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Journees({ liste, saisie }: { liste: Journee[]; saisie: Saisie }) {
  const id = useId();
  const [nouvelle, setNouvelle] = useState({ jour: '', libelle: '' });
  const [erreur, setErreur] = useState<string | null>(null);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const affichees = journeesAffichees(liste, saisie.brouillon);
  const ajouter = () => {
    const autres = affichees.filter((j) => j.attente !== 'suppression').map((j, i) => ({ ...j, id: j.id ?? -1 - i }));
    const v = validerJournee(nouvelle, autres);
    if (!v.ok) return setErreur((v.erreurs.jour ?? v.erreurs.libelle)!);
    saisie.modifier(`journee:nouvelle:${crypto.randomUUID()}`, entreeJournee({ id: null, ...v.valeurs }, null));
    setNouvelle({ jour: '', libelle: '' });
    setErreur(null);
  };
  return (
    <>
      <div className="ajout" role="group" aria-label="Nouvelle journée spéciale">
        <div>
          <label htmlFor="journee-jour">Date</label>
          <input id="journee-jour" type="date" value={nouvelle.jour} disabled={saisie.bloque} onKeyDown={(e) => estEntree(e, ajouter)} onChange={(e) => setNouvelle({ ...nouvelle, jour: e.target.value })} />
        </div>
        <div className="extensible">
          <label htmlFor="journee-libelle">Libellé</label>
          <input id="journee-libelle" type="text" autoComplete="off" value={nouvelle.libelle} disabled={saisie.bloque} onKeyDown={(e) => estEntree(e, ajouter)} onChange={(e) => setNouvelle({ ...nouvelle, libelle: e.target.value })} />
        </div>
        <button type="button" className="bouton bouton-pilule" disabled={saisie.bloque} onClick={ajouter}>
          Ajouter
        </button>
        {erreur && (
          <span className="erreur-champ" role="alert">
            {erreur}
          </span>
        )}
      </div>
      {affichees.length === 0 ? (
        <p className="note">Aucune journée spéciale saisie.</p>
      ) : (
        <ul className="lignes-reglage">
          {affichees.map((j) => {
            const enregistree = j.origine;
            const jour = j.jour ? formaterJour(j.jour) : 'date incomplète';
            return (
              <li key={j.cle} className={j.attente === 'suppression' ? 'supprimee' : undefined}>
                <p className="nom">{jour}</p>
                <div className="dates">
                  {ouverte === j.cle && enregistree ? (
                    <span className="saisie">
                      <input aria-label="Date" type="date" value={j.jour} disabled={saisie.bloque} onChange={(e) => saisie.modifier(j.cle, entreeJournee({ ...j, jour: e.target.value }, enregistree))} />
                      <input aria-label="Libellé" type="text" autoComplete="off" value={j.libelle} disabled={saisie.bloque} onChange={(e) => saisie.modifier(j.cle, entreeJournee({ ...j, libelle: e.target.value }, enregistree))} />
                    </span>
                  ) : (
                    j.libelle
                  )}
                  <Erreur id={`${id}-${j.cle}-erreur`} message={saisie.erreurs[j.cle]} />
                </div>
                {j.attente !== null && <Attendu attente={j.attente} />}
                <span className="actions">
                  {enregistree && j.attente !== 'suppression' && ouverte !== j.cle && (
                    <button type="button" className="bouton-lien" disabled={saisie.bloque} onClick={() => setOuverte(j.cle)} aria-label={`Modifier la journée spéciale du ${formaterJour(enregistree.jour)}`}>
                      Modifier
                    </button>
                  )}
                  {j.attente === null && enregistree ? (
                    <button
                      type="button"
                      className="bouton-lien"
                      disabled={saisie.bloque}
                      onClick={() => {
                        setOuverte(null);
                        saisie.modifier(j.cle, entreeJournee(enregistree, enregistree, true));
                      }}
                      aria-label={`Supprimer la journée spéciale du ${formaterJour(enregistree.jour)}`}
                    >
                      Supprimer
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="bouton-lien"
                      disabled={saisie.bloque}
                      onClick={() => {
                        setOuverte(null);
                        saisie.modifier(j.cle, null);
                      }}
                      aria-label={`${enregistree ? 'Rétablir' : 'Retirer'} la journée spéciale, ${jour}`}
                    >
                      {enregistree ? 'Rétablir' : 'Retirer'}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** Barre de la maquette : ce qui n'est pas encore enregistré, « Annuler » et « Enregistrer ». Après l'envoi, le résultat. */
function Barre({ attente, etat, enCours, annuler, enregistrer }: { attente: [string, Entree][]; etat: EtatEnregistrement | null; enCours: boolean; annuler: () => void; enregistrer: () => void }) {
  const derniere = attente.at(-1);
  if (!derniere) {
    return (
      <div role="status" className={etat ? 'barre-saisie enregistree' : undefined}>
        {etat && (
          <>
            <Icone nom="coche" trait={2} />
            {etat.message}
          </>
        )}
      </div>
    );
  }
  const n = attente.length;
  return (
    <div className="barre-saisie" role="region" aria-label="Modifications non enregistrées">
      <div>
        {etat?.statut === 'refuse' && (
          <p className="erreur-champ" role="alert">
            {etat.message}
          </p>
        )}
        <p role="status">
          <b>{n === 1 ? '1 modification non enregistrée.' : `${n} modifications non enregistrées.`}</b> {n > 1 && 'La dernière : '}
          {phrase(derniere[1])}
        </p>
      </div>
      <span className="actions">
        <button type="button" className="bouton bouton-pilule" disabled={enCours} onClick={annuler}>
          Annuler
        </button>
        <button type="button" className="bouton bouton-fort" disabled={enCours} onClick={enregistrer}>
          {enCours ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </span>
    </div>
  );
}

/**
 * Écran Réglages (lot 9.4a). Tout ce qui est saisi reste dans un brouillon ; rien n'est écrit avant
 * « Enregistrer », et le contrôle qui fait foi est celui du serveur (src/lib/reglages/modifications.ts).
 */
export function EcranReglages({ donnees, moisDepart, aujourdhui, historique }: { donnees: Donnees; moisDepart: string; aujourdhui: string; historique: ReactNode }) {
  const [brouillon, setBrouillon] = useState<Brouillon>({});
  const [etat, setEtat] = useState<EtatEnregistrement | null>(null);
  const [mois, setMois] = useState(moisDepart);
  const [enCours, demarrer] = useTransition();
  const { reglages, objectifs, objectifsTotaux, absences, journees } = donnees;
  const attente = modifications(brouillon);
  const erreurs = etat?.erreurs ?? {};

  const modifier = (cle: string, entree: Entree | null) => {
    setBrouillon((b) => {
      // Retirée puis remise : la dernière modification faite est la dernière annoncée.
      const suite = { ...b };
      delete suite[cle];
      return entree ? { ...suite, [cle]: entree } : suite;
    });
    // Le message d'un champ disparaît dès qu'on le corrige.
    setEtat((e) => {
      if (e?.statut !== 'refuse') return null;
      const reste = Object.fromEntries(Object.entries(e.erreurs).filter(([c]) => c !== cle));
      return Object.keys(reste).length > 0 ? { ...e, erreurs: reste } : null;
    });
  };
  const saisie: Saisie = { brouillon, erreurs, modifier, bloque: enCours };
  const annuler = () => {
    setBrouillon({});
    setEtat(null);
  };
  const enregistrer = () =>
    demarrer(async () => {
      let resultat: EtatEnregistrement;
      try {
        resultat = await enregistrerAction(Object.fromEntries(attente.map(([cle, e]) => [cle, e.operation])));
      } catch (erreur) {
        unstable_rethrow(erreur); // session expirée : la redirection vers la connexion suit son cours
        resultat = { statut: 'refuse', message: 'Enregistrement non confirmé : votre connexion a peut-être expiré. Rechargez la page pour voir ce qui est enregistré.', erreurs: {} };
      }
      demarrer(() => {
        setEtat(resultat);
        if (resultat.statut === 'enregistre') return setBrouillon({});
        // Erreur sur un objectif d'un autre mois : l'écran montre ce mois.
        const enErreur = attente.filter(([cle]) => cle in resultat.erreurs).flatMap(([, { operation: o }]) => (o.type === 'objectif' || o.type === 'objectif_total' ? [o.mois] : []));
        if (enErreur.length > 0 && !enErreur.includes(mois)) setMois(enErreur[0]!);
      });
    });

  const de = (cle: string) => reglages?.find((r) => r.cle === cle);
  const reperes = reglages?.filter((r) => !HORS_REPERES.has(r.cle)) ?? [];
  return (
    <>
      <Carte id="objectifs" titre="Objectifs" explication="La somme des objectifs personnels n’a pas à égaler l’objectif d’équipe.">
        {reglages === null ? <Illisible quoi="Réglages" /> : <ChampReglage reglage={de('objectif_equipe_hebdo')} saisie={saisie} />}
        {objectifs === null ? <Illisible quoi="Objectifs personnels" /> : <ObjectifsDuMois objectifs={objectifs} totaux={objectifsTotaux} mois={mois} changerMois={setMois} saisie={saisie} tout={(b) => { setBrouillon(b); setEtat(null); }} />}
      </Carte>

      <Carte id="alertes" titre="Alertes" explication="Envoyées sur Slack, une seule fois chacune. Le brief du matin part les jours ouvrés.">
        {reglages === null ? (
          <Illisible quoi="Réglages" />
        ) : (
          <>
            <div className="champs">
              <ChampReglage reglage={de('heure_brief_matin')} saisie={saisie} />
              <ChampReglage reglage={de('heure_fin_brief_matin')} saisie={saisie} />
              <ChampReglage reglage={de('delai_expiration_envoi_heures')} saisie={saisie} />
            </div>
            <div>
              {ALERTES.map((a) => (
                <fieldset key={a.titre} className="ligne-alerte">
                  <legend>{a.titre}</legend>
                  <div>
                    <span aria-hidden="true">{a.titre}</span>
                    {a.note && <span className="note">{a.note}</span>}
                  </div>
                  <div className="champs">
                    {a.champs.map(([cle, suite]) => (
                      <ChampReglage key={cle} reglage={de(cle)} saisie={saisie} suite={suite} cache />
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </>
        )}
      </Carte>

      <Carte id="appels" titre="Appels et clients" explication="S’applique aux calculs dès la prochaine mise à jour.">
        {reglages === null ? (
          <Illisible quoi="Réglages" />
        ) : (
          <div className="champs">
            {APPELS.map(([cle, suite]) => (
              <ChampReglage key={cle} reglage={de(cle)} saisie={saisie} suite={suite} />
            ))}
          </div>
        )}
      </Carte>

      <Carte id="absences" titre="Absences" explication="Les jours d’absence sont exclus des moyennes et des alertes.">
        {absences === null ? <Illisible quoi="Absences" /> : <Absences commerciaux={absences.commerciaux} liste={absences.liste} saisie={saisie} aujourdhui={aujourdhui} />}
      </Carte>

      <Carte id="journees" titre="Journées spéciales" explication="Congrès, formation : ces jours ne comptent ni dans les moyennes ni dans les alertes d’appels. Le CA et les objectifs ne changent pas.">
        {journees === null ? <Illisible quoi="Journées spéciales" /> : <Journees liste={journees} saisie={saisie} />}
      </Carte>

      <Carte id="reperes" titre="Repères et comparaisons" explication="Seuils des mots et des couleurs dans les écrans, et minimums pour comparer.">
        {reglages === null ? (
          <Illisible quoi="Réglages" />
        ) : (
          <div className="champs champs-larges">
            {reperes.map((r) => (
              <ChampReglage key={r.cle} reglage={r} saisie={saisie} aide={AIDES[r.cle]} />
            ))}
          </div>
        )}
      </Carte>

      {historique}

      <Barre attente={attente} etat={etat} enCours={enCours} annuler={annuler} enregistrer={enregistrer} />
    </>
  );
}
