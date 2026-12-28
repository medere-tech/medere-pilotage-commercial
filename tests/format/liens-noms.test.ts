import { describe, expect, it } from 'vitest';

import { creerAnnuaire, decouperNoms } from '@/lib/format/noms';

const personnes = [
  { id: 'recA', nom: 'Ana Factice' },
  { id: 'recB', nom: 'Bruno Factice' },
  { id: 'recC1', nom: 'Carl Un' },
  { id: 'recC2', nom: 'Carl Deux' },
];

describe('noms d’une phrase et fiches', () => {
  const annuaire = creerAnnuaire(personnes);

  it('prénom ou nom entier : la bonne personne, le reste du texte inchangé', () => {
    expect(decouperNoms('Ana et Bruno Factice décrochent.', annuaire)).toEqual([
      { texte: 'Ana', id: 'recA' },
      { texte: ' et ', id: null },
      { texte: 'Bruno Factice', id: 'recB' },
      { texte: ' décrochent.', id: null },
    ]);
  });

  it('même prénom : seul le nom entier désigne quelqu’un', () => {
    expect(decouperNoms('Carl Deux', annuaire)).toEqual([{ texte: 'Carl Deux', id: 'recC2' }]);
    expect(decouperNoms('Carl', annuaire)).toEqual([{ texte: 'Carl', id: null }]);
  });

  it('même nom entier pour deux personnes : aucun lien, jamais au hasard', () => {
    const doublon = creerAnnuaire([{ id: 'rec1', nom: 'Dina Même' }, { id: 'rec2', nom: 'Dina Même' }]);
    expect(decouperNoms('Dina Même', doublon)).toEqual([{ texte: 'Dina Même', id: null }]);
  });

  it('la même personne citée deux fois dans la liste garde son lien', () => {
    expect(decouperNoms('Ana', creerAnnuaire([personnes[0]!, personnes[0]!]))).toEqual([{ texte: 'Ana', id: 'recA' }]);
  });

  it('jamais au milieu d’un mot, accents compris ; sans nom ou sans annuaire : texte entier', () => {
    expect(decouperNoms('Analyse, Anaïs, MarieAna, ÉAna', annuaire)).toEqual([{ texte: 'Analyse, Anaïs, MarieAna, ÉAna', id: null }]);
    expect(decouperNoms('Rien', creerAnnuaire([{ id: null, nom: 'Ana' }, { id: 'recX', nom: null }]))).toEqual([{ texte: 'Rien', id: null }]);
  });
});
