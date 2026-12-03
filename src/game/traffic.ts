import * as THREE from 'three'
import type { Physics } from '../engine/physics'
import type { City, Lane, PedRoute } from './city'
import { CONFIG } from './config'
import { Car, buildCarModel, type CarKind } from './vehicles'

const T = CONFIG.traffic

type Segmented = { points: { x: number; z: number }[]; lengths: number[]; total: number }

function segment(route: Lane | PedRoute): Segmented {
  const points = route.points
  const lengths = points.map((p, i) => {
    const q = points[(i + 1) % points.length]
    return Math.hypot(q.x - p.x, q.z - p.z)
  })
  return { points, lengths, total: lengths.reduce((a, b) => a + b, 0) }
}

function sample(s: Segmented, d: number): { x: number; z: number; heading: number } {
  let t = ((d % s.total) + s.total) % s.total
  for (let i = 0; i < s.points.length; i += 1) {
    if (t <= s.lengths[i]) {
      const a = s.points[i]
      const b = s.points[(i + 1) % s.points.length]
      const k = s.lengths[i] > 0 ? t / s.lengths[i] : 0
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, heading: Math.atan2(-(b.x - a.x), -(b.z - a.z)) }
    }
    t -= s.lengths[i]
  }
  const p = s.points[0]
  return { x: p.x, z: p.z, heading: 0 }
}

const PED_SHIRTS = ['#f2e6cf', '#ff8fb1', '#7ee0d2', '#ffd166', '#b388ff', '#4df2ff', '#ff7a45']
const PED_SKINS = ['#8a5a3b', '#c68a5e', '#5a3a28', '#e0b08a', '#7a4a30']

/** Pedestrian that wanders a sidewalk loop and panics when shots or speeding cars are near. */
export class Ped {
  readonly group = new THREE.Group()
  readonly position = new THREE.Vector3()
  heading = 0
  dead = false
  private progress: number
  private readonly route: Segmented
  private readonly speed: number
  private flee = 0
  private fleeFrom = new THREE.Vector3()
  private phase = Math.random() * 10
  private readonly legL: THREE.Mesh
  private readonly legR: THREE.Mesh

  constructor(route: PedRoute, start: number) {
    this.route = segment(route)
    this.progress = start
    this.speed = T.pedSpeed * (0.8 + Math.random() * 0.5)
    const skin = new THREE.MeshStandardMaterial({ color: PED_SKINS[Math.floor(Math.random() * PED_SKINS.length)], roughness: 0.8 })
    const shirt = new THREE.MeshStandardMaterial({ color: PED_SHIRTS[Math.floor(Math.random() * PED_SHIRTS.length)], roughness: 0.85 })
    const shorts = new THREE.MeshStandardMaterial({ color: '#2b2b33', roughness: 0.9 })
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.62, 0.28), shirt)
    torso.position.y = 1.18
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.32, 0.3), skin)
    head.position.y = 1.66
    this.legL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.62, 0.2), shorts)
    this.legL.position.set(-0.13, 0.56, 0)
    this.legR = this.legL.clone()
    this.legR.position.x = 0.13
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 0.14), skin)
    armL.position.set(-0.32, 1.2, 0)
    const armR = armL.clone()
    armR.position.x = 0.32
    for (const m of [torso, head, this.legL, this.legR, armL, armR]) {
      m.castShadow = true
      this.group.add(m)
    }
    const at = sample(this.route, this.progress)
    this.position.set(at.x, 0.2, at.z)
    this.heading = at.heading
    this.group.position.copy(this.position)
  }

  step(dt: number, threats: THREE.Vector3[]): void {
    if (this.dead) return
    if (this.flee > 0) {
      this.flee -= dt
      const away = this.position.clone().sub(this.fleeFrom).setY(0)
      if (away.lengthSq() < 0.01) away.set(1, 0, 0)
      away.normalize()
      this.position.addScaledVector(away, 5.2 * dt)
      this.heading = Math.atan2(-away.x, -away.z)
    } else {
      this.progress += this.speed * dt
      const at = sample(this.route, this.progress)
      this.position.set(at.x, 0.2, at.z)
      this.heading = at.heading
    }
    for (const t of threats) if (t.distanceTo(this.position) < 14) this.panic(t)
    this.group.position.copy(this.position)
  }

  panic(from: THREE.Vector3): void {
    if (this.dead) return
    this.flee = 4.5
    this.fleeFrom.copy(from)
  }

  kill(): void {
    if (this.dead) return
    this.dead = true
    this.group.rotation.z = Math.PI / 2
    this.group.position.y = 0.35
  }

  animate(time: number): void {
    if (this.dead) return
    this.group.rotation.y = this.heading
    const rate = this.flee > 0 ? 14 : 7
    const swing = Math.sin(time * rate + this.phase) * (this.flee > 0 ? 0.8 : 0.45)
    this.legL.rotation.x = swing
    this.legR.rotation.x = -swing
    this.group.position.y = 0.2 + Math.abs(Math.sin(time * rate + this.phase)) * 0.04
  }
}

type NpcCar = { car: Car; route: Segmented; progress: number; cruise: number }

/**
 * Ambient city life: cars driving lane loops and pedestrians on the sidewalks. Cars brake for
 * the player and for each other; a carjacked car is simply removed from this system.
 */
export class Traffic {
  readonly group = new THREE.Group()
  readonly cars: NpcCar[] = []
  readonly peds: Ped[] = []
  private readonly routes: Segmented[] = []

  constructor(physics: Physics, city: City) {
    this.routes = city.lanes.map(segment)
    const kinds: CarKind[] = ['hatch', 'sedan', 'suv', 'sport']
    for (let i = 0; i < T.cars; i += 1) {
      const route = this.routes[i % this.routes.length]
      const kind = kinds[i % kinds.length]
      const color = ['#4df2ff', '#f2e6cf', '#d94a4a', '#ffd166', '#2f6f5a', '#3f7fd6', '#b388ff', '#ff7a45'][i % 8]
      const start = (i / T.cars) * route.total + (i % 3) * 7
      const at = sample(route, start)
      const car = new Car(physics, city, kind, color, new THREE.Vector3(at.x, 0, at.z), at.heading)
      car.driver = 'npc'
      this.cars.push({ car, route, progress: start, cruise: T.carSpeed * (0.8 + Math.random() * 0.4) })
      this.group.add(car.group)
    }
    for (let i = 0; i < T.peds; i += 1) {
      const route = city.pedRoutes[i % city.pedRoutes.length]
      const ped = new Ped(route, (i / T.peds) * 300 + i * 4)
      this.peds.push(ped)
      this.group.add(ped.group)
    }
    void buildCarModel
  }

  step(dt: number, player: THREE.Vector3, playerCar?: Car): void {
    const blockers = this.cars.map(c => c.car.group.position)
    if (playerCar) blockers.push(playerCar.group.position)
    for (const npc of this.cars) {
      npc.progress += npc.cruise * dt
      const at = sample(npc.route, npc.progress)
      npc.car.heading = dampAngle(npc.car.heading, at.heading, 6, dt)
      npc.car.group.position.set(at.x, npc.car.group.position.y, at.z)
      npc.car.body.setNextKinematicTranslation({ x: at.x, y: npc.car.body.translation().y, z: at.z })
      // Simple braking for obstacles ahead.
      const ahead = npc.car.forward.multiplyScalar(7).add(npc.car.group.position)
      let blocked = player.distanceTo(ahead) < 4
      for (const b of blockers) if (b.distanceTo(ahead) < 3.6 && b !== npc.car.group.position) blocked = true
      npc.cruise = THREE.MathUtils.damp(npc.cruise, blocked ? 0 : T.carSpeed * 0.9, 3, dt)
      npc.car.animate(dt, performance.now() / 1000)
    }
    const threats: THREE.Vector3[] = [player]
    if (playerCar) threats.push(playerCar.group.position)
    for (const ped of this.peds) ped.step(dt, threats)
  }

  animate(time: number): void {
    for (const ped of this.peds) ped.animate(time)
  }

  nearestCar(pos: THREE.Vector3, max = 3.6): Car | undefined {
    let best: Car | undefined
    let bestD = max
    for (const npc of this.cars) {
      const d = npc.car.group.position.distanceTo(pos)
      if (d < bestD) {
        bestD = d
        best = npc.car
      }
    }
    return best
  }

  remove(car: Car): void {
    const i = this.cars.findIndex(c => c.car === car)
    if (i >= 0) {
      this.cars.splice(i, 1)
      this.group.remove(car.group)
    }
  }

  /** Closest pedestrian within `radius` (bullet hits). */
  pedAt(pos: THREE.Vector3, radius: number): Ped | undefined {
    let best: Ped | undefined
    let bestD = radius
    for (const p of this.peds) {
      if (p.dead) continue
      const d = p.position.clone().setY(1).distanceTo(pos)
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    return best
  }

  reset(): void {
    for (const p of this.peds) {
      p.dead = false
      p.group.rotation.z = 0
    }
  }
}

function dampAngle(from: number, to: number, lambda: number, dt: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return from + delta * (1 - Math.exp(-lambda * dt))
}
