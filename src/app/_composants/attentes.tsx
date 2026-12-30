/* Squelettes des cartes, en attendant leurs chiffres (maquette E_Chargement). Aucune lecture, aucun chiffre. */
export const Trait = ({ classe }: { classe: string }) => <div className={`squelette ${classe}`} />;

export const CarteAttente = ({ classe = '' }: { classe?: string }) => (
  <div className={`carte ${classe}`.trim()} aria-hidden="true">
    {['t-40', 't-65', 't-jauge', 't-90', 't-78', 't-66'].map((t) => (
      <Trait key={t} classe={t} />
    ))}
  </div>
);

/** Tableau par personne ou courbe : le titre, puis des lignes. */
export const TableauAttente = ({ titre, classe = 'carte' }: { titre?: string; classe?: string }) => (
  <section className={`${classe} squelette-journee`}>
    {titre !== undefined && <h2>{titre}</h2>}
    {[1, 2, 3, 4, 5, 6].map((i) => (
      <div key={i} aria-hidden="true">
        <Trait classe="t-nom" />
        <Trait classe="t-fenetre" />
        <Trait classe="t-chiffres" />
      </div>
    ))}
  </section>
);
