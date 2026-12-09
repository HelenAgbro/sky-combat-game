/**
 * Sky Combat — the scenery kinds.
 *
 * A zone *names* a terrain kind and a ridge kind; the kinds carry the numbers that turn
 * a radial heightfield into land and a horizon band into distant mountains. That split is
 * what makes a new zone data rather than code: adding a volcanic archipelago means adding
 * an entry here and pointing a zone at it, with no change to the scene.
 *
 */

/** How a heightfield falls away from its summit, and how jagged its outline is. */
export const TERRAIN_KINDS = Object.freeze({
  /** Open water in every direction. */
  none: Object.freeze({
    height: 0,
    radius: 1,
    rings: 4,
    segments: 8,
    density: 0,
    fullness: 1,
    taper: 0,
    peaks: 0,
    peakSpread: 1,
    wobble: [],
    squash: [1, 1],
    peakScale: [1, 1],
    sink: 0,
    bands: [],
  }),

  /** Low islands: a beach, grass and a rocky crown. The coastal zone. */
  islands: Object.freeze({
    height: 190,
    radius: 620,
    rings: 8,
    segments: 22,
    density: 0.5,
    /**
     * The exponent on the dome profile. Higher is a spike, lower is a broad hill.
     * A full island wants a rounded top and a wide base.
     */
    fullness: 1.5,
    /** How much the rim pulls in below the summit, 0–1. */
    taper: 0.3,
    /** How many summits, and how tightly the extra ones are gathered. */
    peaks: 1,
    peakSpread: 2.4,
    /** Angular harmonics: `[frequency, amplitude]`, which is what stops it being a cone. */
    wobble: [
      [3, 0.26],
      [5, 0.14],
    ],
    /** Random range for the horizontal stretch and the summit height. */
    squash: [0.82, 1.22],
    peakScale: [0.85, 1.15],
    /** How far the shoreline sinks below sea level, in metres. */
    sink: 8,
    /** Colour bands, by height fraction: `[upTo, r, g, b]` in sRGB. */
    bands: [
      [0.04, 0.87, 0.81, 0.65],
      [0.3, 0.35, 0.45, 0.29],
      [0.72, 0.45, 0.43, 0.38],
      [1, 0.87, 0.89, 0.93],
    ],
  }),

  /** High granite ridges with a cool rock band and a clear snow line. */
  mountains: Object.freeze({
    height: 1250,
    outsideFlightArea: true,
    radius: 1000,
    rings: 10,
    segments: 26,
    density: 0.62,
    fullness: 0.55,
    taper: 0.12,
    peaks: 3,
    peakSpread: 1.1,
    wobble: [
      [4, 0.3],
      [7, 0.18],
      [11, 0.1],
    ],
    squash: [0.7, 1.3],
    peakScale: [0.8, 1.2],
    sink: 14,
    bands: [
      [0.03, 0.6, 0.58, 0.52],
      [0.27, 0.31, 0.39, 0.35],
      [0.65, 0.43, 0.49, 0.54],
      [0.76, 0.72, 0.79, 0.85],
      [1, 0.94, 0.97, 1],
    ],
  }),
  mesas: Object.freeze({
    height: 560,
    outsideFlightArea: true,
    radius: 880,
    rings: 13,
    segments: 24,
    density: 0.57,
    fullness: 1.8,
    terrace: 0.55,
    taper: 0.12,
    peaks: 1,
    peakSpread: 1,
    wobble: [[3, 0.13], [5, 0.08]],
    squash: [0.75, 1.27],
    peakScale: [0.75, 1.22],
    sink: 10,
    bands: [
      [0.1, 0.83, 0.65, 0.45],
      [0.34, 0.72, 0.38, 0.22],
      [0.48, 0.92, 0.65, 0.39],
      [0.65, 0.62, 0.30, 0.19],
      [0.8, 0.82, 0.47, 0.28],
      [1, 0.92, 0.66, 0.43],
    ],
  }),
  skerries: Object.freeze({
    height: 230,
    radius: 560,
    rings: 8,
    segments: 24,
    density: 0.58,
    fullness: 2.2,
    taper: 0.45,
    peaks: 3,
    peakSpread: 0.65,
    wobble: [[3, 0.23], [7, 0.14], [11, 0.09]],
    squash: [0.52, 0.83],
    peakScale: [0.82, 1.2],
    sink: 12,
    bands: [[0.05, 0.61, 0.69, 0.72], [0.38, 0.26, 0.29, 0.34], [1, 0.45, 0.49, 0.52]],
  }),
});

/**
 * The distant horizon band: the silhouettes that stop the world being a flat line where
 * the water meets the sky. `height` is a fraction of the band's own height, `layers` is
 * how many ridges are stacked behind one another, and `jaggedness` is how sharp the peaks
 * are.
 */
export const RIDGE_KINDS = Object.freeze({
  none: Object.freeze({ layers: 0, height: 0, jaggedness: 0, softness: 1 }),
  coast: Object.freeze({ layers: 3, height: 0.17, jaggedness: 0.45, softness: 1.4 }),
  peaks: Object.freeze({ layers: 4, height: 0.36, jaggedness: 0.85, softness: 0.9 }),
  dunes: Object.freeze({ layers: 3, height: 0.13, jaggedness: 0.17, softness: 2.2 }),
  squall: Object.freeze({ layers: 3, height: 0.21, jaggedness: 0.73, softness: 1.15 }),
});

/**
 * Resolve the kind objects a zone names.
 *
 * @param {object} zone
 * @returns {{terrain: object, ridge: object, terrainId: string, ridgeId: string}}
 */
export function sceneryFor(zone) {
  const terrainId = zone?.scenery?.terrain ?? 'islands';
  const ridgeId = zone?.ridge?.kind ?? 'coast';

  return {
    terrainId,
    ridgeId,
    terrain: TERRAIN_KINDS[terrainId] ?? TERRAIN_KINDS.islands,
    ridge: RIDGE_KINDS[ridgeId] ?? RIDGE_KINDS.coast,
  };
}
