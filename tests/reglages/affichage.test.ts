import { describe, expect, it } from 'vitest';

import { afficherValeurReglage } from '@/lib/reglages/affichage';

import { figerDate } from '../aide/horloge';

figerDate();

describe('valeur affichée au journal des réglages', () => {
  it('heure, date, nombres avec leur unité', () => {
    expect(afficherValeurReglage('930.00', 'heure (HHMM)')).toBe('9\u00a0h\u00a030');
    expect(afficherValeurReglage('20260201.00', 'date (AAAAMMJJ)')).toBe('dimanche 01/02');
    expect(afficherValeurReglage('13000.50', 'euros')).toBe('13\u202f000,50\u00a0€');
    expect(afficherValeurReglage('5.50', '%')).toBe('5,5 %');
    expect(afficherValeurReglage('7.00', 'jours')).toBe('7 jours');
    expect(afficherValeurReglage('1.00', 'jours ouvrés')).toBe('1 jour ouvré');
    expect(afficherValeurReglage('1.00', 'unité inconnue')).toBe('1 unité inconnue');
    // Réglage supprimé depuis (journal_reglages rend une unité vide).
    expect(afficherValeurReglage('8.00', '')).toBe('8');
  });
});
