# Prompt — Refonte ergonomique du viewer Pangya Closet

À coller tel quel dans une nouvelle session Claude Code ouverte dans `C:\Users\Ellie\Tools\pangya-creator`.

---

## Contexte

Tu travailles sur **Pangya Closet**, un viewer/créateur de personnages PangYa en Three.js (voir `README.md`).
Fichiers concernés :

- `viewer/index.html` — structure du panneau (rail d'onglets + panes), top bar, dock d'animation.
- `viewer/main.js` (~2550 lignes) — toute la logique UI : `buildSlots`, `buildItems`, `buildVariants`,
  `adjustPanel`, `buildBase`, `buildColors`, `buildSkin`, `buildHair`, `buildNails`, `buildEyes`,
  `harmonyPanel`, `buildLooks`, raccourcis clavier (`keydown` vers la fin du fichier).
- `viewer/extras.js` — accessoires procéduraux (lunettes, oreilles, coiffures bouclées).
- `viewer/style.css` — panneau fixe de 500 px (`#panel`), rail de 72 px, colonne d'emplacements de 132 px.

Après toute modification du viewer, lance `python tools\build_app.py` pour synchroniser `app/web/viewer/`.
Incrémente le cache-buster `?v=` dans `index.html` (CSS, JS) et l'import `extras.js?v=` dans `main.js`.

## Problème actuel (diagnostic)

Les réglages d'une même partie du corps sont éparpillés dans plusieurs onglets :

| Partie | Objet (onglet Tenue) | Couleur (onglet Couleurs) | Visibilité (onglet Corps) | Ajustement |
|---|---|---|---|---|
| Cheveux | slot `hair` + menu « Coiffures de » | section Cheveux + intensité | `ha`, `hb` | — |
| Yeux | — | section Yeux + hétérochromie | — | — |
| Visage | slots `face`, `face_acc`, `glasses` | — | `fc` | sliders lunettes dans `#variants` |
| Tête | slots `hat`, `ears` | « Couleur des cheveux » pour oreilles | — | sliders oreilles |
| Mains | slot `gloves` | Vernis à ongles | `hn`, `wr` | — |
| Haut / Bas / Pieds | `top`, `bottom`, `shoes` | Harmonie + « Paramètres avancés » pièce par pièce | `ts`, `am`, `pv`, `la`, `lb`, `lg`, `ft` | — |
| Peau | — | Teinte de peau | — | — |

Autres frictions :

1. Les 12 emplacements sont une liste plate (`SLOT_ORDER`) sans regroupement par zone.
2. L'onglet Corps affiche des interrupteurs techniques (codes et noms de modèle `.pet`) sans lien avec l'objet qui les cache.
3. La couleur d'un vêtement se règle loin de lui (onglet Couleurs → Paramètres avancés), avec son nom de texture comme seul repère.
4. Coloris (variantes du modèle) et ajustement s'empilent au-dessus de la grille dans `#variants`, sans séparation visuelle claire, et disparaissent pendant une recherche.
5. Le panneau à 500 px fixe mange l'écran ; il ne se replie pas (hors mode photo).
6. Aucun undo/redo : un clic sur « Aléatoire » ou « Tenue de base » perd la tenue en cours.
7. Les raccourcis existent (← → ↑ ↓ Espace 1 2 3 P) mais l'aide `#keys` est discrète et incomplète.

## Objectif

Réorganiser l'interface **par partie du corps**, avec pour chaque partie un seul endroit qui réunit
ses objets, ses coloris, sa couleur, sa visibilité et son ajustement. Améliorer l'utilisabilité générale
sans casser les fonctions existantes ni le format des looks sauvegardés.

## Spécification

### 1. Architecture de l'information

Remplace les onglets Tenue / Couleurs / Corps par un onglet **Personnage** organisé en zones.
Garde Ambiance et Looks tels quels (sauf retouches de cohérence).

Zones proposées (ajuste si les données le justifient) :

- **Tête** : Coiffure, Chapeau, Oreilles d'animal. Réglages propres : couleur et intensité des cheveux,
  source « Coiffures de », visibilité Cheveux / Cheveux (arrière).
- **Visage** : Visage, Accessoire visage, Lunettes. Réglages propres : couleur des yeux + hétérochromie,
  ajustement lunettes, visibilité Visage.
- **Haut du corps** : Haut, Dos (ailes, queue). Réglages : couleur de chaque pièce, visibilité Haut / Bras.
- **Mains** : Gants. Réglages : vernis à ongles, visibilité Mains / Poignets.
- **Bas du corps** : Bas, Chaussures. Réglages : couleurs, visibilité Bas / Cuisses / Tibias / Jambes / Pieds.
- **Accessoire** : Accessoire.
- **Peau** (en tête de liste ou en pied de zone, à toi de trancher) : teinte de peau.
- **Harmonie de tenue** : outil global gardé, accessible en haut de l'onglet ou de la zone Haut/Bas.

Mapping technique à créer dans `main.js` : un objet `ZONES` qui liste pour chaque zone ses slots
(`SLOT_ORDER`), ses codes de base (`BASE_LABELS`), et ses constructeurs de réglages
(`buildHair`, `buildEyes`, `buildNails`, `buildSkin`, couleur par `tintKey`). Les zones sans slot
disponible pour le perso actuel se cachent (comme `availableSlots()`).

### 2. Disposition d'une zone

Pour la zone active, empile de haut en bas, avec des séparateurs nets :

1. **Sélecteur d'emplacement** de la zone (puces ou mini-onglets avec vignette de l'objet porté et
   état « Aucun »). Une zone à un seul slot n'affiche pas ce sélecteur.
2. **Objet porté** : carte compacte (vignette, nom, bouton « Retirer »).
3. **Coloris** du modèle (variantes existantes de `buildVariants`).
4. **Couleur** : nuancier propre à la pièce (presets de `garmentPresets` + couleur libre + origine).
   Pour la Coiffure : nuancier cheveux + intensité. Pour la Visage : yeux.
5. **Ajustement** (lunettes, oreilles seulement) : sliders actuels, repliés par défaut.
6. **Visibilité des pièces du corps** de la zone : interrupteurs avec libellé humain, état
   « caché auto par : <nom de l'objet> » quand une tenue les couvre, bouton pour forcer.
   Ne montre plus le nom de modèle brut, sauf en infobulle.
7. **Grille d'objets** de l'emplacement actif, avec la recherche.

Les sections 3 à 6 sont des blocs repliables (`<details>`) dont l'état ouvert est mémorisé
(localStorage) par type de section. Une section vide ne s'affiche pas.

### 3. Recherche

- La recherche globale reste, mais les résultats sont **groupés par zone puis par emplacement**,
  avec des en-têtes.
- Cliquer un résultat équipe l'objet, sélectionne sa zone et son emplacement, et vide la recherche
  seulement si l'utilisateur le veut (garde la requête, ajoute un bouton « × » visible).
- Affiche le nombre de résultats.

### 4. Navigation et retours

- **Undo / Redo** (Ctrl+Z / Ctrl+Y, boutons dans la top bar) sur : équiper, retirer, coloris,
  couleurs, visibilité, ajustement, aléatoire, tenue de base, chargement d'un look.
  Pile basée sur un snapshot léger (même format que celui des looks : `char`, `equipped`, `adjust`,
  couleurs), 50 entrées max. Regroupe les mouvements de slider continus en une seule entrée.
- « Aléatoire » : option de **verrouiller** une zone ou un emplacement (icône cadenas) pour la garder.
- Le toast `#status` indique ce qui change (« Haut : Veste de golf · coloris 3 »), avec action « Annuler ».
- Raccourcis : garde les existants ; ajoute `Tab`/`Shift+Tab` ou `[ ]` pour changer de zone,
  `?` pour ouvrir une aide complète des raccourcis (overlay). Mets à jour `#keys`.

### 5. Panneau et viewport

- Bouton pour **replier le panneau** en rail seul (touche `H`), état mémorisé. La caméra recadre le
  personnage dans l'espace libéré (reprends la logique de décalage du panneau existante).
- Largeur du panneau redimensionnable (poignée), bornée 380–640 px, mémorisée.
- Sous 900 px de large : panneau en tiroir bas (bottom sheet), zones en onglets horizontaux.
- Option « Mettre en avant la zone » : au survol d'une zone, la caméra peut cadrer
  Visage/Buste/Pied automatiquement (désactivable). Tête et Visage → `face`, Haut/Mains → `bust`,
  Bas → `full`.

### 6. Accessibilité et finitions

- Rôles ARIA corrects (`tablist`/`tab`/`tabpanel`, `aria-selected`, `aria-expanded` sur les sections),
  focus visible, navigation clavier complète dans les grilles (flèches dans la grille quand elle a le focus).
- Libellés et infobulles en français, cohérents (un seul terme par concept : « coloris » = variante
  du jeu, « couleur » = teinte appliquée).
- Contraste AA du texte secondaire (`--faint`) à vérifier.
- Cibles cliquables 32 px minimum.
- Aucune régression perf : pas de rebuild complet du DOM à chaque mouvement de slider ;
  reconstruire seulement la section touchée.

## Contraintes

- Ne change pas le format des looks en localStorage ; un ancien look doit se charger sans erreur.
  Si tu ajoutes des champs (verrous, etc.), rends-les optionnels.
- Garde toutes les fonctions actuelles (Spout, perf, photo, capture, effets, harmonie, coiffures d'autres persos, ✂).
- Pas de framework ni de dépendance ajoutée : JS module vanilla + CSS, comme aujourd'hui.
- Code et commentaires en anglais, UI en français.
- Garde le style visuel actuel (glass, Inter, `--grad`) ; refonte d'organisation, pas de charte.

## Méthode

1. Lis `index.html`, `style.css`, puis les fonctions `build*` de `main.js`. Liste les appelants de chaque
   `build*` avant de les déplacer.
2. Propose d'abord un plan court (zones finales, nouvelles fonctions, ce qui disparaît) et attends mon accord.
3. Implémente par étapes vérifiables : (a) modèle `ZONES` + nouvel onglet en lecture seule,
   (b) migration des réglages par zone, (c) suppression des anciens onglets, (d) undo/redo,
   (e) panneau repliable/redimensionnable/responsive, (f) accessibilité.
4. Après chaque étape, lance `python tools\serve.py`, ouvre `http://localhost:8765/viewer/` dans le
   navigateur intégré, et vérifie : changement de perso, équipement dans chaque zone, coloris, couleurs,
   visibilité auto/forcée, lunettes et oreilles avec ajustement, recherche, chargement d'un ancien look,
   mode photo, capture. Regarde la console : zéro erreur.
5. Termine par `python tools\build_app.py`, mets à jour la section viewer du `README.md`,
   et donne un résumé des changements avec ce qui n'a pas été vérifié.
