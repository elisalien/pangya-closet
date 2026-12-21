# Pangya Character Creator

Personal reference tool: view the PangYa characters, dress them with the game's parts and color
variants, play their animations, and take screenshots, without playing the game.

Source assets: official PangYa JP client 987 (`PangYa_Client_JP_987.zip` from the Pangya Inventory
archive). The Pangya Reborn client cannot be used: its `RPK1` archives are encrypted.

## Open the viewer

```powershell
python tools\serve.py
```

Then open `http://localhost:8765/viewer/` (or run `launch.ps1`, which does both and opens the
viewer in its own window, with no tabs or address bar; `launch.ps1 -Browser` opens a normal tab).

Desktop and Start menu shortcuts with the app icon (the Pangya Reborn penguin, `viewer\app.ico`):

```powershell
powershell -ExecutionPolicy Bypass -File tools\install_shortcut.ps1
```
`python -m http.server 8765 --bind 127.0.0.1 --directory .` still works, without the Spout output.

- Character: 14 characters (Nuri, Hana, Azer, Cecilia, Max, Kooh, Arin, Kaz, Lucia, Nell, Spika, and the R versions).
- Panel: the rail on the left lists the body parts, then Ambiance and Looks. "Ensemble" shows what
  is worn (click a line to go to it), the skin tone, the outfit harmony and every colour piece by
  piece. Each body part (Tête, Visage, Haut, Mains, Bas, Accessoires) gathers its slots and all
  their settings: the piece worn (remove, lock), its colour variants ("Coloris"), its colour, the
  zone's own colour (hair, eyes, nail polish), the position of the glasses and ears, the body
  pieces of the zone, then the items. Numbered badges on the items are their colour variants.
  The search box looks in every slot; results are grouped by body part.
- Silhouette (Ensemble > Silhouette, `viewer/body.js`): Taille, Corpulence and Poitrine sliders, from -100 to +100.
  Height and build deform the bind pose bone by bone (length along the bone, girth around it), folded
  into the inverse bind matrices of every piece, so the skin, the clothes, the tights and the helper
  bones (twist, skirt) move together and the joints blend smoothly; longer legs lift the character so
  the feet stay on the ground, the head keeps its size.
  Calibrated per character: the girth of each bone is measured on the character's own body and
  compared with the typical girth of the 14 characters, so +100 adds the same amount on everyone
  (a slim character gains more of its own girth, Azer less) and -100 takes more off a thick bone.
  The bust (Poitrine) works in cylindrical coordinates around the middle line of the torso, in bind
  space. The outside of what is visible on the torso (the body top, or the top worn instead, with
  its layers) is rasterised as a radius per angle and height; the flat chest is, for each angle, the
  stomach line carried upward and the slope of the upper chest carried downward, joined by a smooth
  convex curve. At -100 every vertex of that outside lies on the flat chest (no hollow under the
  collar, no fold under the bust, sides fading out under the arms); what hangs over the chest without
  belonging to the torso (hair) rides with it, layers under it are squeezed without crossing, arms and sleeves stay. Bigger
  sizes push the outside out with a smooth field centred on each breast (found on the character's
  own body top), from at least a quarter of the chest height, so flat characters (Nell) grow too.
  Both moves are linear in the slider and computed once per outfit (and again when a piece is put
  on, taken off or hidden), with the normals of both ends: dragging only blends.
  Nuri, Nuri R, Kaz and Azer have no Poitrine slider. Saved with the look and in undo; kept when
  changing character (a `pecs` value in an older look is ignored).
  Limit: the game textures have the bust shading painted in, which still shows on a flat chest.
- 3D export (`viewer/export.js`, download button in the top bar): the character as dressed, as a
  GLB (with or without the animation playing, sampled at 30 fps) or a VRM (1.0, or 0.x for
  VSeeFace). Visible pieces only, skinned on the CPU in the bind pose with the body sliders, in
  metres, facing +Z (VRM 0.x: -Z), feet at y = 0, one skeleton for every piece. Every material is
  drawn in UV space with its own shader under a white ambient light, so tints, skin tone, eye
  colour, polish, marks and makeup end up in the textures; GLB materials are lit (roughness 1),
  VRM materials unlit. VRM: Biped bones mapped to the humanoid bones, thighs moved under the
  pelvis and clavicles under the upper chest, no rotation on the bones, arms straightened into a
  T-pose. Expressions: the face texture (with the blink and mouth frames of `viewer/faces.js`) is
  drawn into a 2 x 2 atlas (eyes open / closed, mouth shut / open); `blink` and `aa` (VRM 0.x:
  `Blink`, `A`) move the texture one cell over, binary. Spring bones: the hair strands under the
  head (weighted bones, ending on their tip, the game's unweighted helper bones skipped), with
  sphere colliders on the head, upper chest and neck.
- Undo / redo (`Ctrl+Z`, `Ctrl+Y`, top bar) for every outfit, colour and look change (50 steps).
  The lock on a worn piece keeps it through "Tenue aléatoire" and "Tenue de base".
- The panel folds into its rail (`H` or the arrow at the bottom) and its width can be dragged
  (380 to 640 px, double click = 500). Under 900 px wide it becomes a sheet at the bottom.
  Picking a body part frames the camera on it (Ambiance > Caméra to turn it off). Panel settings
  are kept in the browser. `?` lists the keyboard shortcuts.
- Lunettes and Oreilles d'animal: accessories built in code (`viewer/extras.js`), not taken from
  the game. 17 glasses shapes (round, oval, cat-eye, aviator, half-moon, clubmaster, heart, star,
  flower, visor, monocle...) and 8 ear types (cat, lynx, rabbit, lop rabbit, floppy and pointed dog,
  wolf, fox), each with colourways, one of them "Couleur des cheveux" for the ears. The glasses
  are low poly like the game's own (86 to 280 triangles: lenses of 6 to 20 corners, rims of a
  front face and a wall, temples and bridge of 3 or 4 sides, flat shading) and carry small
  painted 32 px textures (edging and glints on the frame, tortoiseshell, shaded lenses, a
  painted reflection on its own layer, "Reflets des verres" in Couleurs). They are fitted
  on every character: the glasses on the irises (found with the iris masks, else the eye height
  of `data/hair/heads.json`), moved forward until rims and lenses clear the face (ray cast on
  the face; the rims may rest on the nose), temples to the top of the ears; `GLASSES_FIT` in
  `viewer/main.js` holds the few per-character corrections. The ears sit on the
  hair (ray cast on the hair triangles). "Ajustement" sliders move or resize them on top of
  that default; the setting is saved with the look.
- Skin marks and stickers (`viewer/marks.js`): Visage > "Marques et stickers" (light or dense
  freckles, soft or manga blush, cat whiskers, beauty mark, cheek and nose bandages, heart,
  star and sparkle stickers) and "Pansements" in Haut / Mains / Bas (knees, forearms, hands).
  Bandages come in 6 colourways. The stamps are painted in code in the game's style and projected
  in the bind-pose space inside the skin shader: they follow the animation, take the shading
  and the chosen skin tone (freckles and blush darken the skin), and stay behind hair and
  clothes. Saved with the look and in undo.
- Makeup (`viewer/marks.js`): Visage > "Maquillage". Eyeshadow (soft, smoky, winged liner,
  glitter), lipstick (matte, gloss, gradient, thin) and blush (cheeks, lifted, sunkissed), each with
  colour presets, a free colour and an opacity slider. The stamps are painted at a low resolution
  and tinted in the skin shader (they keep the texture's shading, stay off the irises, and lipstick
  only reaches skin textures). They are placed on every character from its own face: the irises,
  and the mouth found on the face texture (the row darker than the rows around it, weighted by its
  width); faces without iris masks (Azer, Max) get their eye line from the texture too.
  "Ajustement" nudges height, size and spacing. Saved with the look and in undo.
- Custom print T-shirt (`viewer/tee.js`): Haut > "T-shirt personnalisé", first item of every
  character. It is a top of the character (its base top, or any of its own tops: "Coupe") in a
  plain fabric colour ("Tissu", free colour or presets) that keeps the folds painted in the game
  texture ("Plis du tissu", 0 = flat) and, optionally, the skin painted in it (necklines, bare arms).
  Images (PNG with transparency, also WebP, GIF, JPEG, SVG; button or drop on the editor) go on two
  sheets, "Devant" and "Dos", laid on the shirt's box in bind-pose space; the editor shows the
  shirt from that side: drag to move, corner handle or wheel for the size, top handle or
  `Maj` + wheel for the rotation, arrows to nudge, `Suppr` to remove; sliders for size, rotation and
  opacity, mirror, duplicate, move to the other side, layer order. Up to 24 images. The texture is
  baked on the GPU in the shirt's UV layout (each texel finds its place on the sheet facing the
  same way, fading on the sides), so it follows the animation, the lighting styles, the export
  and the World tab. The look and undo keep the settings and the image ids; the images themselves
  are kept in the browser's IndexedDB (a look opened in another browser loses them). The shirt
  follows when the character changes; the placement is relative to the shirt's box, so a print
  keeps about the same place on every character.
- Jewellery, also built in `viewer/extras.js`, fitted on every character:
  - Boucles d'oreilles (Visage): studs, pearls, star studs, small hoops, big hoops, drops, hearts,
    crescent moons and long chains, each in several metal and stone colourways. They hang from the
    ear lobe, found as the lowest point of the ears of the face model.
  - Bracelets (Mains): thin bangle, stacked bangles, cuff, curb chain, beads, braided cord and charms.
    They sit on the forearm bone at the wrist; the wrist's size is measured on the visible pieces
    skinned to the forearm. "Ajustement" picks the left wrist, the right wrist or both.
  - Piercings (Visage): one item per metal; "Ajustement" lists 18 spots. Ear: second lobe hole,
    helix, forward helix, industrial, rook, daith, snug, conch, tragus. Face: eyebrow, bridge,
    nostril, septum, medusa, Monroe, lip (snake bites when on both sides), labret, dimples. Each spot
    has its side (left, right, both, or on/off in the middle of the face) and its jewel (stud, ring,
    bar). "Symétrique" puts every one-sided piercing on both sides, "Miroir" swaps left and right.
- Kaz's own hoops are two small separate pieces of his default hair model; the game has no option
  for them. The viewer finds them (small compact loose parts next to the ear lobes, in the
  character's own pieces only), draws them as one mesh per ear, and Visage > Boucles d'oreilles >
  "Boucles d'oreilles d'origine" shows both, one ear or none ("Auto" removes them while other
  earrings are worn) and recolours them.
- Body pieces: the default pieces are hidden automatically when an item replaces or covers them
  (flags such as `!pv!la` in the model name). The "Pièces du corps" block of each body part says
  what hides each piece and can force it; "Auto" goes back to the automatic choice.
- Animation: all motions from the character's `.apet` (lobby dances, victory poses, entrances, swings),
  with pause, loop, speed and a timeline slider to freeze a frame.
- Rendering: "Jeu" (Lambert, close to the game), "Toon" or "Plat"; sky and green, studio, white,
  green screen or transparent background; ground shadow.
- Photo mode (`P` or the button, `Échap` to leave) hides the panel. PNG capture at x1, x2 or x4.
- World tab ("Monde", `viewer/world.js`): several characters in one scene.
  - "Ajouter le perso de l'éditeur" (`N`) copies the dressed character into the scene with its
    animation of the moment. The copy has its own skeleton, animation and silhouette, and its colours
    (tints, skin, eyes, polish, skin marks) are frozen, so the editor can dress the next one.
  - Click a character in the view to select it, drag it to move it, `Maj` + drag to turn it. The
    panel sets its place, rotation, scale, animation, speed and frozen moment. "Ouvrir dans
    l'éditeur" loads its look back; "Remplacer par l'éditeur" puts the edited version at its place.
  - Layouts (line, two rows, arc), "Cadrer la scène", play / pause all, sync. "Montrer le perso de
    l'éditeur" hides the editor's character (it stays at the centre).
  - The scene (looks, places, animations) is saved in the browser; "Recharger la scène enregistrée"
    rebuilds it after a reload (each look goes through the editor once).
  - "Éclairage": the Ambiance presets become editable: power, ambient sky / ground colours, key light
    (with the shadow), fill and rim (colour, intensity, direction, height), and up to 6 coloured point
    lights ("Projecteurs", shown as small balls only on screen). The edited lighting is kept in the
    browser; clicking a preset goes back to it.
- VTuber mode (top of Ambiance): the mouth follows the microphone or an audio file, and with
  "Suivre le corps" the bust, neck and arms follow the webcam (MediaPipe Pose, bundled, offline).
  "Caméra" picks the webcam (kept on this computer); pick another one when the default one is
  busy or virtual (OBS, NDI). Nothing is recorded or sent. In the desktop app the camera and the
  microphone are only allowed for its own pages; macOS asks once.
- Spout output (with `tools/serve.py`, or built into the Windows desktop app): the cast button in the top bar, or Ambiance >
  "Sortie Spout", sends the view in realtime as the Spout sender "Pangya Closet" (Resolume,
  TouchDesigner, OBS with the Spout plugin…). It is rendered apart from the screen: fixed size
  (720p, 1080p, vertical 1080×1920, square), 30 or 60 fps, no panel offset, same camera, lighting
  and photo effects. The "Transparent" background gives an alpha channel. Needs
  `pip install SpoutGL websockets`; options: `--port`, `--spout-port` (8767), `--name`.
  For live use, start it with `launch.ps1 -Spout`: the viewer opens in its own Chrome window
  (profile `data\chrome-profile`, so its saved looks are separate from your usual Chrome) with the
  switches that stop Chrome from slowing down a minimized or covered window, and the output starts
  by itself. In a normal Chrome tab the output keeps going when the tab is hidden, but slower.
  In the desktop app (Windows x64) there is nothing to install: `app/main.js` takes the same
  frames on its own server and `app/native/spout` (a small N-API module built on SpoutDX, binary
  kept in git as `bin/spout-win32-x64.node`) publishes them. The sender is created on the first
  output and gets "Pangya Closet_1" when the name is taken (for example by `tools/serve.py`).
  "Redémarrer le sender Spout" recreates it. Rebuild the module with `npm run build:spout` in
  `app/` (Visual Studio Build Tools, C++ workload). Not on Windows on ARM, macOS or Linux.
  URL options: `?spout=1&size=1280x720&fps=60`. The frames are read back from the GPU
  asynchronously (pixel buffers and fences, one frame of latency; `&readback=sync` for the old
  blocking read) and sent on two WebSockets at once (one carries about 30 frames of 1080p a
  second). Measured here at 60 i/s asked: 1080p about 36 fps ("Équilibré") to 49 fps ("Léger"),
  720p about 54 fps; 30 i/s holds at 1080p. One viewer sends at a time: a newer one replaces the
  older. "Écran complet / Écran 30 i/s / Aperçu Spout" picks what the screen does during the
  output; "Aperçu Spout" shows the sent picture, so the scene is rendered once.
- Performances (Ambiance tab, saved in the browser; `?perf=quality|balanced|light`, or
  `launch.ps1 -Perf light`): "Qualité" (display rate, full resolution, soft 2048 shadows),
  "Équilibré" (default: screen capped at 60 i/s and 30 during Spout, pixel ratio 1.5 at most,
  1024 shadows) and "Léger" (screen 30 i/s, pixel ratio 1, no antialiasing or panel blur, 512
  shadows, Spout without antialiasing, "Aperçu Spout"). In every preset the screen is not redrawn
  when nothing moves (animation paused, camera still), and the shadow map is drawn once per frame
  for both the screen and Spout. Screen antialiasing changes on the next launch. The line under
  the presets shows the measured screen and Spout rates.
  "Redémarrer le serveur" (same section) relaunches `tools/serve.py` and its Spout sender, keeping
  the sender name, then resumes the output if it was on.

## Rebuild the data

1. Copy the client paks (only `ProjectG8*.pak` and `ProjectG9*.pak`) into `data\client` with 7-Zip
   (the zip uses Deflate64, which Python cannot read).
2. Extract the avatar folder and the item database:

   ```powershell
   python tools\pak_extract.py data\client data\extracted --match "^data/avatar/|^data/pangya_jp\.iff$"
   ```

3. Convert the models and the animations:

   ```powershell
   python tools\pet2glb.py data\extracted\data\avatar data\glb
   ```

   ```powershell
   python tools\apet2glb.py --all data\extracted\data\avatar data\anim
   ```

4. Optional: iris masks for the eye colors (circles per character are in `EYES` in the script)
   and fingernail masks for the nail colors and polish (found from the fingertip bones):

   ```powershell
   python tools\eye_masks.py data\extracted\data data\glb viewer
   python tools\nail_masks.py data\extracted\data data\glb viewer
   ```

   Head sizes (used to fit one character's hairstyle on another character) and the shorter
   cuts of every long hairstyle (folded up to mid-ear or to the shoulders, the folded ends
   re-skinned to the head bone):

   ```powershell
   python -I tools\hair_variants.py viewer\manifest.json
   ```

   This writes `data/hair/`. In the viewer, the Coiffure slot has a "Coiffures de" menu to list
   the hairstyles of any character, and the cut versions are marked with ✂.

   Curly hairstyles assembled from pieces of the game's own hairstyles ("combos": the drills
   of Kooh's "Coiffure roulée" or the curly loops of her "Couettes bouclées", worn over the
   character's own hair, and the afro of the hat slot worn as a hairstyle). The pieces take
   the colour of the character's own hair, or the hair tint when one is set:

   ```powershell
   python -I tools\hair_combos.py viewer\manifest.json
   ```

   This writes `data/hair/combo/` and `data/hair/combos.json` (copied to the desktop app with the
   rest of `data/hair/` and `data/clothes/`, see "Desktop app").

   Hats and hair accessories without the copy of the default hair most of them carry (the
   game models a cap, a crown or a fox mask with the character's default hair inside, often
   pressed under the brim). The triangles painted with the hair texture that lie on the
   default hair are removed, so the accessory is worn over any hairstyle; items sold as
   hairstyles that are left with no hair of their own (crowns, masks, the SSAF cap...) are
   listed with the hats. Wigs and full masks are left as they are. Run after `hair_variants.py`
   (it reads `data/hair/heads.json`):

   ```powershell
   python -I tools\hat_split.py viewer\manifest.json
   ```

   This writes `data/hair/acc/` and `data/hair/hat_split.json`. In the viewer, the hair under
   a hat is pressed under the hat's shell (ray cast from the middle of the skull), and the
   hairstyles and hats are shown worn on the owner's head in the item lists.

   Casual and streetwear clothes made from the game's own garments (T-shirts, sweaters,
   hoodies, jeans, trousers, sneakers of every character): derived textures (plain colours,
   heather grey, wool knit with the rib pattern of the game's knit sweater, Breton stripes,
   tie-dye, pixel "cybersigil" chest prints, all-over Y2K pixel sprites, denim washes) and
   reshaped models (low-poly rolled turtleneck that follows the neck section, oversize tops,
   wide-leg trousers, long tops shortened to the hips, Hana's cat parka as a plain hoodie
   without ears or muzzle, Karen's track top without its bows). A "Collants" slot (zone Bas)
   holds tights made from the character's own legs (opaque, sheer, fishnet, ribbed, dots,
   stripes, argyle, Y2K stars); while worn, the bare leg painted on shoes and bottoms takes
   the tights texture too. Listed after the game's items:

   ```powershell
   python -I tools\clothes_variants.py viewer\manifest.json
   ```

   This writes `data/clothes/` (not in the desktop app `app/`, which has no port of it).
   `heads.json` also holds each character's skull (crown, width, back, measured on the tightest
   quarter of its hairstyles) and eye height (from the iris masks): a hairstyle of another
   character is fitted crown on crown, crown-to-eyes, width and depth (`--heads-only` rewrites
   only this file). Its strand bones (sideburns, ponytails, headbands...) are taken from its
   owner's skeleton, never from this character's bones of the same name.

Saved looks (the "Looks" tab) are kept in the browser's localStorage: character, outfit and colors.

5. Optional: item thumbnails from the shop icons (extract `^data/ui/shop_myroom/fashions/` with
   `pak_extract.py` first):

   ```powershell
   python tools\build_icons.py data\extracted\data data\icons
   ```

6. Build the manifest. It also merges the French names from `data\i18n\items_*.fr.json`,
   the motion labels from `data\i18n\motions.fr.json` and the iris masks from `data\eyes`:

   ```powershell
   python tools\build_manifest.py data\extracted\data data\glb viewer
   ```

7. Optional: items of the other regional clients (US, TH, EU, KR, TW, SG, BR, ID) that JP 987
   does not have. `region_diff.py` takes a client zip from the Pangya Inventory share (or a
   folder of its paks), keeps in `data\regions\<client>\files` the files no earlier client had
   (same path and size), and lists them in `diff.tsv`; `data\regions\seen.tsv` accumulates what
   has been seen, so run the clients newest first. Zips in Deflate64 go through 7-Zip.

   ```powershell
   python tools\region_diff.py PangYa_Client_US_851.zip
   ```

   Then `build_region_items.py` converts the new avatar models to `.glb`, copies their textures
   and shop icons, and finds their item records (name, icon, colour variants) in the regional
   Part.iff files (544, 528, 512 or 500-byte records; the newest TH, SG 320 and BR 300 databases
   are encrypted). French names come from `data\i18n\items_regions.fr.json`; models without a
   record are named by series in `data\i18n\region_series.fr.json` (named from their previews).
   It writes `data\region_items\variants.json`, which the viewer lists after the game's items
   (items without a shop icon get a rendered thumbnail), and the desktop app ships with
   `data/hair` and `data/clothes`:

   ```powershell
   python -I tools\build_region_items.py
   ```

## Tools

- `pak_extract.py`: classic PangYa pak reader (XTEA file table, custom LZ77). Python port of
  pangbox/pangfiles. Later paks override earlier ones, like the client.
- `pet2glb.py`: `.pet` / `.mpet` / `.bpet` to `.glb`. Vertices are stored relative to their first
  bone; PangYa space is mirrored on X. Textures stay external (material `extras.texture`) so the
  viewer can apply color variants.
- `apet2glb.py`: `.apet` to `.glb`, one glTF animation per motion from the MOTI block (30 fps).
- `build_manifest.py`: reads `Character.iff` and `Part.iff` (JP 568-byte records) and writes
  `viewer\manifest.json`. In Part.iff, Texture1-3 replace the model textures named in Texture4-6.
- `eye_masks.py`: iris masks (non-skin pixels inside a per-character iris circle) used to recolor
  each eye. The side of the eye comes from the vertex position, so mirrored face textures work too.
- `blender_pet2glb.py`: unused alternative through the Acrisio-Filho Blender importer.

## References (`refs\`)

- `pangfiles` (pangbox): pak format, XTEA keys, LZ decompression.
- `acrisio_mpet` (Acrisio Filho): format reference for `.pet/.apet/.bpet/.mpet`.
- `PangLib` (retreev): IFF record layouts (US Season 8).

## Desktop app (`app/`)

Installable Windows, macOS and Linux app (Electron). At first launch it offers to download
the client, `PangYa_Client_JP_987.zip` (3.63 GB), from the Pangya Inventory share
(https://inventory.pangya.golf/s/WpHkxgfCmEKR7pX?dir=/Clients/JP), then imports it.

- `main.js`: serves `web/` on the fixed origin `http://127.0.0.1:47651` (the imported data lives in
  the browser storage of that origin, so the port must not change), downloads the zip through the
  share's public WebDAV address into `%APPDATA%\Pangya Closet\client\` (macOS:
  `~/Library/Application Support/Pangya Closet/client/`) (`.part` file, resumed with
  HTTP Range after a pause, a lost connection or a restart; disk space checked first; progress on
  the taskbar icon), and serves the downloaded zip to the import worker at `/__client/zip`.
- `web/index.html`: launcher. Steps Télécharger / Importer / Habiller; download progress, size,
  speed and remaining time, pause / resume / cancel; the import starts by itself when the download
  ends, and the zip is deleted afterwards (checkbox). "J'ai déjà le client" takes a zip, the game
  folder or the `.pak` files instead. Once imported, the app opens straight on the Closet; menu
  Closet > "Gérer le client du jeu…" (`Ctrl+M`) comes back to the launcher.
- No Windows title bar: `web/chrome.js` (added to every page by `preload.js`) draws a pill at the
  top right with a drag grip (double click = maximize), settings, minimize, maximize and close;
  `Alt+F4`, `F11` (full screen), `Ctrl+O` (Closet) and `Ctrl+M` (client) work too. Settings:
  "Curseurs kawaii" (pastel pixel-art cursors in the style of 2000s homepages, drawn by
  `tools/build_cursors.py` into `web/cursors/`) and "Paillettes du curseur" (pixel stars and glitter
  that fall from the cursor, off by default when Windows asks for reduced motion), kept in
  localStorage.
- `web/import-worker.js`, `web/sw.js`, `web/lib/`: the in-browser import (JS ports of the Python
  tools) and the service worker that serves the data and converts models on request.
  The data stays in the app's storage (OPFS, about 1.6 GB).
- `web/viewer/`: copy of `viewer/` made by `tools/build_app.py` (three.js from `viewer/lib`, so the
  Closet works offline; `boot.js` starts the service worker first). Run it after any change to the
  viewer (`npm start` and `npm run dist` run it too).
- `web/data/hair/`, `web/data/clothes/`, `web/data/region_items/`: the hairstyles and clothes made by the tools (cuts,
  combos, hats without hair, generated hairstyles, new garments; about 240 MB), copied by
  `tools/build_app.py` and served by the app's server (`sw.js` lets them through). They are not in
  git: the release build (`.github/workflows/release.yml`) downloads them from the GitHub release
  `app-data`. After regenerating them, update that release:

  ```powershell
  python tools\build_app.py --pack
  gh release upload app-data app\app-data.zip --clobber
  ```

```powershell
cd app; npm install
```

```powershell
npm start
```

Installer (NSIS, per-user, desktop and Start menu shortcuts) in `app\dist\`:

```powershell
npm run dist
```

### macOS version

Same app, built on a Mac (electron-builder cannot build for macOS from Windows). Needs Node.js
and Python 3 (`xcode-select --install` provides `python3`). `npm start` and the npm scripts run
`build-web.js`, which calls `python3` on macOS and `python` on Windows.

```sh
cd app && npm install && npm run dist:mac
```

Writes two installers to `app/dist/`, `Pangya-Closet-1.0.0-mac-arm64.dmg` (Apple Silicon) and
`Pangya-Closet-1.0.0-mac-x64.dmg` (Intel): open it and drag the app onto Applications. macOS 12 or
later (Electron 45). Icon: `viewer/app.icns`, made by `tools/build_app_icon.py`.

### Releases (Windows, macOS, Linux)

`.github/workflows/release.yml` builds the three versions on GitHub runners and publishes them in
one GitHub release: `Pangya-Closet-Setup-<version>.exe` (Windows, NSIS),
`Pangya-Closet-<version>-mac-arm64.dmg` and `-mac-x64.dmg` (macOS), and
`Pangya-Closet-<version>-linux-x86_64.AppImage` (Linux, `npm run dist:linux`). The release
description has a table with one download link per system and the first-launch notes (SmartScreen,
Gatekeeper, `chmod +x` and FUSE 2 for the AppImage).

1. Set `"version"` in `app/package.json` and commit.
2. Push the tag with the same version (the build stops if they differ):

```powershell
git tag v1.0.0; git push github v1.0.0
```

Actions > "Release" > Run workflow builds the three without a release (installers in the run's
artifacts). macOS runners are free for public repositories and count 10x the minutes for private
ones. The build reads only committed files: `viewer/` (with `viewer/app.icns`), `app/` and the
French names `data/i18n/*.fr.json` (the only part of `data/` that `.gitignore` keeps).

- Signed ad hoc (`mac.identity: "-"`), not with an Apple Developer ID, and not notarized. Gatekeeper
  blocks the first launch: System Settings > Privacy & Security > "Open Anyway" (on macOS 14 and
  earlier, right click > Open also works). Or, once, in Terminal:
  `xattr -dr com.apple.quarantine "/Applications/Pangya Closet.app"`.
- No title bar on macOS either: the same pill draws the window controls. Menus: the app menu
  (About, Hide, `Cmd+Q`), Closet (`Cmd+O`, `Cmd+M`, `Cmd+W` closes), Édition (cut, copy, paste,
  select all, so they work in the search fields; no Undo item, so `Cmd+Z` / `Cmd+Shift+Z` reach the
  Closet's own undo) and Affichage (full screen `Ctrl+Cmd+F`). `web/chrome.js` shows `⌘` instead
  of `Ctrl` in the shortcut hints.

### In-app updates

The app checks the latest GitHub release of `elisalien/pangya-closet` (`UPDATE` in `app/main.js`)
a few seconds after launch, once per session; settings menu > Mises à jour turns it off, and
"Rechercher maintenant" (also Closet > Rechercher les mises à jour…) checks on demand. When the
release is newer than `app/package.json`'s version, a card offers to install it: the app downloads
the installer of its system (size and the release asset's sha256 checked) and then:

- Windows: runs `Pangya-Closet-Setup-<version>.exe /S --updated --force-run` and quits; the
  installer keeps the install folder and starts the new version.
- Linux (AppImage only): replaces the AppImage file and relaunches it.
- macOS: the app has no Developer ID signature, so it cannot replace itself. It opens the DMG and
  quits; the user drags the app onto Applications.

"Ignorer cette version" stays quiet until a newer release. The update relies on the asset names of
the release workflow: keep them if you change `artifactName`.

`tools/app_lib_test.js` checks the JS ports in `app/web/lib` against the Python outputs with Node
(`zip`, `pak`, `pet`, `apet` tests).
