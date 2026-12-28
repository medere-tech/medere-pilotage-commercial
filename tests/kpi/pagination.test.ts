import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Pagination } from '@/app/_composants/pagination';
import { dernierAppel } from '@/lib/kpi/clients-affiches';
import { lireNumeroPage, nbPages, numerosDePage } from '@/lib/kpi/pagination';

/* Lot 9.3.2b : pages numérotées des listes d'une fiche. */
describe('numéro de page dans l’adresse', () => {
  it.each([['3', 3], ['1', 1], [undefined, 1], ['0', 1], ['-2', 1], ['2.5', 1], ['2 ', 1], ['abc', 1], ['1234567', 1], [['2', '3'], 1]])('%j donne %i', (v, page) => {
    expect(lireNumeroPage(v as string)).toBe(page);
  });
});

describe('numéros montrés', () => {
  it('20 lignes par page', () => {
    expect([0, 1, 20, 21, 40, 41].map(nbPages)).toEqual([0, 1, 1, 2, 2, 3]);
  });
  it('la première, la dernière, la page courante et ses voisines ; des points seulement s’ils cachent plus d’une page', () => {
    expect(numerosDePage(1, 3)).toEqual([1, 2, 3]);
    expect(numerosDePage(1, 9)).toEqual([1, 2, null, 9]);
    expect(numerosDePage(4, 9)).toEqual([1, 2, 3, 4, 5, null, 9]);
    expect(numerosDePage(5, 9)).toEqual([1, null, 4, 5, 6, null, 9]);
    expect(numerosDePage(9, 9)).toEqual([1, null, 8, 9]);
  });
});

describe('composant', () => {
  const html = (page: number, total: number) => renderToStaticMarkup(Pagination({ nom: 'clients', unite: 'Clients', page, total, adresse: (n) => `/f?page=${n}` }));
  const liens = (h: string) => [...h.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]);

  it('une seule page : rien', () => {
    expect(html(1, 20)).toBe('');
    expect(html(1, 21)).not.toBe('');
  });
  it('au milieu : précédent, numéros, suivant ; la page courante est dite', () => {
    const h = html(2, 45);
    expect(liens(h)).toEqual(['/f?page=1', '/f?page=1', '/f?page=2', '/f?page=3', '/f?page=3']);
    expect(h).toMatch(/href="\/f\?page=2" aria-current="page"/);
    expect(h.match(/aria-current/g)).toHaveLength(1);
    expect(h).toContain('Clients 21 à 40 sur 45');
  });
  it('aux bouts : « Précédent » puis « Suivant » ne se cliquent plus, et le dernier rang est le vrai', () => {
    expect(liens(html(1, 45))).toEqual(['/f?page=1', '/f?page=2', '/f?page=3', '/f?page=2']);
    expect(liens(html(3, 45))).toEqual(['/f?page=2', '/f?page=1', '/f?page=2', '/f?page=3']);
    expect(html(3, 45)).toContain('Clients 41 à 45 sur 45');
  });
});

it('dernier appel : en jours, jamais « Il y a 1 jours » ; « Non suivi » quand les appels de la personne ne le sont pas', () => {
  const c = (joursDepuisAppel: number | null, etatAppel: 'appele' | 'jamais' | 'sans_numero' = 'appele') => ({ joursDepuisAppel, etatAppel });
  expect([0, 1, 74].map((j) => dernierAppel(c(j), true))).toEqual(['Aujourd’hui', 'Hier', 'Il y a 74 jours']);
  expect(dernierAppel(c(null, 'jamais'), true)).toBe('Jamais appelé');
  expect(dernierAppel(c(null, 'sans_numero'), true)).toBe('Sans numéro lisible');
  expect(dernierAppel(c(null, 'jamais'), false)).toBe('Non suivi');
  expect(dernierAppel(c(3), false)).toBe('Il y a 3 jours');
});
