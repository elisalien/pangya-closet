# Prompt : refonte UX, catégories et color picker du viewer

> À coller tel quel dans une nouvelle session Claude Code ouverte sur `pangya-creator`.

---

## Contexte

Tu travailles sur le viewer web de `pangya-creator` (`viewer/`), un créateur de personnages 3D en Three.js. Le panneau de gauche est construit dans `viewer/main.js` (section `// ---------- UI ----------`, vers la ligne 4084) et décrit dans `viewer/index.html` (lignes 88-135). Les styles sont dans `viewer/style.css`. Toute l'interface est en français.

Le projet a un graphe graphify (`graphify-out/graph.json`). Commence par `graphify query` pour t'orienter, puis lance `graphify update .` après tes modifications.

### Ce qui existe aujourd'hui

**Le rail** (`nav.rail`) mélange deux choses :

- les **zones du corps**, générées par `buildZoneTabs()` à partir de `ZONES` : Ensemble, Tête, Visage, Haut, Mains, Bas, Accessoires ;
- des **onglets sans rapport avec l'habillage** : Monde (plusieurs persos, éclairage), Ambiance, Looks.

**L'onglet Ambiance** contient la lumière, la caméra, mais aussi le **mode VTuber** (bouche au micro, corps à la webcam, injecté par `viewer/vtuber.js` en haut de `#pane-mood .scroll`) et la **sortie Spout**. Le **mode photo** est un bouton séparé dans la barre du haut (`#photo`, touche P). Résultat : quatre usages très différents (créer un perso, composer une scène, streamer, faire une photo) sont rangés au même niveau ou cachés les uns dans les autres.

**La zone Visage** regroupe 5 emplacements : `face`, `face_acc`, `glasses`, `earrings`, `piercings`.

- `face_acc` (« Accessoire visage ») vient des modèles du jeu dont le nom correspond à `^[a-z]+_fc_a` (`tools/build_manifest.py`, fonction `slot_for`). Il contient 1210 objets, dont **178 lunettes du jeu** (« Lunettes spirales », « Lunettes de soleil rose », « Lunettes cyber », « Lunettes intello »…). Il contient aussi des masques, des cache-œil, des stickers de joue, des moustaches.
- `glasses` (« Lunettes ») contient les **lunettes procédurales** que j'ai créées (`GLASSES` et `FRAMES` dans `viewer/extras.js` : rondes, ovales, aviateur, cœur, étoile, visière…, avec leurs coloris).
- Les lunettes du jeu sont donc dans « Accessoire », et mes lunettes sont dans « Lunettes ». Il faut chercher à deux endroits pour la même chose.
- Une détection par nom existe déjà : `ITEM_KIND` / `itemKinds()` dans `main.js` (vers la ligne 6136), avec les catégories `eyewear`, `eyes`, `mask`, `earrings`, `ears`. Elle sert seulement au look aléatoire.

**Le color picker** est `colorRow()` (`main.js`, vers la ligne 5132) : un `<input type="color">` natif et un curseur « Intensité » sans étiquette visible. Le picker natif de Windows est petit, laid, n'a pas de saisie hexa visible ni de nuancier. `harmonyPanel()` et les presets de couleur de vêtement (`garmentPresetCache`) existent à côté.

**Les piercings** (`PIERCING_SPOTS`, `PIERCING_CATS`, `piercingPanel()`, `piercingPlacements()`, `spotMatrix()`) : 18 emplacements, chacun avec un côté (G, D, les deux) et un bijou (clou, anneau, barre). Le seul réglage fin est un curseur global « Taille des bijoux » (`ADJUST_BY_KIND.piercings`). Il n'y a pas de réglage de position par piercing, pas de taille par piercing, et pas de couleur propre (la couleur des anneaux est partagée avec les boucles d'oreilles via `EARRING_KEY`).

## Objectifs

Priorité absolue : **lisibilité**, et que l'utilisatrice comprenne à quoi sert chaque fonction sans tâtonner.

### 1. Séparer les modes d'utilisation

Remplace le mélange actuel par des **modes** distincts et clairement nommés, au-dessus des zones (par exemple un sélecteur segmenté en haut du panneau ou en tête du rail) :

| Mode | Contenu |
|---|---|
| **Créer** | Zones du corps (habillage, couleurs, silhouette, peau, maquillage, tatouages), Looks |
| **Scène** | Monde (plusieurs persos), lumière, caméra, décor, effets photo |
| **Live** | VTuber (micro, webcam corps), sortie Spout |
| **Photo** | Le mode photo actuel, avec ses réglages regroupés |

- Le rail ne montre que les onglets du mode actif.
- Chaque mode a une phrase d'aide courte sous son titre (ce qu'il fait, en une ligne).
- Garde les raccourcis existants (P pour photo, H pour replier, etc.) et mets à jour la fenêtre d'aide.
- Mémorise le mode actif dans `ui` (`UI_KEY`, `localStorage`) comme la zone active.
- Le passage d'un mode à l'autre ne doit rien casser : la sortie Spout et le VTuber continuent de tourner si on revient en mode Créer.

### 2. Recatégoriser les emplacements

Revois `ZONES`, `SLOT_ORDER`, `SLOT_LABELS` et `SLOT_SHORT` pour que chaque emplacement ait un nom qui dit ce qu'il contient. Proposition de départ, à affiner :

- **Tête** : Coiffure, Chapeau, Oreilles d'animal.
- **Visage** : Visage (expressions et visages du jeu), **Lunettes** (jeu + procédurales), **Masques et cache-œil**, **Décorations de visage** (stickers, moustaches, maquillage du jeu).
- **Bijoux** (nouvelle zone, ou sous-groupe clair) : Boucles d'oreilles, Piercings, Bracelets.
- Haut, Mains, Bas, Accessoires : inchangés sauf si un nom prête à confusion.

Pour les lunettes en particulier :

- Fusionne les lunettes du jeu et mes lunettes procédurales dans **un seul emplacement « Lunettes »**.
- Dans la grille, deux sections : « Lunettes du jeu » et « Lunettes sur mesure » (ou un filtre à pastilles). Les lunettes sur mesure gardent leurs coloris et leurs réglages.
- Classe les objets de `face_acc` dans les nouveaux emplacements avec la même logique que `itemKinds()`. Mets cette classification **au build** dans `tools/build_manifest.py` (nouveau champ ou nouveau slot dans `viewer/manifest.json`), pas à chaque chargement. Garde un fallback runtime si un objet n'est pas classé.
- Vérifie à la main un échantillon : les « Lunettes … » doivent toutes partir dans Lunettes ; les masques, cache-œil et stickers ne doivent pas y arriver. Liste dans le compte rendu les objets ambigus.
- Les deux types de lunettes ne peuvent pas être portés en même temps : en équiper un retire l'autre.

Compatibilité obligatoire :

- Les looks sauvegardés (`restoreState()`, onglet Looks), le look aléatoire (`FILL`, `picks.face_acc`, `itemKinds`), les verrous (`ui.locks`) et l'export (`viewer/export.js`) référencent `face_acc` et `glasses`. Ajoute une migration : un ancien look avec des lunettes du jeu dans `face_acc` doit se recharger avec ces lunettes dans le nouvel emplacement.
- `HOOD_SLOTS`, `PROC_SLOTS`, `addTint()` (test `fc_a` sur le nom de texture) et le placement par personnage (`GLASSES_FIT`) doivent continuer de marcher pour les deux origines de lunettes.
- L'app de bureau (`app/web/`) reconstruit le manifeste à l'import (`app/web/lib/manifest.js`) : applique-y la même classification.

### 3. Lisibilité générale du panneau

- Chaque puce d'emplacement (`buildChips()`) montre un nom complet et compréhensible, pas une abréviation à trois lettres.
- Chaque section de réglages a un titre et, si besoin, une ligne d'aide. Supprime les curseurs sans étiquette visible.
- Les actions destructrices (« Tout retirer », « Position automatique ») sont visuellement distinctes des réglages.
- Garde l'accessibilité actuelle : `role="tab"`, `aria-selected`, navigation clavier, `aria-description` sur les zones.

### 4. Nouveau color picker

Remplace `colorRow()` par un composant réutilisable, utilisé partout où `colorRow()` l'est aujourd'hui :

- Une pastille de couleur cliquable qui ouvre un **popover** intégré (pas le picker natif).
- Dans le popover : carré saturation/luminosité + barre de teinte, champ hexa éditable, pipette (`EyeDropper` si le navigateur l'offre), **nuancier** des couleurs récentes et des couleurs du look en cours.
- Le curseur « Intensité » devient un curseur étiqueté, avec sa valeur en %, et un bouton « Couleur d'origine » au lieu de la règle cachée « intensité à 0 ».
- Comportement inchangé : modifier la couleur fixe l'intensité à 0,85 si elle était à 0, met à jour `t.hex`, `t.color` et appelle `onPick`.
- Utilisable au clavier (flèches dans le carré et sur la barre, Échap pour fermer), lisible en thème clair et sombre, net sur écran HiDPI.
- Pas de dépendance externe : le projet n'en a aucune côté viewer, à part Three.js et MediaPipe.

### 5. Réglages des piercings

Dans `piercingPanel()`, chaque piercing porté (une ligne par emplacement) reçoit un bouton « Ajuster » qui déplie :

- **Taille** de ce piercing (multiplie le `s` de `spotMatrix`).
- **Hauteur** et **Avant / arrière** : décalage le long de la peau, dans le repère du point (axes `y` et `x` de `spotMatrix`).
- **Profondeur** : enfoncement le long de la normale `z`.
- **Rotation** autour de la normale (utile pour les barres et les anneaux).
- Pour les emplacements portés des deux côtés : case « Symétrique » (cochée par défaut) qui applique le même réglage aux deux côtés en miroir.
- **Couleur du bijou** par piercing, avec le nouveau color picker, en plus d'une couleur globale « tous les piercings ». Sépare cette couleur de celle des boucles d'oreilles (`EARRING_KEY`).
- Double-clic sur un curseur : valeur par défaut, comme les autres curseurs d'`ADJUST`.
- Stocke ces valeurs dans `state.adjust[slot].spots[id]` (par exemple `{ side, jewel, s, dy, dx, dz, rot, color }`) pour qu'elles soient sauvegardées dans les looks et exportées. Les anciens looks sans ces champs doivent garder leur rendu actuel.
- Garde les bornes raisonnables : le bijou ne doit pas pouvoir sortir de l'oreille ou du visage de façon absurde.

## Méthode

1. Lis le code concerné avant de proposer quoi que ce soit. Fais un état des lieux court : emplacements actuels, nombre d'objets par emplacement après reclassement, liste des fonctions touchées.
2. Propose la nouvelle arborescence (modes, zones, emplacements, sections) dans un tableau et **attends ma validation** avant d'écrire le code.
3. Implémente par étapes indépendantes, dans cet ordre : modes ; recatégorisation et migration ; color picker ; réglages des piercings. Une étape = un commit.
4. Après chaque étape, vérifie dans le navigateur (`.claude/launch.json`, `preview_start`) : console sans erreur, captures d'écran avant / après, test au clavier.
5. Teste la migration avec un look sauvegardé avant la refonte qui porte des lunettes du jeu, des lunettes procédurales et des piercings.
6. Lance `graphify update .` à la fin.

## Contraintes

- Interface en français, ton court et clair. Pas de jargon technique visible (pas de « slot », « proc », « face_acc »).
- Ne casse pas l'app de bureau Electron (`app/`), la sortie Spout ni le mode VTuber.
- Ne change pas le rendu 3D des objets existants, seulement leur rangement et leurs réglages.
- Pas de nouvelle dépendance npm ou CDN.
- Garde le style du code existant (commentaires en anglais, fonctions courtes, pas de framework).

## Livrable attendu

- Le code modifié, en commits séparés.
- Un compte rendu : nouvelle arborescence, nombre d'objets par emplacement, objets ambigus, captures d'écran, ce qui n'a pas été testé.
