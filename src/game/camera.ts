import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import { CONFIG } from './config'

const C = CONFIG.camera

export type CameraMode = 'foot' | 'aim' | 'car'

/**
 * Third-person orbit camera with three behaviours: free-look on foot, a tight over-the-shoulder
 * aim mode, and a pulled-back chase view that settles behind the car. The boom shortens when
 * geometry sits between the camera and the focus so the player never disappears.
 */
export class FollowCamera {
  readonly camera = new THREE.PerspectiveCamera(C.fov, 1, 0.08, 700)
  yaw = 0
  pitch = 0.34
  private distance: number = C.distance
  private readonly focus = new THREE.Vector3()
  private shake = 0
  private exclude: RAPIER.Collider | undefined
  private mode: CameraMode = 'foot'
  private manual = 0

  constructor(private readonly physics: Physics) {}

  setExclude(collider: RAPIER.Collider | undefined): void {
    this.exclude = collider
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount)
  }

  reset(target: THREE.Vector3, yaw = this.yaw): void {
    this.yaw = yaw
    this.focus.copy(target)
    this.distance = C.distance
    this.update(target, { x: 0, y: 0 }, 1, { mode: 'foot', snap: true })
  }

  /** Current aim ray from the camera centre (used for shooting and aim assist). */
  aimRay(): { origin: THREE.Vector3; dir: THREE.Vector3 } {
    const origin = this.camera.getWorldPosition(new THREE.Vector3())
    const dir = this.camera.getWorldDirection(new THREE.Vector3())
    return { origin, dir }
  }

  update(target: THREE.Vector3, look: { x: number; y: number }, frameSeconds: number, opts: { mode: CameraMode; snap?: boolean; followYaw?: number }): void {
    const modeChanged = opts.mode !== this.mode
    this.mode = opts.mode
    if (Math.abs(look.x) + Math.abs(look.y) > 0.0005) this.manual = 1.2
    this.manual = Math.max(0, this.manual - frameSeconds)

    this.yaw -= look.x
    this.pitch = THREE.MathUtils.clamp(this.pitch + look.y, C.minPitch, C.maxPitch)

    if (opts.mode === 'car' && opts.followYaw !== undefined && this.manual <= 0) {
      let delta = opts.followYaw - this.yaw
      delta = Math.atan2(Math.sin(delta), Math.cos(delta))
      this.yaw += delta * (1 - Math.exp(-3.2 * frameSeconds))
    }

    const fov = opts.mode === 'aim' ? C.aimFov : C.fov
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, fov, 12, frameSeconds)
      this.camera.updateProjectionMatrix()
    }

    const height = opts.mode === 'car' ? 1.7 : opts.mode === 'aim' ? 1.55 : C.height * 0.62
    const aim = target.clone().add(new THREE.Vector3(0, height, 0))
    if (opts.mode === 'aim') {
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
      aim.addScaledVector(right, 0.55)
    }
    if (opts.snap || modeChanged) this.focus.copy(aim)
    else {
      const k = 1 - Math.exp(-C.follow * frameSeconds)
      const kv = 1 - Math.exp(-C.follow * (opts.mode === 'car' ? 0.4 : 0.7) * frameSeconds)
      this.focus.x += (aim.x - this.focus.x) * k
      this.focus.z += (aim.z - this.focus.z) * k
      this.focus.y += (aim.y - this.focus.y) * kv
    }

    const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch))
    const wanted = opts.mode === 'aim' ? C.aimDistance : opts.mode === 'car' ? C.vehicleDistance : C.distance
    let distance = wanted
    const hit = this.physics.world.castRay(new RAPIER.Ray(this.focus, dir), wanted + 0.4, true, undefined, undefined, this.exclude)
    if (hit) distance = Math.max(0.9, hit.timeOfImpact - 0.35)
    this.distance = distance < this.distance || opts.snap ? distance : THREE.MathUtils.damp(this.distance, distance, 5, frameSeconds)

    this.camera.position.copy(this.focus).addScaledVector(dir, this.distance)
    this.camera.lookAt(this.focus)
    if (this.shake > 0) {
      const s = this.shake * this.shake * 0.3
      this.camera.position.add(new THREE.Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s))
    }
    this.shake = Math.max(0, this.shake - frameSeconds * 2.2)
  }
}
