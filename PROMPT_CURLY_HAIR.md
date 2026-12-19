# Prompt — Nouvelles coiffures bouclées (homme et femme), modèles et textures dans le style du jeu

À coller tel quel dans une nouvelle session Claude Code (modèle Fable) ouverte dans
`C:\Users\Ellie\Tools\pangya-creator`.

---

## Contexte

Tu travailles sur **Pangya Closet**, un viewer/créateur de personnages PangYa en Three.js. Lis d'abord
`README.md` en entier, puis les fichiers ci-dessous.

- `viewer/extras.js`, section `// ---------- curly hairstyles ----------` (vers la ligne 414) :
  les 8 coiffures bouclées actuelles (`HAIR`: short, afro, bob, mid, long, pigtails, ponytail, puffs).
  Elles sont **procédurales** : une sphère coupée + des centaines de tores (`TorusGeometry`) et de
  tubes hélicoïdaux (`TubeGeometry`), sans texture, colorés par vertex colors.
  Résultat : 5 000 à 40 000 triangles, rendu « plastique », aucun lien avec le style du jeu.
- `tools/hair_variants.py` : mesure les têtes (`data/hair/heads.json` : crâne, largeur, arrière,
  hauteur des yeux, dans l'espace de `Bip01_Head`) et fabrique des coupes courtes à partir des
  modèles du jeu. Réutilise ses fonctions (`load_glb`, `accessor`, `head_ibm`, `positions`).
- `tools/pet2glb.py` : format des `.glb` produits depuis le jeu (textures externes dans
  `material.extras.texture`, espace PangYa miroir sur X).
- `viewer/main.js` : la teinte « cheveux » s'applique à toute texture dont le nom contient `hair`
  (vers la ligne 680) ; le shader garde les zones de peau peintes dans les textures de cheveux.
- Modèles du jeu à étudier : `data/glb/<perso>/*_ha_*.glb` et leurs textures dans
  `data/extracted/data/avatar/<perso>/` (`*hair*.jpg`, `*_ha_*.jpg`, `*_mask.jpg`).

## Référence mesurée sur les cheveux du jeu (à respecter)

- 353 coiffures de base (`*_ha_NN.glb`) : **142 à 2 250 triangles, médiane ≈ 830**.
- Textures : **256×256 dans la grande majorité**, beaucoup de 128×128, quelques 64×64. JPG.
- Le volume est fait de **grosses mèches en coque** (feuilles et blocs low poly), pas de brins.
  L'ombrage et les reflets sont **peints dans la texture** (rendu Lambert simple dans le jeu).
- Skinning : la calotte sur `Bip01 Head` ; les mèches qui pendent sur des os de mèche du
  personnage (`Hair L/R Sideburns 01-04`, `Bone01..04`, `headband_Bone02-04`…) pour bouger
  pendant les animations.

Ouvre 6 à 10 de ces modèles et leurs textures (hommes et femmes, courts et longs) avant de
dessiner quoi que ce soit : nombre de mèches, épaisseur des coques, découpe UV, façon de peindre
l'ombre (2 à 3 tons, contour sombre, bande de reflet), palette.

## Objectif

Remplacer les coiffures bouclées procédurales par une **nouvelle collection de coiffures
bouclées originales**, **repensées**, **remodélisées comme les modèles du jeu** (low poly, coques
de mèches, skinnées) et **retexturées en basse résolution** dans la **DA kawaii** de PangYa.
Il en faut pour **femme** et pour **homme**.

Ce sont des créations originales dans le style du jeu, pas des copies de coiffures existantes du jeu.

## Direction artistique (kawaii, PangYa)

- Volumes ronds et gonflés, silhouette lisible de loin, tête légèrement « chibi ».
- Boucles **regroupées en grosses grappes** (5 à 15 boucles visibles par zone), jamais une
  multitude de petits anneaux. Une boucle = une forme en spirale ou en « S » simplifiée.
- Texture peinte à la main : 2-3 tons d'ombre, contour intérieur plus sombre entre les grappes,
  **anneau de reflet** (« angel ring ») courbé qui suit les boucles, quelques traits de mèche.
  Pas de bruit photo, pas de dégradé lisse façon PBR.
- Frange et mèches de devant qui encadrent le visage (sauf coupes courtes homme).
- Option mignonne sur 1 ou 2 modèles : ahoge (mèche rebelle sur le dessus), barrettes ou
  élastiques peints dans la texture ou en petit mesh séparé.

## Liste à produire (ajuste si un modèle ne fonctionne pas, et dis pourquoi)

Femme (8) :
1. Carré bouclé gonflé avec frange.
2. Boucles mi-longues aux épaules, raie sur le côté.
3. Longues anglaises (ringlets) en 3-4 grosses spirales par côté.
4. Couettes bouclées hautes (élastiques).
5. Queue de cheval bouclée haute avec un nœud.
6. Macarons bouclés (deux puffs) avec mèches devant.
7. Afro rond volumineux.
8. Demi-queue bouclée (half-up) avec boucles qui tombent dans le dos.

Homme (6) :
1. Boucles courtes serrées sur le dessus, côtés plus courts.
2. Boucles mi-courtes en bataille avec mèche sur le front.
3. Afro court arrondi.
4. Boucles mi-longues jusqu'à la nuque (style « surfeur »).
5. Petit chignon bouclé (man bun) avec mèches devant.
6. Coupe « taper » : boucles sur le dessus, côtés dégradés peints dans la texture.

Chaque coiffure est utilisable sur **tous les personnages** (homme ou femme), comme aujourd'hui.
Le genre sert seulement à ranger la liste.

## Contraintes techniques

### Modèles

- Fabrique les modèles **dans un nouveau script Python** `tools/curly_hair.py` (numpy, sans
  Blender), lancé comme `python -I tools\curly_hair.py viewer\manifest.json`. Il écrit
  `data/hair/curly/<id>.glb`, `data/hair/curly/<id>_hair.png` et `data/hair/curly/index.json`
  (id, nom français, genre, triangles, os utilisés).
  Les formes sont décrites par des paramètres (comme `HAIR` aujourd'hui), mais le mesh produit
  est une **coque low poly** : calotte + grappes de boucles en coques + spirales pendantes en
  rubans ou tubes à 4-6 côtés.
- Budget : **600 à 1 800 triangles par coiffure** (afro et anglaises longues : 2 200 maximum).
- La calotte **refait l'arrière du crâne** (le visage du jeu est un masque avant), comme le code
  actuel. Elle épouse le crâne mesuré dans `heads.json`, sans laisser voir le front ni passer dans
  le visage, les yeux ou les oreilles.
- Skinning : calotte sur `Bip01 Head`. Parties pendantes (anglaises, couettes, queue, boucles
  dans le dos) skinnées progressivement sur les os de mèche **du personnage porteur** quand il en
  a, sinon sur la tête avec un léger balancement dans le viewer. Pas de mèche qui traverse les
  épaules ou le dos pendant les animations (teste un swing, une danse de lobby et une pose de
  victoire).
- Normales lissées par grappe, faces arrière invisibles évitées (ferme les coques ou double-face
  seulement là où le jeu le fait).

### Textures

- **Une texture par coiffure, 128×128 ou 256×256** (128 pour les coupes courtes homme), PNG ou JPG.
  Peinte **en code** (Pillow/numpy) en suivant la façon de peindre du jeu, en gris clair/neutre
  pour que la teinte cheveux du viewer marche sur toutes les couleurs. Pas d'interpolation lisse
  à l'agrandissement : filtrage `NearestFilter` ou `LinearFilter` comme les textures du jeu
  (regarde ce que fait le viewer).
- Le nom du fichier contient `hair` pour que `main.js` applique la teinte « cheveux » et la
  couleur choisie dans Tête > « Couleur des cheveux ».
- Les 8 couleurs actuelles (`HAIR_COLORS`, dont « Couleur actuelle ») restent disponibles.
- Fais une planche de contrôle `data/hair/curly/_sheet.png` : toutes les textures côte à côte,
  plus 3 textures du jeu à la même échelle pour comparer.

### Viewer

- Dans `viewer/extras.js`, remplace la construction procédurale (`buildHair`, `ringlet`, `ring`…)
  par le chargement des `.glb` de `data/hair/curly/`, ajustés à la tête comme les coiffures d'un
  autre personnage (crown on crown, crown-to-eyes, largeur, profondeur ; voir README).
- Dans la liste Coiffure, range-les en deux groupes : « Bouclées — femme » et « Bouclées — homme ».
- Compatibilité : les looks sauvegardés avec les anciens ids (`short`, `afro`, `bob`, `mid`,
  `long`, `pigtails`, `ponytail`, `puffs`) se chargent sur le nouveau modèle le plus proche
  (table de correspondance explicite).
- Garde le comportement sous un chapeau qui cache les cheveux (seules les parties pendantes
  restent), les oreilles d'animal posées sur les cheveux (lancer de rayons sur les triangles),
  les lunettes et les boucles d'oreilles.
- Incrémente les cache-busters `?v=` (`index.html`, import `extras.js?v=` dans `main.js`), puis
  lance `python tools\build_site.py`. La version publique `site/` n'a pas `data/hair/curly/` :
  soit tu ajoutes la génération dans `site/import-worker.js` (port JS), soit tu laisses
  l'ancienne version procédurale dans `site/` et tu le dis clairement dans le README.

## Vérification (obligatoire, avant de dire que c'est fini)

1. Lance le viewer (`python tools\serve.py`, puis `http://localhost:8765/viewer/`).
2. Pour chaque coiffure, capture d'écran de face, de profil et de dos sur **au moins une
   femme (Hana ou Lucia) et un homme (Kaz ou Max)**, plus Azer (crâne large) et Nell (petite).
3. Vérifie : pas de trou à l'arrière du crâne, pas de cheveux dans le visage ou les yeux, teinte
   correcte sur noir, blond et rose, animation sans traversée, chapeau, oreilles d'animal.
4. Compte les triangles et la taille des textures de chaque coiffure et mets-les dans le récap.
5. Compare côte à côte avec 2 coiffures du jeu : si le rendu paraît plus détaillé, plus lisse ou
   plus « 3D moderne » que le jeu, simplifie.

## Livrables

- `tools/curly_hair.py`, `data/hair/curly/` (glb, textures, index, planche).
- `viewer/extras.js` (et `main.js` si besoin) mis à jour, `site/viewer/` resynchronisé.
- README : remplace le paragraphe « Curly hairstyles » par la nouvelle description et la
  commande de génération dans « Rebuild the data ».
- Un récap court : liste des coiffures (nom, genre, triangles, texture), captures, limites connues.
