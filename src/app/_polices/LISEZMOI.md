# Polices du tableau de bord

Servies par le site lui-même (`next/font/local`), sans appel à un tiers. Fichiers convertis en WOFF2
sans modification du dessin.

Un seul ajout, dans les trois fichiers Aileron : l'espace insécable (U+00A0), absente de la police, affiche
l'espace de la police. Sans elle, le navigateur prenait une autre police pour les espaces des montants et
des heures. L'espace fine (U+202F) n'existe dans aucune des deux polices : les formats de l'application ne
l'emploient pas (`tests/style/polices.test.ts`).

| Fichiers | Police | Licence | Source |
|---|---|---|---|
| `aileron-400`, `aileron-600`, `aileron-700` | Aileron 1.102 | CC0 1.0 (`LICENCE-Aileron-CC0.txt`) | page officielle de l'auteur : https://dotcolon.net/fonts/aileron/ |
| `dm-serif-text-400-italique` | DM Serif Text 5.200 | SIL Open Font License 1.1 (`LICENCE-DM-Serif-Text-OFL.txt`) | Google Fonts |
