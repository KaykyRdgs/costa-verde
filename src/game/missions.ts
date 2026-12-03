import * as THREE from 'three'
import type { City, LandmarkId } from './city'
import { CONFIG } from './config'
import { missionLabel, type MissionId, type Progress } from './rules'

export type StepKind = 'reach' | 'fight' | 'escape'
export type MissionStep = {
  kind: StepKind
  text: string
  at?: LandmarkId
  radius?: number
  count?: number
  /** The player must be driving the mission's target car. */
  targetCar?: boolean
  /** Enemies spawned when this step is reached (fires on the next step). */
  ambush?: number
  /** Wanted heat added when this step starts. */
  wanted?: number
}
export type MissionDef = { id: MissionId; title: string; giver: string; brief: string; reward: number; seconds: number; steps: MissionStep[] }

export const MISSIONS: Record<MissionId, MissionDef> = {
  entrega: {
    id: 'entrega',
    title: missionLabel('entrega'),
    giver: 'Zé do Bar',
    brief: 'Uma encomenda precisa chegar na ladeira antes que a milícia perceba.',
    reward: CONFIG.economy.rewards[0],
    seconds: 210,
    steps: [
      { kind: 'reach', text: 'Pegue a encomenda no Mercado', at: 'market', radius: 5 },
      { kind: 'reach', text: 'Entregue a encomenda na Ladeira', at: 'drop', radius: 6, ambush: 3 },
      { kind: 'fight', text: 'Dê o fora: elimine os seguranças', count: 3 },
    ],
  },
  carro: {
    id: 'carro',
    title: missionLabel('carro'),
    giver: 'Dona Cida',
    brief: 'O chefão quer o carro de volta inteiro. Sem um arranhão, por favor.',
    reward: CONFIG.economy.rewards[1],
    seconds: 240,
    steps: [
      { kind: 'reach', text: 'Vá até a garagem da Mansão', at: 'garage', radius: 5 },
      { kind: 'reach', text: 'Leve o carro para a Oficina do Nando', at: 'workshop', radius: 6, targetCar: true, wanted: 2 },
    ],
  },
  fuga: {
    id: 'fuga',
    title: missionLabel('fuga'),
    giver: 'Zé do Bar',
    brief: 'O acerto no Posto 9 deu errado. Segura o cerco e some da orla.',
    reward: CONFIG.economy.rewards[2],
    seconds: 260,
    steps: [
      { kind: 'reach', text: 'Encontre o contato no Posto 9', at: 'meet', radius: 6, ambush: 5, wanted: 1 },
      { kind: 'fight', text: 'Segure o cerco na areia', count: 5 },
      { kind: 'escape', text: 'Despiste a polícia e suma da orla' },
    ],
  },
}

export type MissionContext = {
  player: THREE.Vector3
  inCar: boolean
  inTargetCar: boolean
  targetCarHealth: number
  wanted: number
  enemiesAlive: number
}

export type MissionEvent =
  | { type: 'stage'; text: string; target: THREE.Vector3 | null }
  | { type: 'ambush'; count: number; at: THREE.Vector3 }
  | { type: 'wanted'; amount: number }
  | { type: 'complete'; id: MissionId; reward: number }
  | { type: 'fail'; reason: 'time' | 'car' | 'abandoned' }

/**
 * Runs one mission at a time: tracks the current step, its timer and its world target, and emits
 * events the scene turns into spawns, wanted heat and UI updates.
 */
export class MissionRunner {
  active: { def: MissionDef; stage: number; timeLeft: number } | null = null

  start(id: MissionId, progress: Progress): MissionEvent[] {
    const def = MISSIONS[id]
    if (progress.missions[id] !== 'available') return []
    this.active = { def, stage: 0, timeLeft: def.seconds }
    const events: MissionEvent[] = [{ type: 'stage', text: def.steps[0].text, target: null }]
    if (def.steps[0].wanted) events.push({ type: 'wanted', amount: def.steps[0].wanted })
    return events
  }

  get step(): MissionStep | null {
    return this.active ? this.active.def.steps[this.active.stage] ?? null : null
  }

  target(city: City): THREE.Vector3 | null {
    const step = this.step
    if (!step?.at) return null
    const l = city.landmarks[step.at]
    return new THREE.Vector3(l.x, l.y, l.z)
  }

  update(dt: number, ctx: MissionContext, city: City): MissionEvent[] {
    const a = this.active
    if (!a) return []
    const events: MissionEvent[] = []
    a.timeLeft -= dt
    if (a.timeLeft <= 0) {
      this.active = null
      return [{ type: 'fail', reason: 'time' }]
    }
    const step = a.def.steps[a.stage]
    if (!step) return []
    if (a.def.id === 'carro' && a.stage === 1 && ctx.targetCarHealth < 25) {
      this.active = null
      return [{ type: 'fail', reason: 'car' }]
    }

    let done = false
    if (step.kind === 'reach') {
      const at = this.target(city)!
      const dist = ctx.player.distanceTo(at)
      done = dist <= (step.radius ?? 5) && (!step.targetCar || ctx.inTargetCar)
    } else if (step.kind === 'fight') {
      done = ctx.enemiesAlive === 0
    } else if (step.kind === 'escape') {
      done = ctx.wanted === 0
    }

    if (!done) return events

    a.stage += 1
    const next = a.def.steps[a.stage]
    if (!next) {
      this.active = null
      events.push({ type: 'complete', id: a.def.id, reward: a.def.reward })
      return events
    }
    const at = this.target(city)
    events.push({ type: 'stage', text: next.text, target: at })
    if (step.ambush && at) events.push({ type: 'ambush', count: step.ambush, at })
    if (next.wanted) events.push({ type: 'wanted', amount: next.wanted })
    return events
  }

  cancel(): void {
    this.active = null
  }
}
