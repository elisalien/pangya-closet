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
| `hero.png` | le perso à côté du titre, fond transparent | 720 × 900 |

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
