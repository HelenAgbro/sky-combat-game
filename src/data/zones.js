/**
 * Sky Combat — scenery zones.
 *
 * Five environments, described as palettes and atmosphere rather than geometry.
 * One palette drives the sky, surface, land and lights throughout each transition.
 * Colours are CSS hex strings so they can be used by both Three.js and the UI.
 */

export const ZONES = [
  {
    id: 'coastal',
    name: 'Coastal Run',
    description: 'Open water, long horizons and a clean blue sky.',
    sky: { zenith: '#1d5da8', horizon: '#cfe3f2', haze: '#9fc0d8', sun: '#fff4d8' },
    sun: { elevation: 26, azimuth: 138, intensity: 2.3 },
    sea: { color: '#10405f', depth: '#0a2739', roughness: 0.24, metalness: 0.04, waveScale: 70 },
    fog: { color: '#cfe3f2', near: 900, far: 6500 },
    ambient: { color: '#9dc4e2', intensity: 0.62 },
    clouds: { color: '#ffffff', opacity: 0.92, cirrus: '#ffffff', cirrusOpacity: 0.5, coverage: 1 },
    terrain: { color: '#8fa87a', density: 0.5, seedOffset: 0 },
    /** Which scenery kinds this zone is built from. See scene/scenery.js. */
    scenery: { terrain: 'islands' },
    ridge: { kind: 'coast', color: '#7d93a8', opacity: 0.5 },
    exposure: 0.95,
  },
  {
    id: 'mountain',
    name: 'Mountain Pass',
    description: 'Snow lines above shaded granite ridges.',
    sky: { zenith: '#14417f', horizon: '#dfe9f2', haze: '#a8bccd', sun: '#fff6e2' },
    sun: { elevation: 38, azimuth: 95, intensity: 2.5 },
    sea: { color: '#2c4a4f', depth: '#16282c', roughness: 0.3, metalness: 0.02, waveScale: 90 },
    fog: { color: '#dfe9f2', near: 800, far: 7900 },
    ambient: { color: '#a9c3d8', intensity: 0.55 },
    clouds: { color: '#f4f8fd', opacity: 0.95, cirrus: '#ffffff', cirrusOpacity: 0.55, coverage: 0.9 },
    terrain: { color: '#d5e2f0', density: 0.7, seedOffset: 17 },
    scenery: { terrain: 'mountains' },
    ridge: { kind: 'peaks', color: '#8f9aa6', opacity: 0.62 },
    exposure: 0.96,
  },
  {
    id: 'desert',
    name: 'Desert Basin',
    description: 'Layered sandstone above a dry basin.',
    sky: { zenith: '#2f7fc4', horizon: '#f2e2c4', haze: '#e3cba6', sun: '#fff8e6' },
    sun: { elevation: 62, azimuth: 210, intensity: 2.8 },
    sea: { color: '#c69a5e', depth: '#8d6b3c', roughness: 0.95, metalness: 0, waveScale: 40, dry: 1 },
    fog: { color: '#f2e2c4', near: 1100, far: 7500 },
    ambient: { color: '#e0c49a', intensity: 0.7 },
    clouds: { color: '#fdf6e6', opacity: 0.85, cirrus: '#fff2d8', cirrusOpacity: 0.32, coverage: 0.6 },
    terrain: { color: '#f5cf9d', density: 0.66, seedOffset: 33 },
    scenery: { terrain: 'mesas' },
    ridge: { kind: 'dunes', color: '#d8c39a', opacity: 0.4 },
    exposure: 0.98,
  },
  {
    id: 'storm',
    name: 'Storm Front',
    description: 'Low cloud, rough water and dark rock.',
    sky: { zenith: '#1b2430', horizon: '#5c6a76', haze: '#49555f', sun: '#c9d3dc' },
    sun: { elevation: 12, azimuth: 300, intensity: 1.2 },
    sea: { color: '#1b2c36', depth: '#0d161c', roughness: 0.22, metalness: 0.06, waveScale: 120 },
    fog: { color: '#5c6a76', near: 400, far: 4200 },
    ambient: { color: '#6f8290', intensity: 0.75 },
    clouds: { color: '#78838f', opacity: 0.98, cirrus: '#8d99a6', cirrusOpacity: 0.75, coverage: 1 },
    terrain: { color: '#82919f', density: 0.58, seedOffset: 51 },
    scenery: { terrain: 'skerries' },
    ridge: { kind: 'squall', color: '#4d5763', opacity: 0.7 },
    exposure: 0.95,
  },
  {
    id: 'sunset',
    name: 'Sunset Patrol',
    description: 'Long shadows, orange water and the last of the light.',
    sky: { zenith: '#20335f', horizon: '#ffb066', haze: '#e08a5a', sun: '#fff0c4' },
    sun: { elevation: 6, azimuth: 265, intensity: 2.0 },
    sea: { color: '#2a2f47', depth: '#14182a', roughness: 0.2, metalness: 0.08, waveScale: 80 },
    fog: { color: '#e79b6a', near: 700, far: 5600 },
    ambient: { color: '#b9846a', intensity: 0.5 },
    clouds: { color: '#ffd9b0', opacity: 0.9, cirrus: '#ffc9a0', cirrusOpacity: 0.6, coverage: 0.85 },
    terrain: { color: '#c3947c', density: 0.45, seedOffset: 67 },
    scenery: { terrain: 'islands' },
    ridge: { kind: 'coast', color: '#b07a5e', opacity: 0.55 },
    exposure: 0.96,
  },
];

/** Look up a zone by id, falling back to the first zone. */
export function getZone(id) {
  return ZONES.find((zone) => zone.id === id) ?? ZONES[0];
}

export const DEFAULT_ZONE_ID = ZONES[0].id;

/** A continuous flight visits each backdrop in order, then returns to the coast. */
export const ZONE_LEG_METRES = 4000;

export function zoneForDistance(distance) {
  const leg = Number.isFinite(distance) ? Math.floor(Math.max(0, distance) / ZONE_LEG_METRES) : 0;
  return ZONES[leg % ZONES.length];
}
