# Site vitrine Pangya Creator

Une seule page statique : `index.html`, `style.css`, `main.js`. Pas de build, pas de framework.
Mettre le dossier tel quel sur n'importe quel hébergeur statique (GitHub Pages, Netlify…).

## Changer les looks de la galerie

La galerie montre 3 looks animés qui tournent en boucle. Chaque look a deux fichiers dans `outfits/`,
à remplacer en gardant les mêmes noms :

| Fichier | Rôle | Format conseillé |
|---|---|---|
| `look-01.mp4` … `look-03.mp4` | la vidéo en boucle | MP4 (H.264), portrait 4:5, 600 × 750 à 1080 × 1350, sans son, 2 à 6 s |
| `look-01.jpg` … `look-03.jpg` | l'image d'attente, avant que la vidéo charge | première image de la vidéo, même taille |
| `hero.png` + `hero.webp` | le perso à côté du titre, image fixe à fond transparent (Safari, et quand le système demande moins d'animations) | 720 × 900 |
| `hero.webm` | le même perso qui bouge en boucle, fond transparent (VP9 + alpha), joué par-dessus l'image | 720 × 900 |

Pour refaire `hero.webm` : dans l'app, choisis le fond vert, coupe l'ombre au sol et exporte l'animation en vidéo **en laissant l'app au premier plan** (cachée, elle saute des images). Puis détoure le vert :

```
ffmpeg -i export.mp4 -vf "setpts=N/30/TB,crop=1200:1500:X:0,format=rgb24,chromakey=0x00ff00:0.18:0.06,despill=type=green:mix=0.6:expand=0.1,scale=720:900:flags=lanczos,format=yuva420p" -r 30 -an -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 0 -crf 32 -auto-alt-ref 0 outfits/hero.webm
```

Remplace `X` pour centrer le perso dans le cadre.

Faire la vidéo dans l'app : choisir une animation, puis le bouton d'export vidéo. L'app rend
l'animation de la première à la dernière image, donc la boucle est propre.

Recadrer en 4:5, alléger et sortir l'image d'attente avec ffmpeg :

```powershell
ffmpeg -i export.mp4 -vf "crop=ih*4/5:ih,scale=720:900" -an -c:v libx264 -crf 24 -preset slow -pix_fmt yuv420p -movflags +faststart outfits/look-01.mp4
ffmpeg -i outfits/look-01.mp4 -frames:v 1 -q:v 3 outfits/look-01.jpg
```

Les vidéos ne se chargent qu'à l'écran, et restent sur l'image d'attente si le système demande
moins d'animations.

Les cartes n'affichent ni nom de look ni nom de perso. Pour changer la description lue par les lecteurs d'écran : modifier la carte dans `index.html`
(`aria-label` de la vidéo).

## Langues (FR / EN)

Le français est écrit directement dans `index.html`. L'anglais est dans `i18n.js`.

- Chaque texte traduit porte `data-i18n="clé"` dans la page ; un attribut (alt, aria-label…) porte `data-i18n-attr="attribut:clé"`.
- Pour changer un texte anglais, modifie la clé dans `i18n.js`. Pour un nouveau texte, ajoute l'attribut dans la page et la clé dans `i18n.js`.
- Les textes du téléchargement (bouton, taille, configuration) sont dans `DL`, en français et en anglais.
- La langue choisie est gardée pour la prochaine visite. Au premier passage, le site suit la langue du navigateur. `?lang=en` ou `?lang=fr` dans l'adresse force une langue.

## Nouvelle version de l'app

Le site propose Windows, Mac et Linux. Il devine la machine du visiteur et la présélectionne ;
le visiteur peut changer avec les boutons « Ma machine ». Mac et Windows ont aussi un lien vers
l'autre processeur (Mac Intel, PC ARM).

À chaque version, changer le bloc `RELEASE` en haut de `main.js` (adresse, noms de fichiers, tailles).
Dans `index.html`, changer aussi les liens de secours (utilisés si JavaScript est coupé) :
le lien Windows des deux boutons et les liens du `<noscript>`.

## Spout

La carte « Sortie Spout » précise qu'elle demande la version code source : l'app de bureau cache
la sortie Spout (elle a besoin de `tools/serve.py`, et Spout n'existe que sous Windows). Retirer la note le jour où l'app l'aura.
