import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'

export type CarKind = 'hatch' | 'sedan' | 'suv' | 'sport' | 'police'
export type CarControls = { throttle: number; steer: number; brake: number }
export type CarModel = {
  group: THREE.Group
  wheels: THREE.Mesh[]
  brakeLights: THREE.MeshStandardMaterial
  headlights: THREE.MeshStandardMaterial
  lightBar?: THREE.Mesh
}

const C = CONFIG.car

export function buildCarModel(kind: CarKind, color: string): CarModel {
  const group = new THREE.Group()
  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.24, metalness: 0.62, clearcoat: 0.72, clearcoatRoughness: 0.16 })
  const glass = new THREE.MeshPhysicalMaterial({ color: '#172735', roughness: 0.08, metalness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.08, transmission: 0.18, transparent: true, opacity: 0.92 })
  const rubber = new THREE.MeshStandardMaterial({ color: '#15121a', roughness: 0.9 })
  const chrome = new THREE.MeshStandardMaterial({ color: '#c9c9d1', roughness: 0.25, metalness: 0.8 })
  const brake = new THREE.MeshStandardMaterial({ color: '#5a1018', emissive: '#ff2030', emissiveIntensity: 0.6 })
  const head = new THREE.MeshStandardMaterial({ color: '#fff6d8', emissive: '#ffe9b0', emissiveIntensity: 1.2 })

  const spec = {
    hatch: { w: 1.75, h: 0.85, l: 3.9, cabin: 1.5, cabinH: 0.62, cabinZ: 0.15, clearance: 0.32 },
    sedan: { w: 1.85, h: 0.82, l: 4.6, cabin: 2.1, cabinH: 0.62, cabinZ: 0.1, clearance: 0.32 },
    suv: { w: 1.95, h: 1.0, l: 4.8, cabin: 2.5, cabinH: 0.8, cabinZ: 0.15, clearance: 0.42 },
    sport: { w: 1.9, h: 0.68, l: 4.5, cabin: 1.7, cabinH: 0.52, cabinZ: 0.35, clearance: 0.26 },
    police: { w: 1.85, h: 0.82, l: 4.7, cabin: 2.1, cabinH: 0.62, cabinZ: 0.1, clearance: 0.32 },
  }[kind]

  const body = new THREE.Mesh(new RoundedBoxGeometry(spec.w, spec.h, spec.l, 3, 0.12), paint)
  body.position.y = spec.clearance + spec.h / 2
  const cabin = new THREE.Mesh(new RoundedBoxGeometry(spec.w * 0.88, spec.cabinH, spec.cabin, 3, 0.1), glass)
  cabin.position.set(0, spec.clearance + spec.h + spec.cabinH / 2 - 0.02, spec.cabinZ)
  const hood = new THREE.Mesh(new RoundedBoxGeometry(spec.w * 0.96, 0.12, spec.l * 0.24, 2, 0.05), paint)
  hood.position.set(0, spec.clearance + spec.h + 0.03, -spec.l * 0.36)
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 1.02, 0.18, spec.l * 0.9), new THREE.MeshStandardMaterial({ color: '#1f1b26', roughness: 0.8 }))
  skirt.position.y = spec.clearance - 0.05

  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.98, 0.2, 0.2), chrome)
  bumperF.position.set(0, spec.clearance + 0.18, -spec.l / 2 - 0.02)
  const bumperB = bumperF.clone()
  bumperB.position.z = spec.l / 2 + 0.02

  const lampL = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.08), head)
  lampL.position.set(-spec.w * 0.32, spec.clearance + spec.h * 0.55, -spec.l / 2 - 0.06)
  const lampR = lampL.clone()
  lampR.position.x = spec.w * 0.32
  const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.08), brake)
  tailL.position.set(-spec.w * 0.32, spec.clearance + spec.h * 0.55, spec.l / 2 + 0.06)
  const tailR = tailL.clone()
  tailR.position.x = spec.w * 0.32

  group.add(body, cabin, hood, skirt, bumperF, bumperB, lampL, lampR, tailL, tailR)

  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 12)
  wheelGeo.rotateZ(Math.PI / 2)
  const wheels: THREE.Mesh[] = []
  const wheelZ = spec.l * 0.3
  for (const [x, z] of [[-spec.w / 2 - 0.02, -wheelZ], [spec.w / 2 + 0.02, -wheelZ], [-spec.w / 2 - 0.02, wheelZ], [spec.w / 2 + 0.02, wheelZ]] as const) {
    const wheel = new THREE.Mesh(wheelGeo, rubber)
    wheel.position.set(x, 0.36, z)
    wheel.castShadow = true
    wheels.push(wheel)
    group.add(wheel)
  }

  let lightBar: THREE.Mesh | undefined
  if (kind === 'police') {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 1.01, 0.28, spec.l * 0.55), new THREE.MeshStandardMaterial({ color: '#f2e6cf' }))
    stripe.position.set(0, spec.clearance + spec.h * 0.5, 0)
    group.add(stripe)
    lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 0.32), new THREE.MeshBasicMaterial({ color: '#ff2b4d', toneMapped: false }))
    lightBar.position.set(0, spec.clearance + spec.h + spec.cabinH + 0.08, 0.1)
    group.add(lightBar)
  }

  group.traverse(o => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true
      o.receiveShadow = true
    }
  })
  return { group, wheels, brakeLights: brake, headlights: head, lightBar }
}

/**
 * Arcade car on a kinematic box collider: throttle/steer/brake in, a sliding box out. Traffic,
 * police and the player's car all use this; only the input source differs.
 */
export class Car {
  readonly group = new THREE.Group()
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  readonly model: CarModel
  readonly kind: CarKind
  speed = 0
  heading = 0
  health = C.health
  wrecked = false
  driver: 'none' | 'player' | 'npc' | 'police' = 'none'
  /** False while the car sits in a traffic lane and should ignore its own collider. */
  private readonly controller: RAPIER.KinematicCharacterController
  private readonly size = new THREE.Vector3(1.9, 1.35, 4.3)
  private wheelSpin = 0
  private brakeGlow = 0.6
  private lastImpact = 0
  private smokeTimer = 0

  constructor(private readonly physics: Physics, readonly city: { onRoad(x: number, z: number): boolean }, kind: CarKind, color: string, at: THREE.Vector3, heading = 0) {
    this.kind = kind
    this.model = buildCarModel(kind, color)
    this.group.add(this.model.group)
    this.heading = heading
    this.group.position.copy(at)
    this.group.rotation.y = heading
    const world = physics.world
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + this.size.y / 2, at.z))
    this.collider = world.createCollider(RAPIER.ColliderDesc.cuboid(this.size.x / 2, this.size.y / 2, this.size.z / 2).setFriction(0.2), this.body)
    this.controller = world.createCharacterController(0.05)
    this.controller.enableAutostep(0.32, 0.2, false)
    this.controller.enableSnapToGround(0.4)
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(28))
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(30))
    this.controller.setApplyImpulsesToDynamicBodies(true)
    physics.bind(this.body, this.group)
  }

  get position(): THREE.Vector3 {
    return this.group.position.clone()
  }

  get forward(): THREE.Vector3 {
    return new THREE.Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading))
  }

  /** Distance from the car body to a point (for enter prompts). */
  distanceTo(p: THREE.Vector3): number {
    return this.position.distanceTo(p)
  }

  step(dt: number, controls: CarControls): void {
    const throttle = THREE.MathUtils.clamp(controls.throttle, -1, 1)
    const steer = THREE.MathUtils.clamp(controls.steer, -1, 1)
    const offroad = !this.city.onRoad(this.group.position.x, this.group.position.z)

    if (throttle > 0.02) {
      this.speed += C.acceleration * throttle * dt
    } else if (throttle < -0.02) {
      if (this.speed > 0.5) this.speed += C.brake * throttle * dt
      else this.speed += C.reverseAcceleration * throttle * dt
    }
    if (controls.brake > 0.5 && Math.abs(this.speed) > 0.5) this.speed -= Math.sign(this.speed) * C.brake * dt

    const drag = C.drag + (offroad ? C.offroadDrag * 0.15 : 0)
    this.speed -= this.speed * drag * dt
    if (Math.abs(this.speed) > 0.05) this.speed -= Math.sign(this.speed) * C.rollingResistance * dt
    const max = offroad ? C.maxSpeed * 0.45 : C.maxSpeed
    this.speed = THREE.MathUtils.clamp(this.speed, -C.maxReverse, max)
    if (Math.abs(this.speed) < 0.08) this.speed = 0

    const authority = THREE.MathUtils.clamp(Math.abs(this.speed) / 5, 0, 1) * (1 - C.steerFalloff * Math.min(1, Math.abs(this.speed) / C.maxSpeed))
    const turn = steer * C.steerRate * authority * Math.sign(this.speed) * dt
    this.heading += turn

    const forward = this.forward
    const desired = forward.multiplyScalar(this.speed * dt)
    this.controller.computeColliderMovement(this.collider, desired)
    const moved = this.controller.computedMovement()
    const movedLength = Math.hypot(moved.x, moved.y, moved.z)
    const blocked = desired.length() > 1e-3 && movedLength < desired.length() * 0.55
    if (blocked) {
      const impact = Math.abs(this.speed)
      if (impact > 7 && this.lastImpact <= 0) {
        this.lastImpact = 0.4
        this.damage(impact * 0.8)
      }
      this.speed *= 0.25
    }
    this.lastImpact = Math.max(0, this.lastImpact - dt)

    const t = this.body.translation()
    this.body.setNextKinematicTranslation({ x: t.x + moved.x, y: t.y + moved.y, z: t.z + moved.z })
    this.group.rotation.y = this.heading

    // Visual wheel spin and brake glow.
    this.wheelSpin += (this.speed * dt) / 0.36
    for (const [i, w] of this.model.wheels.entries()) {
      w.rotation.x = this.wheelSpin
      if (i < 2) w.rotation.y = steer * 0.42
    }
    this.brakeGlow = THREE.MathUtils.damp(this.brakeGlow, throttle < -0.05 || controls.brake > 0.5 ? 3.2 : 0.6, 8, dt)
    this.model.brakeLights.emissiveIntensity = this.brakeGlow
  }

  damage(amount: number): void {
    if (this.wrecked) return
    this.health = Math.max(0, this.health - amount)
    if (this.health <= 0) {
      this.wrecked = true
      this.model.group.traverse(o => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
          o.material.color.multiplyScalar(0.25)
          o.material.emissive.set('#1a0a08')
        }
      })
    }
  }

  /** Visual updates that do not depend on physics (light bar, smoke). */
  animate(dt: number, time: number): void {
    if (this.model.lightBar) {
      const on = Math.floor(time * 6) % 2 === 0
      const mat = this.model.lightBar.material as THREE.MeshBasicMaterial
      mat.color.set(on ? '#ff2b4d' : '#2b6bff')
    }
    if (this.wrecked) {
      this.smokeTimer -= dt
    }
  }

  dispose(): void {
    this.physics.removeBody(this.body)
  }
}
