import { describe, expect, it } from 'vitest';

import { estEmailAutorise, lireListeAutorisee } from '@/lib/acces/liste';

import { emailFactice } from '../aide/factices';

/*
 * Décision de Déthié du 16/12/2026 (ADR-004 amendée) : un email est autorisé seulement
 * s'il figure dans DASHBOARD_EMAILS ET se termine par le domaine Médéré.
 */
const A = emailFactice('personne-a');
const B = emailFactice('personne-b');
const HORS_LISTE = emailFactice('personne-hors-liste');
const AUTRE_DOMAINE = emailFactice('personne-a', 'autre-domaine.example');

describe('liste des personnes autorisées (DASHBOARD_EMAILS)', () => {
  it('lit les adresses séparées par des virgules, sans casse ni espaces', () => {
    const liste = lireListeAutorisee({ DASHBOARD_EMAILS: ` ${A.toUpperCase()} , ${B}  ,` });
    expect(liste).toEqual([A, B]);
  });

  it('variable absente ou vide : liste vide, personne n’entre (fail-closed)', () => {
    expect(lireListeAutorisee({})).toEqual([]);
    expect(lireListeAutorisee({ DASHBOARD_EMAILS: '  ' })).toEqual([]);
  });

  it('autorise une adresse de la liste et du domaine Médéré, sans tenir compte de la casse', () => {
    expect(estEmailAutorise(A, [A, B])).toBe(true);
    expect(estEmailAutorise(` ${B.toUpperCase()} `, [A, B])).toBe(true);
  });

  it('refuse une adresse du domaine Médéré absente de la liste', () => {
    expect(estEmailAutorise(HORS_LISTE, [A, B])).toBe(false);
  });

  it('refuse une adresse de la liste d’un autre domaine (erreur de saisie dans la variable)', () => {
    expect(estEmailAutorise(AUTRE_DOMAINE, [A, AUTRE_DOMAINE])).toBe(false);
  });

  it('refuse un domaine qui ne fait que se terminer par le nom du domaine Médéré', () => {
    const piege = emailFactice('personne-a', `faux-${'medere'}.fr`);
    expect(estEmailAutorise(piege, [piege])).toBe(false);
  });

  it('refuse une adresse vide ou absente', () => {
    expect(estEmailAutorise('', [A])).toBe(false);
    expect(estEmailAutorise(null, [A])).toBe(false);
    expect(estEmailAutorise(undefined, [A])).toBe(false);
  });
});
