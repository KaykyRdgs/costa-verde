/** Pure economy and progression rules (unit tested). Scene code reports events and reads state. */

export const MISSION_IDS = ['entrega', 'carro', 'fuga'] as const
export type MissionId = (typeof MISSION_IDS)[number]
export type MissionStatus = 'locked' | 'available' | 'active' | 'done'

export type Progress = {
  money: number
  missions: Record<MissionId, MissionStatus>
  smgOwned: boolean
  ammo: number
}

export function newProgress(money: number): Progress {
  return {
    money,
    missions: { entrega: 'available', carro: 'locked', fuga: 'locked' },
    smgOwned: false,
    ammo: 0,
  }
}

/** Unlock the next mission after a completion; returns a new record. */
export function unlockNext(missions: Record<MissionId, MissionStatus>): Record<MissionId, MissionStatus> {
  const next = { ...missions }
  const order: MissionId[] = [...MISSION_IDS]
  for (let i = 0; i < order.length - 1; i += 1) {
    if (next[order[i]] === 'done' && next[order[i + 1]] === 'locked') next[order[i + 1]] = 'available'
  }
  return next
}

export function completeMission(p: Progress, id: MissionId, reward: number): Progress {
  const missions = { ...p.missions, [id]: 'done' as MissionStatus }
  return { ...p, money: p.money + reward, missions: unlockNext(missions) }
}

export function canAfford(p: Progress, cost: number): boolean {
  return p.money >= cost
}

export function spend(p: Progress, cost: number): Progress | null {
  if (p.money < cost) return null
  return { ...p, money: p.money - cost }
}

export function earn(p: Progress, amount: number): Progress {
  return { ...p, money: p.money + amount }
}

/** Money lost on death, rounded to the nearest 10. */
export function deathLoss(money: number, fraction: number): number {
  return Math.round((money * fraction) / 10) * 10
}

export function wantedLevel(heat: number, max: number): number {
  return Math.min(max, Math.max(0, Math.ceil(heat - 1e-6)))
}

export function nextMission(p: Progress): MissionId | null {
  return MISSION_IDS.find(id => p.missions[id] === 'available') ?? null
}

export function missionLabel(id: MissionId): string {
  return { entrega: 'Entrega na Ladeira', carro: 'O Carro do Chefão', fuga: 'Fuga da Orla' }[id]
}
