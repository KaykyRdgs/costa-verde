import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'
import type { Effects } from './fx'

export type WeaponId = 'pistol' | 'smg'
export type WeaponDef = { id: WeaponId; name: string; damage: number; rate: number; range: number }

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: { id: 'pistol', name: 'Pistola', damage: CONFIG.combat.pistolDamage, rate: CONFIG.combat.pistolRate, range: CONFIG.combat.pistolRange },
  smg: { id: 'smg', name: 'Metralhadora', damage: CONFIG.combat.smgDamage, rate: CONFIG.combat.smgRate, range: CONFIG.combat.smgRange },
}

export type HitResult = { enemy?: Enemy; point: THREE.Vector3; wall: boolean }

const E = CONFIG.combat

/** Gang member: idles at a spot, chases and shoots when alerted, dies with a simple fall. */
export class Enemy {
  readonly group = new THREE.Group()
  readonly position = new THREE.Vector3()
  health = E.enemyHealth
  alive = true
  alerted = false
  shootTimer = 0.6 + Math.random()
  private readonly body: THREE.Group
  private readonly legL: THREE.Mesh
  private readonly legR: THREE.Mesh
  private walk = 0
  private hitFlash = 0
  private readonly mats: THREE.MeshStandardMaterial[] = []

  constructor(at: THREE.Vector3, private readonly home: THREE.Vector3) {
    this.position.copy(at)
    const shirt = new THREE.MeshStandardMaterial({ color: '#1f1b26', roughness: 0.8 })
    const skin = new THREE.MeshStandardMaterial({ color: '#7a4a30', roughness: 0.8 })
    const pants = new THREE.MeshStandardMaterial({ color: '#3a3a44', roughness: 0.9 })
    this.mats.push(shirt, skin, pants)
    this.body = new THREE.Group()
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.66, 0.32), shirt)
    torso.position.y = 1.2
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.32), skin)
    head.position.y = 1.72
    const bandana = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), new THREE.MeshStandardMaterial({ color: '#d94a4a' }))
    bandana.position.y = 1.62
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.6, 0.16), skin)
    armL.position.set(-0.36, 1.2, 0)
    const armR = armL.clone()
    armR.position.x = 0.36
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.34), new THREE.MeshStandardMaterial({ color: '#101014', metalness: 0.5 }))
    gun.position.set(0.36, 1.05, -0.24)
    this.legL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.66, 0.22), pants)
    this.legL.position.set(-0.14, 0.5, 0)
    this.legR = this.legL.clone()
    this.legR.position.x = 0.14
    for (const m of [torso, head, bandana, armL, armR, gun, this.legL, this.legR]) {
      m.castShadow = true
      this.body.add(m)
    }
    this.group.add(this.body)
    this.group.position.copy(at)
  }

  step(dt: number, player: THREE.Vector3, visible: boolean, shoot: (from: THREE.Vector3, to: THREE.Vector3) => void): void {
    if (!this.alive) return
    this.hitFlash = Math.max(0, this.hitFlash - dt)
    const dist = this.position.distanceTo(player)
    if (!this.alerted && (dist < 22 || visible)) this.alerted = true

    if (this.alerted) {
      const dir = player.clone().sub(this.position).setY(0)
      const d = dir.length()
      if (d > 13) {
        dir.normalize()
        const step = Math.min(3.4 * dt, d - 12)
        this.position.addScaledVector(dir, step)
        this.walk += dt * 9
        this.group.rotation.y = Math.atan2(-dir.x, -dir.z)
      } else if (d < 6) {
        dir.normalize()
        this.position.addScaledVector(dir, -2.2 * dt)
      }
      this.shootTimer -= dt
      if (visible && d < E.enemyRange && this.shootTimer <= 0) {
        this.shootTimer = E.enemyRate * (0.8 + Math.random() * 0.4)
        shoot(this.position.clone().setY(this.position.y + 1.35), player)
      }
    } else {
      // Idle sway back toward the spawn point.
      const home = this.home.clone().sub(this.position)
      if (home.length() > 1) this.position.addScaledVector(home.normalize(), 1.2 * dt)
      this.walk += dt * 2
    }
    this.group.position.copy(this.position)
    const swing = this.alerted && dist > 13 ? Math.sin(this.walk) * 0.6 : 0
    this.legL.rotation.x = swing
    this.legR.rotation.x = -swing
    for (const m of this.mats) m.emissive.set(this.hitFlash > 0 ? '#ff3355' : '#000000')
  }

  hit(damage: number): boolean {
    if (!this.alive) return false
    this.health -= damage
    this.hitFlash = 0.12
    this.alerted = true
    if (this.health <= 0) {
      this.alive = false
      this.group.rotation.z = Math.PI / 2
      this.group.position.y += 0.25
      return true
    }
    return false
  }

  get dead(): boolean {
    return !this.alive
  }
}

type Tracer = { mesh: THREE.Mesh; life: number }

/** Hitscan combat, aim assist, tracers and enemy management. */
export class Combat {
  readonly group = new THREE.Group()
  readonly enemies: Enemy[] = []
  private readonly tracers: Tracer[] = []
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  private readonly flashGeo = new THREE.PlaneGeometry(0.5, 0.5)
  private readonly flashMat = new THREE.MeshBasicMaterial({ color: '#ffe9a8', transparent: true, toneMapped: false, depthWrite: false })

  constructor(private readonly physics: Physics, private readonly fx: Effects) {}

  addEnemy(at: THREE.Vector3): Enemy {
    const enemy = new Enemy(at, at)
    this.enemies.push(enemy)
    this.group.add(enemy.group)
    return enemy
  }

  clear(): void {
    for (const e of this.enemies) this.group.remove(e.group)
    this.enemies.length = 0
  }

  get aliveEnemies(): Enemy[] {
    return this.enemies.filter(e => e.alive)
  }

  /** Nearest enemy inside the aim-assist cone around `dir`. */
  assist(origin: THREE.Vector3, dir: THREE.Vector3): Enemy | undefined {
    let best: Enemy | undefined
    let bestScore = Infinity
    for (const e of this.enemies) {
      if (!e.alive) continue
      const to = e.position.clone().setY(e.position.y + 1.1).sub(origin)
      const dist = to.length()
      if (dist > E.aimAssistRange) continue
      const angle = to.normalize().angleTo(dir)
      if (angle < E.aimAssistAngle && angle < bestScore) {
        bestScore = angle
        best = e
      }
    }
    return best
  }

  /** Wall distance along a ray (buildings, ground, cars). */
  wallDistance(origin: THREE.Vector3, dir: THREE.Vector3, max: number): number {
    this.ray.origin = { x: origin.x, y: origin.y, z: origin.z }
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z }
    const hit = this.physics.world.castRay(this.ray, max, true)
    return hit ? hit.timeOfImpact : max
  }

  fire(origin: THREE.Vector3, dir: THREE.Vector3, weapon: WeaponDef, shooter: 'player' | 'enemy'): HitResult {
    const wall = this.wallDistance(origin, dir, weapon.range)
    let enemy: Enemy | undefined
    let bestT = wall
    for (const e of this.enemies) {
      if (!e.alive) continue
      const center = e.position.clone().setY(e.position.y + 1.05)
      const t = center.clone().sub(origin).dot(dir)
      if (t < 0 || t > bestT) continue
      const closest = origin.clone().addScaledVector(dir, t)
      if (closest.distanceTo(center) < 0.62) {
        bestT = t
        enemy = e
      }
    }
    const point = origin.clone().addScaledVector(dir, bestT)
    if (enemy) {
      enemy.hit(weapon.damage)
      this.fx.burst(point, '#ff4d6d', 10, 4)
    } else if (wall < weapon.range) {
      this.fx.burst(point, '#ffd166', 6, 3)
    }
    this.tracer(origin, point, shooter)
    return { enemy, point, wall: wall < weapon.range && !enemy }
  }

  private tracer(from: THREE.Vector3, to: THREE.Vector3, shooter: 'player' | 'enemy'): void {
    const len = from.distanceTo(to)
    if (len < 0.2) return
    const geo = new THREE.BoxGeometry(0.035, 0.035, len)
    const mat = new THREE.MeshBasicMaterial({ color: shooter === 'player' ? '#ffe9a8' : '#ff6a5c', transparent: true, opacity: 0.9, toneMapped: false })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.copy(from).add(to).multiplyScalar(0.5)
    mesh.lookAt(to)
    this.group.add(mesh)
    this.tracers.push({ mesh, life: 0.07 })
    const flash = new THREE.Mesh(this.flashGeo, this.flashMat)
    flash.position.copy(from)
    flash.lookAt(to)
    this.group.add(flash)
    this.tracers.push({ mesh: flash, life: 0.05 })
  }

  update(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i -= 1) {
      const t = this.tracers[i]
      t.life -= dt
      ;(t.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, t.life / 0.07)
      if (t.life <= 0) {
        this.group.remove(t.mesh)
        t.mesh.geometry.dispose()
        ;(t.mesh.material as THREE.Material).dispose()
        this.tracers.splice(i, 1)
      }
    }
  }
}
