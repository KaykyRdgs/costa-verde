import { MISSION_IDS, type MissionId, type MissionStatus } from '../game/rules'

/**
 * Versioned local save. Everything the player keeps between sessions lives in one JSON record so
 * it is easy to migrate. Corrupt or foreign data falls back to defaults instead of crashing.
 */
export type Locale = 'pt-BR'
export type Quality = 'low' | 'medium' | 'high'

export type SaveData = {
  version: 2
  locale: Locale
  musicVolume: number
  sfxVolume: number
  muted: boolean
  sensitivity: number
  invertY: boolean
  quality: Quality
  reducedMotion: boolean
  tutorialDone: boolean
  money: number
  missions: Record<MissionId, MissionStatus>
  smgOwned: boolean
  ammo: number
}

export const SAVE_KEY = 'costaverde.save.v2'

export function defaultSave(): SaveData {
  return {
    version: 2,
    locale: 'pt-BR',
    musicVolume: 0.65,
    sfxVolume: 0.8,
    muted: false,
    sensitivity: 1,
    invertY: false,
    quality: 'high',
    reducedMotion: false,
    tutorialDone: false,
    money: 600,
    missions: { entrega: 'available', carro: 'locked', fuga: 'locked' },
    smgOwned: false,
    ammo: 0,
  }
}

const clamp01 = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback)
const STATUSES: MissionStatus[] = ['locked', 'available', 'active', 'done']

/** Parse untrusted stored JSON into a valid SaveData (pure; unit tested). */
export function parseSave(raw: string | null): SaveData {
  const base = defaultSave()
  if (!raw) return base
  let data: Record<string, unknown>
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base
    data = parsed as Record<string, unknown>
  } catch {
    return base
  }
  if (data.version !== 2) return base
  const rawMissions = (data.missions ?? {}) as Record<string, unknown>
  const missions = { ...base.missions }
  for (const id of MISSION_IDS) {
    const value = rawMissions[id]
    if (typeof value === 'string' && STATUSES.includes(value as MissionStatus)) missions[id] = value as MissionStatus
  }
  // A mission that was active when the tab closed comes back as available.
  for (const id of MISSION_IDS) if (missions[id] === 'active') missions[id] = 'available'
  return {
    version: 2,
    locale: 'pt-BR',
    musicVolume: clamp01(data.musicVolume, base.musicVolume),
    sfxVolume: clamp01(data.sfxVolume, base.sfxVolume),
    muted: data.muted === true,
    sensitivity: typeof data.sensitivity === 'number' && data.sensitivity >= 0.2 && data.sensitivity <= 3 ? data.sensitivity : base.sensitivity,
    invertY: data.invertY === true,
    quality: data.quality === 'low' || data.quality === 'medium' || data.quality === 'high' ? data.quality : base.quality,
    reducedMotion: data.reducedMotion === true,
    tutorialDone: data.tutorialDone === true,
    money: typeof data.money === 'number' && Number.isFinite(data.money) ? Math.max(0, Math.floor(data.money)) : base.money,
    missions,
    smgOwned: data.smgOwned === true,
    ammo: typeof data.ammo === 'number' && Number.isFinite(data.ammo) ? Math.max(0, Math.floor(data.ammo)) : base.ammo,
  }
}

export class SaveStore {
  data: SaveData

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
    let raw: string | null = null
    try {
      raw = this.storage?.getItem(SAVE_KEY) ?? null
    } catch {
      raw = null
    }
    this.data = parseSave(raw)
  }

  update(patch: Partial<SaveData>): void {
    this.data = { ...this.data, ...patch }
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data))
    } catch {
      // Private browsing or quota: the game keeps working with in-memory settings.
    }
  }

  reset(): void {
    this.data = defaultSave()
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data))
    } catch {
      // Ignore storage failures.
    }
  }
}
