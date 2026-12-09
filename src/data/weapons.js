/** Arcade gun configurations. The stock gun preserves the Stage 7 balance. */
export const WEAPONS = [
  {
    id: 'standard', name: 'Standard cannon', price: 0,
    description: 'Balanced damage and fire rate.',
    damageScale: 1, cooldownScale: 1,
  },
  {
    id: 'rapid', name: 'Rapid cannon', price: 1200,
    description: 'Fires more often, with lighter hits.',
    damageScale: 0.7, cooldownScale: 0.6,
  },
  {
    id: 'heavy', name: 'Heavy cannon', price: 2400,
    description: 'Hits harder, with a longer delay between shots.',
    damageScale: 1.65, cooldownScale: 1.45,
  },
];
