# Earth Visit

**[Ouvrir le site](https://matngl.github.io/earth-visit/)**

Visitez la Terre sans coupure : la planète tourne, on descend vers une ville, et on finit par la survoler comme un oiseau. Une seule scène, aucun rechargement.

![Grenoble vue depuis Earth Visit](docs/grenoble.jpg)

## Ce qu'on peut y faire

- **Voyager** : choisissez une ville, une rue ou un sommet. La Terre tourne et grossit vers la destination en 4 à 5 secondes, et son nom reste affiché pendant l'approche.
- **Se promener** : molette ou pincement pour zoomer, glisser pour déplacer, clic droit maintenu pour tourner et incliner, double-clic pour s'approcher.
- **Voler** : le bouton « Voler » donne les commandes à la souris, au doigt ou aux flèches. L'oiseau évite le relief et longe les façades.
- **Voir les limites des villes** : un trait léger sépare les communes quand on prend de la hauteur (réglage activable ou non). En France, la commune survolée est nommée.
- **Comparer les tailles réelles** : le bouton « Comparer » pose une montagne, un monument ou un pays là où vous êtes, sans changer son échelle. Un clic sur un élément l'affiche, un second le retire. Plusieurs éléments se rangent côte à côte, avec leurs règles graduées, et se déplacent à la souris.
- **Changer l'heure** : les fenêtres et les rues s'allument à la tombée de la nuit.
- **Partager une vue** : l'adresse de la page contient la position exacte.

La caméra ne passe jamais sous le sol, ni dans un immeuble.

## Lancer le projet

Node 20.19 ou plus récent.

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # version de production dans dist/
npm test
```

Aucune clé n'est nécessaire. Chaque envoi sur `main` met le site à jour (`.github/workflows/pages.yml`).

## Comment c'est fait

| Élément | Source | Traitement |
| --- | --- | --- |
| Globe, ciel, caméra | [CesiumJS](https://cesium.com/platform/cesiumjs/) | trajectoire de vol et contrôles maison (`rig.js`, `flight.js`) |
| Photos aériennes | Esri World Imagery, IGN BD ORTHO en France | drapées sur le relief et sur les toits |
| Relief | Mapterhorn | décodé dans des workers (`worker/heights.js`) |
| Bâtiments | IGN BD TOPO en France (hauteurs mesurées), OpenStreetMap via OpenFreeMap ailleurs | toits en pente, combles, façades variées (`worker/mesh.js`) |
| Arbres | détectés sur la photo, hors eau, routes et terrains de sport | cinq silhouettes selon le climat (`worker/trees.js`) |
| Monuments | 24 modèles écrits à la main, aux dimensions réelles | `worker/landmarks.js` |
| Tailles réelles | relief Mapterhorn, monuments ci-dessus, contours Natural Earth | découpés en solides rigides, jamais mis à l'échelle (`worker/pieces.js`, `compare.js`) |
| Limites des communes | OpenStreetMap, noms IGN en France | traits 3D posés sur le relief (`borders.js`) |
| Nuages, lumières nocturnes | Tom Patterson, NASA Black Marble | |
| Recherche | Photon, Open-Meteo en secours | |

Les contours de pays viennent de Natural Earth, qui dessine les territoires administrés de fait. Leur surface est mesurée sur ce contour, à 3 % près environ des chiffres publiés.

Hors de France, OpenStreetMap ne connaît pas toujours la hauteur des immeubles : elle est alors estimée d'après la densité du quartier. Les façades et les fenêtres sont inventées, elles ne reproduisent pas les vraies.

L'interface imite le Liquid Glass d'Apple avec une vraie réfraction (`glass.js`). Seuls les navigateurs Chromium savent l'afficher ; Safari et Firefox reçoivent un verre dépoli.

L'eau est dessinée par `sea.js` : rides calées au sol, reflet du ciel et du soleil, contours exacts d'OpenStreetMap. La fluidité tient à `gpu.js` : les programmes graphiques sont compilés en parallèle et à l'avance, au lieu de figer l'image en plein vol. Ce fichier s'appuie sur des rouages internes de Cesium, d'où la version figée dans `package.json` ; à revérifier avant toute mise à jour.

## Rendu photoréaliste, en option

Les réglages acceptent un jeton [Cesium ion](https://ion.cesium.com/tokens) pour afficher les tuiles 3D photoréalistes de Google sous 90 km d'altitude. On peut aussi le fournir à la compilation, voir `.env.example`. Le jeton est alors visible dans le site publié : limitez-le à votre domaine.

## Conditions d'utilisation des données

Les crédits affichés en bas de page sont obligatoires. Les services utilisés sont publics et gratuits, mais sans garantie de disponibilité. Avant un usage commercial ou un fort trafic, vérifiez leurs conditions, en particulier celles d'Esri World Imagery.
