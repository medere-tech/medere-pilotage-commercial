import { Etiquette, Icone } from '@/app/_composants/icones';
import type { DevisEnAttente, SyntheseClients } from '@/lib/alertes/lecteur-pilotage';
import { lienDevis } from '@/lib/alertes/message';
import type { LigneATraiter } from '@/lib/constats/phrases';
import { accorder } from '@/lib/format/accords';
import { formaterEuros, formaterJour, formaterNombre } from '@/lib/format/affichage';
import { afficherClient } from '@/lib/kpi/clients-affiches';
import type { ClientPage, LigneAnciennete, LigneDecroche } from '@/lib/kpi/lecteur-kpi';

import { equipe, NonLu } from './commun';
import { LienDevis, nbARelancer } from './questions';
import { ListeClients } from './suite-clients';

/** Au-delà, la page Devis donne la liste entière. */
const MAX_DEVIS = 20;

const TeteRelances = ({ children }: { children: string }) => (
  <div className="carte-tete" id="devis">
    <div>
      <h2 id="t-relances">Devis à relancer</h2>
      <p className="note">{children}</p>
    </div>
  </div>
);

export function RelancesAttente() {
  return (
    <section className="carte carte-journee hors-telephone" aria-labelledby="t-relances">
      <TeteRelances>Lecture en cours, quelques secondes.</TeteRelances>
      <div className="squelette squelette-decroche" aria-hidden="true" />
    </section>
  );
}

/**
 * Devis de l'équipe à relancer, du plus ancien au plus récent. La base compte combien sont à relancer
 * (C33) et combien ont plus de 30 jours (C44) : ce sont les premiers de sa liste, rangée par ancienneté.
 */
export async function Relances(p: { devis: Promise<DevisEnAttente[] | null>; decroche: Promise<LigneDecroche[] | null>; anciennete: Promise<LigneAnciennete[] | null>; aTraiter: Promise<LigneATraiter[] | null>; delai: Promise<string | null> }) {
  const [devis, decroche, anciennete, aTraiter, delai] = await Promise.all([p.devis, p.decroche, p.anciennete, p.aTraiter, p.delai]);
  const nb = nbARelancer(decroche);
  if (devis === null || nb === null) {
    return (
      <section className="carte carte-journee hors-telephone" aria-labelledby="t-relances">
        <TeteRelances>Les noms des clients ne sont pas affichés ici.</TeteRelances>
        <div className="notes">
          <NonLu quoi="Devis à relancer non lus" />
          <LienDevis />
        </div>
      </section>
    );
  }
  const tresAnciens = anciennete === null ? 0 : (equipe(anciennete).find((t) => t.tranche === 'de_31_a_90')?.nbDevis ?? 0);
  // Montant total : celui de « À traiter » (C31), donné par la base ; absent si les ventes sont en retard.
  const total = aTraiter?.flatMap((l) => l.motifs).find((m) => m.regle === 'devis_a_relancer')?.valeurs.montant;
  const affiches = devis.filter((d) => d.bloc === 'equipe').slice(0, Math.min(nb, MAX_DEVIS));
  return (
    <section className="carte carte-journee hors-telephone" aria-labelledby="t-relances">
      <TeteRelances>
        {nb === 0
          ? 'Aucun devis de l’équipe à relancer aujourd’hui.'
          : `Sans signature depuis ${delai === null ? 'trop longtemps' : `plus de ${delai} jours`}. ${nb > affiches.length ? `Voici les ${affiches.length} plus anciens. ` : ''}Les noms des clients ne sont pas affichés ici.`}
      </TeteRelances>
      {affiches.length > 0 && (
        <div className="defilement" role="region" aria-labelledby="t-relances" tabIndex={0}>
          <table className="tableau-liste tableau-relances">
            <thead>
              <tr>
                <th scope="col">Commercial</th>
                <th scope="col">Créé le</th>
                <th scope="col">Ancienneté</th>
                <th scope="col">Montant</th>
                <th scope="col">Fiche du devis</th>
              </tr>
            </thead>
            <tbody>
              {affiches.map((d, i) => (
                <tr key={d.devisRecordId}>
                  <th scope="row">{d.nom ?? 'Sans nom'}</th>
                  <td>{formaterJour(d.creeLe)}</td>
                  <td>
                    <Etiquette ton={i < tresAnciens ? 'erreur' : 'alerte'} icone={i < tresAnciens ? 'attention' : 'horloge'}>
                      {accorder(d.ancienneteJours, 'jour', 'jours')}
                    </Etiquette>
                  </td>
                  <td>{formaterEuros(d.montant)}</td>
                  <td>
                    <a href={lienDevis(d.devisRecordId)} target="_blank" rel="noreferrer" className="lien-fiche">
                      Ouvrir<span className="lecture"> le devis de {formaterEuros(d.montant)} dans Airtable, nouvel onglet</span>
                      <Icone nom="sortie" taille={14} />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="ligne-total">
                <th scope="row">Total</th>
                <td />
                <td>{formaterNombre(nb)} devis</td>
                <td>{total === undefined ? '' : formaterEuros(Number(total).toFixed(2))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <div className="notes">
        <LienDevis />
      </div>
    </section>
  );
}

const titreClients = (annee: number | null) => (annee === null ? 'Clients à réinscrire' : `Clients de ${annee} à réinscrire`);

export function ClientsAttente() {
  return (
    <section className="carte carte-journee" aria-labelledby="t-reinscrire">
      <div className="carte-tete">
        <div>
          <h2 id="t-reinscrire">{titreClients(null)}</h2>
          <p className="note" role="status">
            Lecture en cours, quelques secondes.
          </p>
        </div>
      </div>
      <div className="squelette squelette-decroche" aria-hidden="true" />
    </section>
  );
}

/** Clients à réinscrire (C46), du plus gros montant au plus petit : 20 lignes, puis la suite. */
export async function ClientsAReinscrire(p: { page: Promise<{ total: number; lignes: ClientPage[] } | null>; clients: Promise<SyntheseClients | null> }) {
  const [page, clients] = await Promise.all([p.page, p.clients]);
  const annee = clients?.disponible ? clients.anneeReference : null;
  return (
    <section className="carte carte-journee" aria-labelledby="t-reinscrire">
      <div className="carte-tete">
        <div>
          <h2 id="t-reinscrire">{titreClients(annee)}</h2>
          <p className="note">Situation d’aujourd’hui, du plus gros montant au plus petit, freelances et clients sans commercial compris. Les noms des clients ne sont pas affichés ici.</p>
        </div>
      </div>
      {page === null ? (
        <div className="notes">
          <NonLu quoi="Clients à réinscrire non lus" />
        </div>
      ) : page.lignes.length === 0 ? (
        <p className="notes">Aucun client à réinscrire.</p>
      ) : (
        <ListeClients premieres={page.lignes.map(afficherClient)} total={page.total} colonneMontant={annee === null ? 'Montant' : `Montant ${annee}`} />
      )}
    </section>
  );
}
