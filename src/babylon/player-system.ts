import type { Mesh, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core'
import type { Input } from '../engine/input'

export type PlayerState = 'idle' | 'walk' | 'jog' | 'sprint' | 'crouch' | 'jump' | 'land' | 'turn' | 'backward' | 'strafe-left' | 'strafe-right' | 'aim' | 'fire' | 'reload'

type BonePose = { bone: { name: string; rotation: Vector3 }; base: Vector3 }

const B = window.BABYLON

const MODEL_URL = new URL('../../assets/models/gta7-protagonist-rio-image-rigged.glb', import.meta.url).href

export class BabylonPlayerSystem {
  readonly root: TransformNode
  readonly visual: TransformNode
  readonly position = new B.Vector3(0, 1.05, 20)
  readonly velocity = new B.Vector3()
  state: PlayerState = 'idle'
  health = 100
  ammo = 12
  reserveAmmo = 96
  weapon: 'pistol' | 'smg' = 'pistol'
  grounded = true
  aiming = false
  firing = false
  reloading = false
  yaw = Math.PI
  private readonly scene: Scene
  private readonly input: Input
  private skeletonPoses: BonePose[] = []
  private fallbackParts: Mesh[] = []
  private stateTime = 0
  private locomotionTime = 0
  private jumpTime = 0
  private reloadTime = 0
  private fireTime = 0
  private lastYaw = this.yaw

  constructor(scene: Scene, input: Input) {
    this.scene = scene
    this.input = input
    this.root = new B.TransformNode('gta7-player-root', scene)
    this.visual = new B.TransformNode('gta7-player-visual', scene)
    this.visual.parent = this.root
    void this.loadModel()
  }

  private async loadModel(): Promise<void> {
    try {
      const result = await B.SceneLoader.ImportMeshAsync('', MODEL_URL, '', this.scene)
      for (const mesh of result.meshes) {
        if (mesh.parent === null) mesh.parent = this.visual
        if (mesh instanceof B.Mesh) {
          mesh.isPickable = true
          mesh.receiveShadows = true
        }
      }
      for (const skeleton of result.skeletons) {
        for (const bone of skeleton.bones) {
          this.skeletonPoses.push({ bone, base: bone.rotation.clone() })
        }
      }
      for (const animationGroup of result.animationGroups) animationGroup.stop()
      this.visual.scaling.setAll(1.08)
    } catch (error) {
      console.warn('GTA-7 Babylon: GLB indisponível; usando fallback de testes.', error)
      this.buildFallback()
    }
  }

  private buildFallback(): void {
    const skin = this.material('player-skin', '#8a5a3b')
    const shirt = this.material('player-shirt', '#f2e6cf')
    const pants = this.material('player-pants', '#d94a4a')
    const torso = B.MeshBuilder.CreateBox('fallback-torso', { width: .62, height: .8, depth: .34 }, this.scene)
    torso.position.y = 1.35
    torso.material = shirt
    const head = B.MeshBuilder.CreateSphere('fallback-head', { diameter: .38, segments: 12 }, this.scene)
    head.position.y = 1.98
    head.material = skin
    const legL = B.MeshBuilder.CreateBox('fallback-leg-l', { width: .2, height: .9, depth: .22 }, this.scene)
    legL.position.set(-.17, .55, 0)
    legL.material = pants
    const legR = legL.clone('fallback-leg-r')!
    legR.position.x = .17
    const armL = B.MeshBuilder.CreateBox('fallback-arm-l', { width: .16, height: .72, depth: .18 }, this.scene)
    armL.position.set(-.42, 1.38, 0)
    armL.material = skin
    const armR = armL.clone('fallback-arm-r')!
    armR.position.x = .42
    this.fallbackParts = [torso, head, legL, legR, armL, armR]
    for (const part of this.fallbackParts) part.parent = this.visual
  }

  private material(name: string, color: string): StandardMaterial {
    const mat = new B.StandardMaterial(name, this.scene)
    mat.diffuseColor = B.Color3.FromHexString(color)
    mat.roughness = .78
    return mat
  }

  update(dt: number, cameraYaw: number): void {
    const move = this.input.move
    const crouch = this.input.held('crouch')
    const sprint = this.input.held('sprint') && !this.aiming && !crouch
    this.aiming = this.input.held('aim')
    if (this.input.consume('reload')) this.startReload()
    if (this.input.consume('weaponNext')) this.weapon = this.weapon === 'pistol' ? 'smg' : 'pistol'
    if (this.input.consume('jump') && this.grounded && !crouch) {
      this.velocity.y = 7
      this.grounded = false
      this.jumpTime = 0
      this.setState('jump')
    }
    if (!this.reloading && (this.input.consume('fire') || (this.input.held('fire') && this.weapon === 'smg'))) this.fire()

    const forward = new B.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw))
    const right = new B.Vector3(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw))
    const wish = right.scale(move.x).add(forward.scale(move.y))
    const magnitude = Math.min(1, wish.length())
    if (magnitude > .01) wish.normalize()
    const speed = crouch ? 1.8 : sprint ? 7.8 : this.aiming ? 2.8 : magnitude > .65 ? 4.8 : 3.2
    const target = wish.scale(speed * magnitude)
    const blend = 1 - Math.exp(-12 * dt)
    this.velocity.x += (target.x - this.velocity.x) * blend
    this.velocity.z += (target.z - this.velocity.z) * blend
    this.velocity.y -= 22 * dt
    if (this.grounded) this.velocity.y = Math.min(this.velocity.y, -1)
    this.position.addInPlace(this.velocity.scale(dt))
    if (this.position.y <= 1.05) {
      if (!this.grounded && this.velocity.y < -3) this.setState('land')
      this.position.y = 1.05
      this.velocity.y = 0
      this.grounded = true
    }
    this.position.x = Math.max(-19, Math.min(19, this.position.x))
    this.position.z = Math.max(-21, Math.min(25, this.position.z))

    if (magnitude > .01) {
      const desired = Math.atan2(-wish.x, -wish.z)
      this.yaw = dampAngle(this.yaw, this.aiming ? cameraYaw : desired, 14, dt)
    }
    this.root.position.copyFrom(this.position)
    this.root.rotation.y = this.yaw
    this.stateTime += dt
    this.locomotionTime += dt * (2 + Math.hypot(this.velocity.x, this.velocity.z) * 1.6)
    this.jumpTime += dt
    this.fireTime = Math.max(0, this.fireTime - dt)
    if (this.reloading) {
      this.reloadTime -= dt
      if (this.reloadTime <= 0) {
        const need = 12 - this.ammo
        const loaded = Math.min(need, this.reserveAmmo)
        this.ammo += loaded
        this.reserveAmmo -= loaded
        this.reloading = false
      }
    }
    this.chooseState(magnitude, crouch, sprint)
    this.animate()
  }

  private chooseState(magnitude: number, crouch: boolean, sprint: boolean): void {
    if (this.reloading) return this.setState('reload')
    if (!this.grounded) return this.setState('jump')
    if (this.fireTime > 0) return this.setState('fire')
    if (this.aiming) return this.setState('aim')
    if (crouch) return this.setState('crouch')
    if (magnitude < .05) return this.setState(Math.abs(this.yaw - this.lastYaw) > .04 ? 'turn' : 'idle')
    if (this.input.move.y < -.1) return this.setState('backward')
    if (Math.abs(this.input.move.x) > Math.abs(this.input.move.y)) return this.setState(this.input.move.x < 0 ? 'strafe-left' : 'strafe-right')
    return this.setState(sprint ? 'sprint' : magnitude > .65 ? 'jog' : 'walk')
  }

  private setState(next: PlayerState): void {
    if (next !== this.state) {
      this.state = next
      this.stateTime = 0
    }
    this.lastYaw = this.yaw
  }

  private animate(): void {
    const moving = ['walk', 'jog', 'sprint', 'backward', 'strafe-left', 'strafe-right'].includes(this.state)
    const stride = moving ? Math.min(1, Math.hypot(this.velocity.x, this.velocity.z) / 7) : 0
    const swing = Math.sin(this.locomotionTime) * stride
    const crouch = this.state === 'crouch'
    this.visual.scaling.y = crouch ? .72 : 1.08
    this.visual.position.y = crouch ? -.28 : 0
    if (this.fallbackParts.length) {
      this.fallbackParts[2].rotation.x = swing
      this.fallbackParts[3].rotation.x = -swing
      this.fallbackParts[4].rotation.x = -swing * .8
      this.fallbackParts[5].rotation.x = swing * .8
      if (this.state === 'jump') this.visual.rotation.z = Math.sin(this.jumpTime * 5) * .04
      else this.visual.rotation.z = 0
    }
    const pose = (fragment: string, x: number, z = 0): void => {
      for (const item of this.skeletonPoses) {
        if (item.bone.name.toLowerCase().includes(fragment)) item.bone.rotation.x = item.base.x + x
        if (z && item.bone.name.toLowerCase().includes(`${fragment}`)) item.bone.rotation.z = item.base.z + z
      }
    }
    pose('thigh', -swing)
    pose('upperleg', -swing)
    pose('calf', swing * .65)
    pose('upperarm', this.aiming ? -1.15 : swing * .5)
    pose('forearm', this.aiming ? -.25 : -swing * .3)
    pose('spine', this.aiming ? -.08 : 0)
    if (this.state === 'jump') pose('thigh', -.35)
    if (this.state === 'land') this.visual.scaling.y = .92
  }

  private startReload(): void {
    if (this.reloading || this.ammo >= 12 || this.reserveAmmo <= 0) return
    this.reloading = true
    this.reloadTime = 1.05
    this.setState('reload')
  }

  private fire(): void {
    if (this.reloading || this.ammo <= 0 || this.fireTime > 0) return
    this.ammo -= 1
    this.fireTime = this.weapon === 'smg' ? .1 : .3
    this.firing = true
    window.dispatchEvent(new CustomEvent('babylon:fire', { detail: { origin: this.position.clone(), yaw: this.yaw, weapon: this.weapon } }))
    window.setTimeout(() => { this.firing = false }, 90)
  }
}

function dampAngle(from: number, to: number, lambda: number, dt: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return from + delta * (1 - Math.exp(-lambda * dt))
}
