import type { AnomalieCommercial, EtatSource } from '@/lib/ca/lecteur';

/** Heure de la dernière collecte réussie de chaque source, et signal de retard (fail-closed visible). */
export function EtatSources({ sources }: { sources: EtatSource[] | null }) {
  if (sources === null) {
    return (
      <section className="sources" aria-labelledby="titre-sources">
        <h2 id="titre-sources">Fraîcheur des données</h2>
        <p role="alert">État des collectes indisponible : la base n’a pas répondu.</p>
      </section>
    );
  }
  const enRetard = sources.filter((s) => s.enRetard);
  return (
    <section className="sources" aria-labelledby="titre-sources">
      <h2 id="titre-sources">Fraîcheur des données (heure de Paris)</h2>
      {enRetard.length > 0 && (
        <p className="alerte" role="status">
          Source en retard : {enRetard.map((s) => s.libelle).join(', ')}. Les chiffres concernés peuvent être anciens.
        </p>
      )}
      <ul>
        {sources.map((s) => (
          <li key={s.source}>
            {s.libelle} : dernière collecte réussie {s.derniereReussite ?? 'jamais'}{' '}
            <span className={s.enRetard ? 'etat-retard' : 'etat-ok'}>{s.enRetard ? '(en retard)' : '(à jour)'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Actifs dont le CA part en non attribué faute de périmètre valide (cadrage §2, fail-closed). */
export function AnomaliesCommerciaux({ anomalies }: { anomalies: AnomalieCommercial[] }) {
  if (anomalies.length === 0) return null;
  return (
    <div className="alerte" role="status">
      <p>À corriger dans Airtable, table Commerciaux : le CA de ces personnes est compté en « Non attribué ».</p>
      <ul>
        {anomalies.map((a, i) => (
          <li key={i}>
            {a.nom ?? 'Nom vide'} : {a.motif}
          </li>
        ))}
      </ul>
    </div>
  );
}
