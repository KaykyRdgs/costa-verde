/**
 * All gameplay tuning in one place. Change numbers here before touching game code; tests read
 * the same values so rule changes stay covered.
 */
export const DEFAULT_CONFIG = {
  player: {
    radius: 0.35,
    halfHeight: 0.55,
    walkSpeed: 4.4,
    sprintSpeed: 7.4,
    acceleration: 46,
    airControl: 0.35,
    jumpSpeed: 6.4,
    gravity: -24,
    lowJumpGravity: -38,
    maxFall: -38,
    turnSpeed: 12,
    maxHealth: 100,
    /** Health regenerates slowly out of combat, up to this fraction of max. */
    regenCap: 0.6,
    regenDelay: 8,
    regenRate: 4,
  },
  camera: {
    distance: 5.4,
    aimDistance: 2.5,
    vehicleDistance: 8.2,
    height: 2.2,
    minPitch: -0.32,
    maxPitch: 1.05,
    follow: 11,
    fov: 62,
    aimFov: 48,
  },
  car: {
    acceleration: 15,
    brake: 26,
    reverseAcceleration: 8,
    maxSpeed: 27,
    maxReverse: 8,
    steerRate: 2.3,
    /** Steering authority falls off as speed rises, so high speed needs gentle input. */
    steerFalloff: 0.55,
    drag: 0.55,
    rollingResistance: 2.2,
    /** Speed lost per second while off-road (sand, sidewalks). */
    offroadDrag: 6,
    health: 100,
  },
  traffic: {
    cars: 16,
    peds: 26,
    carSpeed: 8.5,
    pedSpeed: 1.4,
  },
  police: {
    carSpeed: 13.5,
    carHealth: 90,
    officerHealth: 70,
    damage: 7,
    fireRate: 0.85,
    range: 42,
    /** Seconds without any cop seeing the player before the wanted level starts cooling. */
    loseSightTime: 5,
    decayInterval: 7,
    spawnInterval: 4.5,
    maxUnits: 5,
  },
  combat: {
    pistolDamage: 26,
    pistolRate: 0.32,
    pistolRange: 70,
    smgDamage: 14,
    smgRate: 0.1,
    smgRange: 60,
    aimAssistAngle: 0.14,
    aimAssistRange: 34,
    enemyHealth: 60,
    enemyDamage: 9,
    enemyRate: 1.1,
    enemyRange: 30,
  },
  wanted: {
    max: 3,
    /** Heat added by a crime; the wanted level is ceil(heat). */
    shotHeat: 0.34,
    killHeat: 0.6,
    carjackHeat: 0.5,
    hitCopHeat: 0.7,
    decayRate: 0.05,
  },
  economy: {
    startMoney: 600,
    bribeCost: 400,
    medkitCost: 250,
    smgCost: 1400,
    smgAmmoCost: 300,
    deathLoss: 0.1,
    rewards: [900, 1600, 2600],
  },
} as const

// Gameplay always reads active values here. Source defaults remain immutable for
// Tweak Reset and Save with Manus; Apply never writes source or local storage.
type MutableConfig<T> = { -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends object ? MutableConfig<T[K]> : T[K] }
export const CONFIG = structuredClone(DEFAULT_CONFIG) as MutableConfig<typeof DEFAULT_CONFIG>
