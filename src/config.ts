// Live-tunable constants. Mutated by the debug panel.
export const config = {
  flight: {
    baseSpeed: 7,
    joltSpeed: 20,
    reverseSpeed: -6,
    joltDuration: 0.6,
    reverseDuration: 1.5,
    joltCost: 0.35,
    reverseCost: 0.5,
    energyRefillPerSec: 0.25,
    speedResponse: 4,
    tumbleDuration: 1.3,
    tumbleKnockback: -9,
    tumbleSpeedFactor: 0.35,
  },
  handling: {
    stiffness: 22,
    damping: 6.5,
    wobble: 0.06,
    bank: 0.12,
    keyboardRate: 5,
  },
  wind: {
    /** Overall gust strength (0 = still air). */
    strength: 1,
    /** How much gusts drift the fly sideways. */
    flyPush: 0.35,
  },
  tube: {
    halfWidth: 4.2,
    halfHeight: 2.6,
  },
  hits: {
    faintHits: 3,
    faintWindow: 20,
    flyRadius: 0.2,
    hitCooldown: 0.9,
    nearMissMargin: 0.7,
    /** Strength of near-miss air turbulence rocking the fly. */
    buffet: 1,
  },
  rain: {
    /** Fat drops per second through the flight path at full rain. */
    dropsPerSec: 1.6,
    /** Downward knock when a drop strikes the fly. */
    knock: 5,
    /** Fog colour and extra density at full rain. */
    fogColor: 0x2b414a,
    fogDensity: 0.016,
  },
  dragonfly: {
    /** Seconds it hovers, watching, before the tell. */
    hoverTime: 2.6,
    /** Seconds it freezes before lunging: the player's warning. */
    tellTime: 0.75,
    /** Closing speed of the lunge (units/s). */
    lungeSpeed: 13,
    /** Body capsule radius for hits. */
    hitRadius: 0.22,
    /** Seconds before another may appear. */
    cooldown: 20,
  },
  camera: {
    distance: 5.2,
    height: 0.9,
    lag: 5,
    fov: 58,
    joltFov: 72,
    reverseFov: 50,
  },
  atmosphere: {
    fogColor: 0x3d5b67,
    /** ~85% fogged at 25 units: obstacles surface roughly 2-3 s before reaching the fly. */
    fogDensity: 0.07,
    /** World units off the focal plane at which blur is maximal: a very shallow focus band. */
    dofRange: 2,
    bokehScale: 12,
    bloomIntensity: 1.1,
    vignetteDarkness: 0.85,
    mist: 1,
    /** Density of dark, defocused leaf sprays framing the screen edges. */
    foreground: 1,
    /** Ambient fireflies, gnats, moths and the occasional fox (0 = none). */
    life: 1,
    /** Manual rain override (0..1); the larger of this and the current beat's rain wins. */
    rain: 0,
  },
};

export type Config = typeof config;
