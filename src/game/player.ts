import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'

export type PlayerIntent = {
  moveX: number
  moveY: number
  sprint: boolean
  jumpPressed: boolean
  jumpHeld: boolean
  aim: boolean
}
export type PlayerEvent = { type: 'jump' } | { type: 'land'; impact: number } | { type: 'step' }

const P = CONFIG.player
const UP = new THREE.Vector3(0, 1, 0)

/**
 * Third-person character on Rapier's KinematicCharacterController. Owns game feel (acceleration,
 * coyote time, jump buffering, variable height) and a procedural low-poly body that animates
 * walk/run/aim/shoot without a skeleton.
 */
export class Player {
  readonly root = new THREE.Group()
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  readonly velocity = new THREE.Vector3()
  readonly model = new THREE.Group()
  grounded = false
  facing = Math.PI
  health = P.maxHealth
  aimBlend = 0
  recoil = 0
  private readonly controller: RAPIER.KinematicCharacterController
  private readonly shadow: THREE.Mesh
  private readonly importedModel?: THREE.Object3D
  private readonly importedBones: Array<{ bone: THREE.Bone; base: THREE.Euler }> = []
  private readonly limbs: { legL: THREE.Group; legR: THREE.Group; armL: THREE.Group; armR: THREE.Group; torso: THREE.Group; head: THREE.Group }
  private coyote = 0
  private jumpBuffer = 0
  private jumping = false
  private runCycle = 0
  private stepTimer = 0
  private sinceHurt = 99
  private invulnerable = 0

  constructor(private readonly physics: Physics, spawn: THREE.Vector3, imported?: THREE.Object3D) {
    const world = physics.world
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z))
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(P.halfHeight, P.radius).setFriction(0), this.body)
    this.controller = world.createCharacterController(0.02)
    this.controller.enableAutostep(0.42, 0.25, false)
    this.controller.enableSnapToGround(0.35)
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(52))
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(38))
    this.controller.setApplyImpulsesToDynamicBodies(true)

    this.root.position.copy(spawn)
    this.limbs = buildBody(this.model)
    this.model.position.y = -(P.halfHeight + P.radius)
    this.root.add(this.model)
    if (imported) {
      const bounds = new THREE.Box3().setFromObject(imported)
      const size = bounds.getSize(new THREE.Vector3())
      const height = Math.max(0.01, size.y)
      const scale = (P.halfHeight + P.radius) * 2 / height
      imported.scale.setScalar(scale)
      imported.position.y = -(P.halfHeight + P.radius) - bounds.min.y * scale
      imported.traverse(object => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true
          object.receiveShadow = true
        }
        if (object instanceof THREE.Bone) this.importedBones.push({ bone: object, base: object.rotation.clone() })
      })
      this.importedModel = imported
      this.importedModel.rotation.y = this.facing
      this.root.add(this.importedModel)
      this.model.visible = false
    }
    physics.bind(this.body, this.root)

    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(P.radius * 1.6, 20),
      new THREE.MeshBasicMaterial({ color: '#120b1a', transparent: true, opacity: 0.42, depthWrite: false }),
    )
    this.shadow.rotation.x = -Math.PI / 2
    this.shadow.renderOrder = 1
  }

  get shadowMesh(): THREE.Mesh {
    return this.shadow
  }

  get position(): THREE.Vector3 {
    const t = this.body.translation()
    return new THREE.Vector3(t.x, t.y, t.z)
  }

  get alive(): boolean {
    return this.health > 0
  }

  /** The capsule is disabled while riding in a car so it never blocks the vehicle controller. */
  setColliderEnabled(enabled: boolean): void {
    this.collider.setEnabled(enabled)
  }

  step(dt: number, intent: PlayerIntent, cameraYaw: number, events: PlayerEvent[]): void {
    this.sinceHurt += dt
    this.invulnerable = Math.max(0, this.invulnerable - dt)
    if (this.sinceHurt > P.regenDelay && this.health < P.maxHealth * P.regenCap) {
      this.health = Math.min(P.maxHealth * P.regenCap, this.health + P.regenRate * dt)
    }

    const forward = new THREE.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw))
    const right = new THREE.Vector3().crossVectors(forward, UP)
    const wish = new THREE.Vector3().addScaledVector(right, intent.moveX).addScaledVector(forward, intent.moveY)
    const wishLen = Math.min(1, wish.length())
    if (wishLen > 0.01) wish.normalize()

    this.coyote = this.grounded ? 0.12 : Math.max(0, this.coyote - dt)
    this.jumpBuffer = intent.jumpPressed ? 0.15 : Math.max(0, this.jumpBuffer - dt)

    const aimSpeed = intent.aim ? 2.9 : intent.sprint ? P.sprintSpeed : P.walkSpeed
    const speed = aimSpeed * wishLen
    const control = this.grounded ? 1 : P.airControl
    const target = wish.clone().multiplyScalar(speed)
    const horizontal = new THREE.Vector3(this.velocity.x, 0, this.velocity.z)
    horizontal.lerp(target, 1 - Math.exp(-(P.acceleration / 6) * control * dt))
    this.velocity.x = horizontal.x
    this.velocity.z = horizontal.z

    if (this.jumpBuffer > 0 && this.coyote > 0) {
      this.velocity.y = P.jumpSpeed
      this.jumping = true
      this.jumpBuffer = 0
      this.coyote = 0
      this.grounded = false
      events.push({ type: 'jump' })
    }
    const rising = this.velocity.y > 0
    const gravity = rising && this.jumping && !intent.jumpHeld ? P.lowJumpGravity : P.gravity
    this.velocity.y = Math.max(P.maxFall, this.velocity.y + gravity * dt)

    if (intent.aim) {
      this.facing = dampAngle(this.facing, cameraYaw, 18, dt)
    } else if (wishLen > 0.1) {
      this.facing = dampAngle(this.facing, Math.atan2(-wish.x, -wish.z), P.turnSpeed, dt)
    }

    const desired = this.velocity.clone().multiplyScalar(dt)
    this.controller.computeColliderMovement(this.collider, desired)
    const moved = this.controller.computedMovement()
    const wasGrounded = this.grounded
    this.grounded = this.controller.computedGrounded()
    if (this.velocity.y > 0 && moved.y < desired.y - 1e-3) this.velocity.y = 0
    if (this.grounded) {
      if (!wasGrounded && this.velocity.y < -7) events.push({ type: 'land', impact: Math.min(1, -this.velocity.y / 30) })
      if (this.velocity.y < 0) this.velocity.y = -1
      this.jumping = false
    }

    const cur = this.body.translation()
    this.body.setNextKinematicTranslation({ x: cur.x + moved.x, y: cur.y + moved.y, z: cur.z + moved.z })

    const planar = Math.hypot(this.velocity.x, this.velocity.z)
    if (this.grounded && planar > 1.5) {
      this.stepTimer += dt * planar
      if (this.stepTimer > 2.4) {
        this.stepTimer = 0
        events.push({ type: 'step' })
      }
    }
  }

  teleport(to: THREE.Vector3, yaw = this.facing): void {
    this.body.setTranslation(to, true)
    this.body.setNextKinematicTranslation(to)
    this.velocity.set(0, 0, 0)
    this.facing = yaw
    this.root.position.copy(to)
    this.physics.snap(this.body)
  }

  takeDamage(amount: number): boolean {
    if (this.invulnerable > 0) return false
    this.health = Math.max(0, this.health - amount)
    this.sinceHurt = 0
    this.invulnerable = 0.25
    return this.health <= 0
  }

  heal(amount: number): void {
    this.health = Math.min(P.maxHealth, this.health + amount)
  }

  reset(): void {
    this.health = P.maxHealth
    this.sinceHurt = 99
  }

  /** Visual-only animation; call once per rendered frame after `physics.sync()`. */
  animate(frameSeconds: number, time: number, moving: boolean): void {
    const speed = Math.hypot(this.velocity.x, this.velocity.z)
    const stride = Math.min(1, speed / 7)
    if (this.grounded && speed > 0.4) this.runCycle += frameSeconds * (6 + speed * 0.9)
    const swing = Math.sin(this.runCycle) * stride * 0.75
    this.model.rotation.y = this.facing
    if (this.importedModel) {
      this.importedModel.rotation.y = this.facing
      this.importedModel.visible = this.invulnerable <= 0 || Math.floor(time * 20) % 2 === 0
      const pose = (fragment: string, x: number, z = 0): void => {
        for (const item of this.importedBones) {
          if (!item.bone.name.toLowerCase().includes(fragment)) continue
          item.bone.rotation.x = item.base.x + x
          item.bone.rotation.z = item.base.z + z
        }
      }
      pose('thigh', -swing)
      pose('upperleg', -swing)
      pose('calf', swing * .65)
      pose('upperarm', this.aimBlend > .5 ? -1.15 : swing * .5)
      pose('forearm', this.aimBlend > .5 ? -.25 : -swing * .3)
      pose('spine', this.aimBlend > .5 ? -.08 : 0)
      if (!this.grounded) pose('thigh', -.35)
    }
    this.aimBlend = THREE.MathUtils.damp(this.aimBlend, moving && speed > 3 ? 0.25 : this.aimBlend > 0.5 ? 0.25 : 0, 10, frameSeconds)
    this.recoil = Math.max(0, this.recoil - frameSeconds * 6)
    const { legL, legR, armL, armR, torso, head } = this.limbs

    legL.rotation.x = swing
    legR.rotation.x = -swing
    armL.rotation.x = -swing * 0.8
    armR.rotation.x = swing * 0.8
    armL.rotation.z = 0.08
    armR.rotation.z = -0.08
    torso.position.y = 1.16 + Math.abs(Math.sin(this.runCycle * 2)) * 0.04 * stride
    torso.rotation.y = Math.sin(this.runCycle) * 0.08 * stride
    head.rotation.y = -torso.rotation.y * 0.5
    if (!this.grounded) {
      legL.rotation.x = -0.35
      legR.rotation.x = 0.35
      armL.rotation.z = 0.5
      armR.rotation.z = -0.5
    }
    // Aim pose: both arms forward, weapon held at chest height.
    const aim = this.aimBlend > 0.5 ? 1 : 0
    if (aim) {
      armR.rotation.x = -1.45 + this.recoil * 0.35
      armL.rotation.x = -1.2
      armR.rotation.z = 0
      armL.rotation.z = 0
      armL.rotation.y = 0.35
      torso.rotation.y = 0
      head.rotation.y = 0
    } else {
      armL.rotation.y = 0
    }
    this.model.position.y = -(P.halfHeight + P.radius) + (this.grounded ? 0 : 0.02)
    const visible = this.invulnerable <= 0 || Math.floor(time * 20) % 2 === 0
    this.model.visible = !this.importedModel && visible
    if (this.importedModel) this.importedModel.visible = visible
    void moving
  }
}

/** Builds the low-poly carioca body and returns its animated pivots. */
function buildBody(model: THREE.Group): { legL: THREE.Group; legR: THREE.Group; armL: THREE.Group; armR: THREE.Group; torso: THREE.Group; head: THREE.Group } {
  const skin = new THREE.MeshStandardMaterial({ color: '#8a5a3b', roughness: 0.75 })
  const shirt = new THREE.MeshStandardMaterial({ color: '#f2e6cf', roughness: 0.8 })
  const shorts = new THREE.MeshStandardMaterial({ color: '#d94a4a', roughness: 0.8 })
  const capMat = new THREE.MeshStandardMaterial({ color: '#2f6f5a', roughness: 0.8 })
  const dark = new THREE.MeshStandardMaterial({ color: '#1f1b26', roughness: 0.6 })
  const gold = new THREE.MeshStandardMaterial({ color: '#e8c15a', metalness: 0.6, roughness: 0.3 })

  const torso = new THREE.Group()
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.66, 0.34), shirt)
  chest.position.y = 0.0
  const belly = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.3, 0.32), shirt)
  belly.position.y = -0.44
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.28, 0.34), shorts)
  hips.position.y = -0.66
  const chain = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 6, 16), gold)
  chain.position.set(0, 0.22, -0.18)
  chain.rotation.x = Math.PI / 2
  torso.add(chest, belly, hips, chain)
  torso.position.y = 1.16
  torso.traverse(o => { o.castShadow = true })

  const head = new THREE.Group()
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.4, 0.36), skin)
  skull.position.y = 0.18
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.4), capMat)
  cap.position.y = 0.4
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.2), capMat)
  brim.position.set(0, 0.35, -0.28)
  const shades = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.04), dark)
  shades.position.set(0, 0.22, -0.19)
  head.add(skull, cap, brim, shades)
  head.position.y = 0.62
  head.traverse(o => { o.castShadow = true })

  const limb = (upper: THREE.Material, lower: THREE.Material, w: number, h: number) => {
    const g = new THREE.Group()
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.55, w), upper)
    top.position.y = -h * 0.28
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 0.5, w * 0.9), lower)
    bottom.position.y = -h * 0.75
    g.add(top, bottom)
    g.traverse(o => { o.castShadow = true })
    return g
  }

  const armL = limb(skin, skin, 0.17, 0.7)
  armL.position.set(-0.4, 1.42, 0)
  const armR = limb(skin, skin, 0.17, 0.7)
  armR.position.set(0.4, 1.42, 0)
  const legL = limb(shorts, skin, 0.2, 0.8)
  legL.position.set(-0.17, 0.86, 0)
  const legR = limb(shorts, skin, 0.2, 0.8)
  legR.position.set(0.17, 0.86, 0)

  // Flip-flops.
  for (const [g, x] of [[legL, -0.17], [legR, 0.17]] as const) {
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.4), dark)
    sole.position.set(0, -0.78, -0.06)
    g.add(sole)
    void x
  }

  // Pistol held in the right hand (hidden until aiming is handled by visibility of arms).
  const pistol = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.28), dark)
  pistol.position.set(0, -0.62, -0.16)
  armR.add(pistol)

  model.add(torso, head, armL, armR, legL, legR)
  return { legL, legR, armL, armR, torso, head }
}

function dampAngle(from: number, to: number, lambda: number, dt: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return from + delta * (1 - Math.exp(-lambda * dt))
}
