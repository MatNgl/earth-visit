// Le catalogue de la comparaison. Hauteurs officielles en mètres ; le rayon dit quelle étendue de relief on emporte.
const peaks = [
  // nom, pays, latitude, longitude, altitude, rayon en km
  ['Everest', 'Népal, Chine', 27.9881, 86.925, 8849, 10], ['K2', 'Pakistan, Chine', 35.8808, 76.5133, 8611, 10],
  ['Aconcagua', 'Argentine', -32.6532, -70.0109, 6961, 12], ['Denali', 'États-Unis', 63.0692, -151.007, 6190, 14],
  ['Kilimandjaro', 'Tanzanie', -3.0759, 37.3534, 5895, 20], ['Mont Blanc', 'France, Italie', 45.8326, 6.8652, 4806, 10],
  ['Cervin', 'Suisse, Italie', 45.9764, 7.6586, 4478, 6], ['Mauna Kea', 'Hawaï', 19.8207, -155.4681, 4207, 30],
  ['Mont Fuji', 'Japon', 35.3606, 138.7274, 3776, 14], ['Etna', 'Italie', 37.751, 14.9934, 3403, 18],
  ['Piton des Neiges', 'La Réunion', -21.0957, 55.4806, 3069, 12], ['Mont Aiguille', 'France', 44.8417, 5.5525, 2087, 3.5],
  ['Chamechaude', 'France', 45.2878, 5.7886, 2082, 5], ['Mont Ventoux', 'France', 44.1741, 5.2788, 1910, 9],
  ['Puy de Dôme', 'France', 45.7723, 2.9643, 1465, 3.5], ['Vésuve', 'Italie', 40.8217, 14.4263, 1281, 7],
  ['Montagne de la Table', 'Afrique du Sud', -33.9573, 18.4031, 1085, 6], ['Uluru', 'Australie', -25.3446, 131.0325, 863, 3.5],
]

// nom, ville, hauteur, demi-largeur au sol
const monuments = [
  ['Burj Khalifa', 'Dubaï', 828, 71],
  ['Tour de Tokyo', 'Tokyo', 333, 64],
  ['Tour Eiffel', 'Paris', 330, 91],
  ['Golden Gate Bridge', 'San Francisco', 227, 986],
  ['Khéops', 'Le Caire', 139, 163],
  ['Saint-Pierre de Rome', 'Rome', 136, 147],
  ['Duomo de Florence', 'Florence', 114, 113],
  ['Big Ben', 'Londres', 96, 11],
  ['Notre-Dame', 'Paris', 96, 69],
  ['Tour Perret', 'Grenoble', 95, 8],
  ['Statue de la Liberté', 'New York', 93, 53],
  ['Taj Mahal', 'Agra', 73, 162],
  ['Opéra de Sydney', 'Sydney', 67, 115],
  ['Colisée', 'Rome', 48, 96],
  ['Christ rédempteur', 'Rio de Janeiro', 38, 15],
]

// nom, code ISO, distance (km) au-delà de laquelle les territoires lointains restent chez eux, surface (km²) et rayon (km)
// mesurés sur le contour, précision. Contours de Natural Earth : territoires administrés de fait.
const countries = [
  ['Russie', '643', 4500, 17000000, 4269],
  ['Canada', '124', 3500, 9920000, 3261],
  ['Chine', '156', 3000, 9370000, 2820],
  ['Brésil', '076', 3000, 8470000, 2537],
  ['États-Unis', '840', 2800, 7940000, 2640, 'sans l’Alaska ni Hawaï'],
  ['Australie', '036', 2600, 7690000, 2301],
  ['Inde', '356', 2000, 3150000, 1927],
  ['Argentine', '032', 2600, 2780000, 2269],
  ['Algérie', '012', 2000, 2320000, 1130],
  ['RD Congo', '180', 2000, 2320000, 1348],
  ['Groenland', '304', 2500, 2170000, 1480],
  ['Mexique', '484', 2200, 1960000, 1743],
  ['Indonésie', '360', 3500, 1860000, 3113],
  ['Afrique du Sud', '710', 1500, 1220000, 946],
  ['Égypte', '818', 1200, 1000000, 864],
  ['Turquie', '792', 1200, 780000, 846],
  ['Chili', '152', 2600, 738000, 2389],
  ['Madagascar', '450', 1200, 593000, 846],
  ['Maroc', '504', 1500, 582000, 1241],
  ['Ukraine', '804', 1000, 572000, 679],
  ['France', '250', 900, 547000, 789, 'métropole'],
  ['Espagne', '724', 900, 500000, 674, 'sans les Canaries'],
  ['Japon', '392', 1700, 370000, 1516],
  ['Allemagne', '276', 800, 357000, 467],
  ['Italie', '380', 1000, 301000, 792],
  ['Nouvelle-Zélande', '554', 1200, 267000, 1077],
  ['Royaume-Uni', '826', 1000, 241000, 786],
  ['Grèce', '300', 800, 130000, 615],
  ['Cuba', '192', 900, 109000, 618],
  ['Islande', '352', 600, 102000, 281],
  ['Portugal', '620', 600, 87900, 304, 'sans les îles'],
  ['Suisse', '756', 400, 41300, 186],
  ['Belgique', '056', 400, 30700, 158],
]

export const SIZES = {
  relief: peaks.map(([name, where, lat, lon, height, km]) => ({ type: 'relief', name, where, lat, lon, height, radius: km * 1000 })),
  landmark: monuments.map(([name, where, height, radius]) => ({ type: 'landmark', name, where, height, radius })),
  country: countries.map(([name, id, keep, area, radius, where = '']) => ({
    type: 'country', name, where, id, keep: keep * 1000, area: area * 1e6, radius: radius * 1000, height: 0,
  })),
}
