import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import type { City } from './city'
import { CONFIG } from './config'
import type { Combat } from './combat'
import { Car } from './vehicles'

const P = CONFIG.police
const W = CONFIG.wanted

const INTERSECTIONS = [-120, -40, 40, 120].flatMap(x => [-120, -40, 40].map(z => new THREE.Vector3(x, 0, z)))

/** Cop on foot: chases the player and fires when it has a clear line of sight. */
export class Officer {
  readonly group = new THREE.Group()
  readonly position = new THREE.Vector3()
  health = P.officerHealth
  alive = true
  shootTimer = 1 + Math.random()
  private walk = 0
  private readonly legL: THREE.Mesh
  private readonly legR: THREE.Mesh
  private hitFlash = 0
  private readonly mats: THREE.MeshStandardMaterial[] = []

  constructor(at: THREE.Vector3) {
    this.position.copy(at)
    const uniform = new THREE.MeshStandardMaterial({ color: '#26355e', roughness: 0.8 })
    const skin = new THREE.MeshStandardMaterial({ color: '#8a5a3b', roughness: 0.8 })
    const dark = new THREE.MeshStandardMaterial({ color: '#12131a', roughness: 0.7 })
    this.mats.push(uniform, skin)
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.68, 0.34), uniform)
    torso.position.y = 1.2
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.38), dark)
    vest.position.y = 1.24
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.32), skin)
    head.position.y = 1.72
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.36), dark)
    cap.position.y = 1.92
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.6, 0.16), uniform)
    armL.position.set(-0.37, 1.2, 0)
    const armR = armL.clone()
    armR.position.x = 0.37
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.3), dark)
    gun.position.set(0.37, 1.06, -0.22)
    this.legL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.66, 0.22), uniform)
    this.legL.position.set(-0.14, 0.5, 0)
    this.legR = this.legL.clone()
    this.legR.position.x = 0.14
    for (const m of [torso, vest, head, cap, armL, armR, gun, this.legL, this.legR]) {
      m.castShadow = true
      this.group.add(m)
    }
    this.group.position.copy(at)
  }

  step(dt: number, player: THREE.Vector3, visible: boolean, shoot: (from: THREE.Vector3, to: THREE.Vector3) => void): void {
    if (!this.alive) return
    this.hitFlash = Math.max(0, this.hitFlash - dt)
    const dir = player.clone().sub(this.position).setY(0)
    const d = dir.length()
    if (d > 9) {
      dir.normalize()
      this.position.addScaledVector(dir, Math.min(4.2 * dt, d - 8))
      this.walk += dt * 10
      this.group.rotation.y = Math.atan2(-dir.x, -dir.z)
    }
    this.shootTimer -= dt
    if (visible && d < P.range && this.shootTimer <= 0) {
      this.shootTimer = P.fireRate * (0.85 + Math.random() * 0.3)
      shoot(this.position.clone().setY(this.position.y + 1.35), player)
    }
    this.group.position.copy(this.position)
    const swing = d > 9 ? Math.sin(this.walk) * 0.6 : 0
    this.legL.rotation.x = swing
    this.legR.rotation.x = -swing
    for (const m of this.mats) m.emissive.set(this.hitFlash > 0 ? '#ff3355' : '#000000')
  }

  hit(damage: number): boolean {
    if (!this.alive) return false
    this.health -= damage
    this.hitFlash = 0.12
    if (this.health <= 0) {
      this.alive = false
      this.group.rotation.z = Math.PI / 2
      this.group.position.y += 0.25
      return true
    }
    return false
  }
}

type Unit = { car: Car; officers: Officer[]; deployed: boolean }

/** Wanted level, police response and the lose-the-cops loop. */
export class Police {
  readonly group = new THREE.Group()
  heat = 0
  private units: Unit[] = []
  private unseen = 0
  private spawnTimer = 2
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })

  constructor(private readonly physics: Physics, private readonly city: City, private readonly combat: Combat) {}

  get wanted(): number {
    return Math.min(W.max, Math.ceil(this.heat - 1e-6))
  }

  get chasing(): boolean {
    return this.wanted > 0
  }

  crime(amount: number): void {
    this.heat = Math.min(W.max, this.heat + amount)
    this.unseen = 0
  }

  clear(): void {
    this.heat = 0
    this.unseen = 0
    for (const u of this.units) {
      for (const o of u.officers) this.group.remove(o.group)
      this.group.remove(u.car.group)
      u.car.dispose()
    }
    this.units = []
    this.spawnTimer = 2
  }

  step(dt: number, player: THREE.Vector3, playerCar: Car | undefined, onDamage: (amount: number) => void): void {
    const target = playerCar ? playerCar.group.position : player
    let anyVisible = false

    if (this.heat > 0) {
      for (const u of this.units) {
        const dist = u.car.group.position.distanceTo(target)
        if (!u.deployed && dist < 22) {
          u.deployed = true
          for (let i = 0; i < 2; i += 1) {
            const off = new THREE.Vector3((i === 0 ? -1 : 1) * 2, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), u.car.heading)
            const o = new Officer(u.car.group.position.clone().add(off))
            u.officers.push(o)
            this.group.add(o.group)
          }
        }
        if (u.deployed) {
          const carDist = u.car.group.position.distanceTo(target)
          if (carDist < P.range + 10 && this.visible(u.car.group.position.clone().setY(1.4), target)) anyVisible = true
        }
        for (const o of u.officers) {
          const visible = this.visible(o.position.clone().setY(o.position.y + 1.4), target)
          if (visible) anyVisible = true
          o.step(dt, target, visible, (from, to) => this.shoot(from, to, onDamage))
          if (!o.alive) this.combat.enemies // cops are separate; keep bodies
        }
      }

      this.spawnTimer -= dt
      const cap = Math.min(P.maxUnits, 1 + this.wanted * 2)
      if (this.units.length < cap && this.spawnTimer <= 0) {
        this.spawn(target)
        this.spawnTimer = P.spawnInterval
      }
    }

    if (anyVisible) {
      this.unseen = 0
    } else if (this.heat > 0) {
      this.unseen += dt
      if (this.unseen > P.loseSightTime) {
        this.heat = Math.max(0, this.heat - W.decayRate * dt * (1 + this.unseen * 0.05))
        if (this.heat <= 0) this.clear()
      }
    }

    for (const u of this.units) {
      if (u.deployed) continue
      const to = target.clone().sub(u.car.group.position)
      const d = to.length()
      if (d < 6) continue
      const want = Math.atan2(-to.x, -to.z)
      let diff = want - u.car.heading
      diff = Math.atan2(Math.sin(diff), Math.cos(diff))
      // Steer around walls: probe ahead and pick a side.
      const probe = u.car.group.position.clone().add(u.car.forward.multiplyScalar(7)).setY(1)
      const blocked = this.wallDistance(u.car.group.position.clone().setY(1), probe) < 6
      const steer = THREE.MathUtils.clamp(diff * 2.2, -1, 1) + (blocked ? Math.sign(diff || 1) * 0.8 : 0)
      u.car.step(dt, { throttle: d > 30 ? 1 : 0.55, steer: THREE.MathUtils.clamp(steer, -1, 1), brake: d < 10 ? 0.6 : 0 })
    }
  }

  private spawn(target: THREE.Vector3): void {
    let best: THREE.Vector3 | undefined
    let bestScore = Infinity
    for (const p of INTERSECTIONS) {
      const d = p.distanceTo(target)
      if (d < 70) continue
      const score = Math.abs(d - 110)
      if (score < bestScore) {
        bestScore = score
        best = p
      }
    }
    if (!best) return
    const heading = Math.atan2(-(target.x - best.x), -(target.z - best.z))
    const car = new Car(this.physics, this.city, 'police', '#1f1b26', best.clone(), heading)
    car.driver = 'police'
    this.group.add(car.group)
    this.units.push({ car, officers: [], deployed: false })
  }

  private shoot(from: THREE.Vector3, to: THREE.Vector3, onDamage: (amount: number) => void): void {
    const dir = to.clone().setY(to.y + 0.9).sub(from).normalize()
    const wall = this.wallDistance(from, from.clone().addScaledVector(dir, 60))
    if (wall < from.distanceTo(to) - 0.6) return
    if (Math.random() < 0.55) onDamage(P.damage)
  }

  private visible(from: THREE.Vector3, target: THREE.Vector3): boolean {
    const to = target.clone().setY(target.y + 1)
    const dist = from.distanceTo(to)
    if (dist > P.range + 14) return false
    return this.wallDistance(from, to) >= dist - 0.5
  }

  private wallDistance(from: THREE.Vector3, to: THREE.Vector3): number {
    const dir = to.clone().sub(from)
    const len = dir.length()
    if (len < 1e-4) return len
    dir.normalize()
    this.ray.origin = { x: from.x, y: from.y, z: from.z }
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z }
    const hit = this.physics.world.castRay(this.ray, len, true)
    return hit ? hit.timeOfImpact : len
  }
}
