import type { ArcRotateCamera, Engine, Mesh, Scene, StandardMaterial, Vector3 } from '@babylonjs/core'
import type { Input } from '../engine/input'
import { BabylonPlayerSystem } from './player-system'

const B = window.BABYLON

export class BabylonRuntime {
  readonly engine: Engine
  readonly scene: Scene
  readonly player: BabylonPlayerSystem
  private readonly camera: ArcRotateCamera
  private readonly arena: Mesh[] = []
  private readonly targetDummies: Mesh[] = []
  private elapsed = 0
  private paused = true
  private readonly fireListener: (event: Event) => void

  constructor(canvas: HTMLCanvasElement, input: Input) {
    this.engine = new B.Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true, powerPreference: 'high-performance' })
    this.scene = new B.Scene(this.engine)
    this.scene.clearColor = new B.Color4(.035, .055, .07, 1)
    this.scene.collisionsEnabled = true
    new B.HemisphericLight('babylon-sky', new B.Vector3(0, 1, 0), this.scene).intensity = .8
    const sun = new B.DirectionalLight('babylon-sun', new B.Vector3(-.45, -1, .35), this.scene)
    sun.position = new B.Vector3(12, 24, -16)
    sun.intensity = 1.5
    this.buildArena()
    this.player = new BabylonPlayerSystem(this.scene, input)
    this.camera = new B.ArcRotateCamera('babylon-shoulder-camera', Math.PI, .95, 5.4, this.player.position.clone(), this.scene)
    this.camera.lowerRadiusLimit = 2.1
    this.camera.upperRadiusLimit = 7
    this.camera.lowerBetaLimit = .3
    this.camera.upperBetaLimit = 1.45
    this.camera.minZ = .05
    this.camera.fov = .95
    this.camera.attachControl(canvas, false)
    this.camera.inputs.clear()
    this.fireListener = event => this.onFire((event as CustomEvent<{ origin: Vector3; yaw: number; weapon: string }>).detail)
    window.addEventListener('babylon:fire', this.fireListener)
    window.addEventListener('resize', () => this.engine.resize())
    this.engine.runRenderLoop(() => this.scene.render())
  }

  start(): void {
    this.paused = false
    this.player.position.set(0, 1.05, 20)
    this.player.velocity.setAll(0)
  }

  pause(): void { this.paused = true }
  resume(): void { this.paused = false }

  step(dt: number): void {
    if (this.paused) return
    this.elapsed += dt
    this.player.update(dt, this.camera.alpha)
    this.resolveArenaCollision()
    const target = this.player.position.add(new B.Vector3(0, this.player.aiming ? 1.35 : 1.05, 0))
    const shoulder = this.player.aiming ? .7 : .35
    this.camera.target.copyFrom(target)
    this.camera.alpha = this.player.yaw + Math.PI + (this.player.aiming ? .16 : 0)
    this.camera.radius = this.player.aiming ? 2.75 : 5.4
    this.camera.target.addInPlace(new B.Vector3(Math.cos(this.player.yaw) * shoulder, 0, -Math.sin(this.player.yaw) * shoulder))
    this.camera.position = this.camera.position
    this.animateTargets()
  }

  dispose(): void {
    window.removeEventListener('babylon:fire', this.fireListener)
    this.engine.stopRenderLoop()
    this.scene.dispose()
    this.engine.dispose()
  }

  private buildArena(): void {
    const ground = B.MeshBuilder.CreateGround('test-ground', { width: 44, height: 52 }, this.scene)
    ground.material = this.material('ground-material', '#53635f')
    ground.checkCollisions = true
    this.arena.push(ground)
    const lane = B.MeshBuilder.CreateGround('test-lane', { width: 9, height: 42 }, this.scene)
    lane.position.z = 3
    lane.material = this.material('lane-material', '#242b31')
    for (const z of [-15, -5, 5, 15]) {
      const stripe = B.MeshBuilder.CreateBox(`lane-stripe-${z}`, { width: .22, height: .02, depth: 2.2 }, this.scene)
      stripe.position.set(0, .02, z)
      stripe.material = this.material('stripe-material', '#e7d28c')
    }
    for (const item of [
      [-9, 1.5, 8, 2.5, 3, 5], [9, 1.5, 4, 2.5, 3, 5], [-12, 2, -10, 3, 4, 3], [12, 2, -13, 3, 4, 3],
      [-6, 1, -19, 3, 2, 2], [7, 1, -20, 3, 2, 2],
    ]) {
      const [x, y, z, w, h, d] = item
      const box = B.MeshBuilder.CreateBox(`test-obstacle-${x}-${z}`, { width: w, height: h, depth: d }, this.scene)
      box.position.set(x, y, z)
      box.material = this.material('obstacle-material', '#9b6f54')
      box.checkCollisions = true
      this.arena.push(box)
    }
    for (const [x, z] of [[-3, -8], [3, -8], [-3, 0], [3, 0], [-3, 10], [3, 10]]) {
      const dummy = B.MeshBuilder.CreateCapsule(`target-dummy-${x}-${z}`, { height: 1.9, radius: .35 }, this.scene)
      dummy.position.set(x, .95, z)
      dummy.material = this.material('target-material', '#d94a6a')
      dummy.isPickable = true
      this.targetDummies.push(dummy)
    }
  }

  private resolveArenaCollision(): void {
    const p = this.player.position
    for (const obstacle of this.arena.slice(1)) {
      const min = obstacle.getBoundingInfo().boundingBox.minimumWorld
      const max = obstacle.getBoundingInfo().boundingBox.maximumWorld
      const inside = p.x > min.x - .42 && p.x < max.x + .42 && p.z > min.z - .42 && p.z < max.z + .42 && p.y < max.y + .9
      if (!inside) continue
      const dx = Math.min(Math.abs(p.x - min.x), Math.abs(max.x - p.x))
      const dz = Math.min(Math.abs(p.z - min.z), Math.abs(max.z - p.z))
      if (dx < dz) p.x = p.x < (min.x + max.x) / 2 ? min.x - .43 : max.x + .43
      else p.z = p.z < (min.z + max.z) / 2 ? min.z - .43 : max.z + .43
      this.player.velocity.x = 0
      this.player.velocity.z = 0
    }
  }

  private animateTargets(): void {
    for (const target of this.targetDummies) {
      target.rotation.y += .01
      target.position.y = .95 + Math.sin(this.elapsed * 2 + target.position.z) * .04
    }
  }

  private onFire(detail: { origin: Vector3; yaw: number; weapon: string }): void {
    const direction = new B.Vector3(-Math.sin(detail.yaw), .02, -Math.cos(detail.yaw)).normalize()
    const ray = new B.Ray(detail.origin.add(new B.Vector3(0, .95, 0)), direction, 36)
    const hit = this.scene.pickWithRay(ray, mesh => mesh.isPickable && mesh !== this.player.visual)
    const end = hit?.hit && hit.pickedPoint ? hit.pickedPoint : ray.origin.add(direction.scale(36))
    const tracer = B.MeshBuilder.CreateLines(`tracer-${this.elapsed}`, { points: [ray.origin, end] }, this.scene)
    tracer.color = detail.weapon === 'smg' ? new B.Color3(1, .3, .2) : new B.Color3(1, .85, .3)
    window.setTimeout(() => tracer.dispose(), 80)
    const flash = B.MeshBuilder.CreateSphere(`muzzle-${this.elapsed}`, { diameter: .22, segments: 8 }, this.scene)
    flash.position.copyFrom(ray.origin)
    flash.material = this.material('muzzle-material', '#ffd166')
    window.setTimeout(() => flash.dispose(), 70)
    if (hit?.pickedMesh && this.targetDummies.includes(hit.pickedMesh as Mesh)) {
      const material = hit.pickedMesh.material as StandardMaterial
      material.emissiveColor = new B.Color3(1, .05, .15)
      window.setTimeout(() => { material.emissiveColor = B.Color3.Black() }, 130)
    }
  }

  private material(name: string, hex: string): StandardMaterial {
    const material = new B.StandardMaterial(name, this.scene)
    material.diffuseColor = B.Color3.FromHexString(hex)
    material.roughness = .8
    return material
  }
}
