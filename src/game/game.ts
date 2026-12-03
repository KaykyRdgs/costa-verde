import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import type { Input } from '../engine/input'
import { Physics, RAPIER } from '../engine/physics'
import type { Renderer } from '../engine/renderer'
import { FollowCamera, type CameraMode } from './camera'
import { City, type LandmarkId, type Rect } from './city'
import { Combat, WEAPONS, type Enemy, type WeaponId } from './combat'
import { CONFIG } from './config'
import { Effects } from './fx'
import { MISSIONS as MISSION_DEFS, MissionRunner, type MissionEvent } from './missions'
import { Player, type PlayerEvent } from './player'
import { Police } from './police'
import { completeMission, deathLoss, spend, type MissionId, type MissionStatus, type Progress } from './rules'
import { Traffic } from './traffic'
import { Car } from './vehicles'
import { World } from './world'

export type Mode = 'attract' | 'playing' | 'paused'
export type ShopItem = 'medkit' | 'smg' | 'ammo' | 'bribe'

export type SaveGame = { money: number; missions: Record<MissionId, MissionStatus>; smgOwned: boolean; ammo: number }

export type HudState = {
  money: number
  wanted: number
  health: number
  weapon: string
  ammo: number | null
  mission: { title: string; objective: string; distance: number; timeLeft: number } | null
  inCar: boolean
  carHealth: number
  speed: number
  prompt: string | null
  phone: boolean
  shop: boolean
}

export type MapState = {
  player: { x: number; z: number; heading: number }
  car: { x: number; z: number } | null
  target: { x: number; z: number } | null
  cops: { x: number; z: number }[]
  wanted: number
}

export type GameHooks = {
  toast(text: string, kind?: 'money' | 'info' | 'bad'): void
  prompt(text: string | null): void
  phone(open: boolean): void
  shop(open: boolean): void
  result(kind: 'complete' | 'fail', title: string, detail: string, reward: number): void
  wasted(): void
  save(data: SaveGame): void
}

export type GameAssets = { player?: THREE.Object3D }

const HIDEOUT = new THREE.Vector3(-8, 1.1, 52)

/**
 * One playable session: owns the city, player, cars, police, combat and mission runner, and
 * translates simulation events into audio, effects and UI hooks. `main.ts` drives it from the
 * fixed-step loop; the UI never reaches inside.
 */
export class Game {
  mode: Mode = 'attract'
  reducedMotion = false
  progress: Progress
  weapon: WeaponId = 'pistol'
  inCar: Car | null = null
  phoneOpen = false
  shopOpen = false
  private readonly physics: Physics
  private readonly world: World
  private readonly city: City
  private readonly player: Player
  private readonly cam: FollowCamera
  private readonly traffic: Traffic
  private readonly police: Police
  private readonly combat: Combat
  private readonly missions = new MissionRunner()
  private readonly fx = new Effects()
  private readonly cars: Car[] = []
  private readonly targetCar: Car
  private readonly marker: THREE.Group
  private readonly markerRing: THREE.Mesh
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })
  private fireCooldown = 0
  private crimeCooldown = 0
  private prompt: string | null = null
  private deadTimer = 0
  private bustedTimer = 0
  private time = 0
  private objective: { title: string; text: string; target: THREE.Vector3 | null; timeLeft: number } | null = null

  constructor(
    private readonly renderer: Renderer,
    private readonly input: Input,
    private readonly audio: Audio,
    private readonly hooks: GameHooks,
    saved: SaveGame,
    assets: GameAssets = {},
  ) {
    this.progress = { money: saved.money, missions: saved.missions, smgOwned: saved.smgOwned, ammo: saved.ammo }
    this.physics = new Physics(-24)
    this.world = new World(this.physics, renderer.shadowMapSize)
    this.city = this.world.city
    this.player = new Player(this.physics, this.city.spawn, assets.player)
    this.cam = new FollowCamera(this.physics)
    this.cam.setExclude(this.player.collider)
    this.traffic = new Traffic(this.physics, this.city)
    this.combat = new Combat(this.physics, this.fx)
    this.police = new Police(this.physics, this.city, this.combat)

    for (const spot of this.city.parkings.slice(0, 9)) {
      const kind = (['hatch', 'sedan', 'suv'] as const)[this.cars.length % 3]
      const color = ['#4df2ff', '#d94a4a', '#ffd166', '#f2e6cf', '#2f6f5a'][this.cars.length % 5]
      const car = new Car(this.physics, this.city, kind, color, new THREE.Vector3(spot.x, 0, spot.z), spot.angle)
      this.cars.push(car)
      this.world.scene.add(car.group)
    }
    const g = this.city.landmarks.garage
    this.targetCar = new Car(this.physics, this.city, 'sport', '#ff4d8d', new THREE.Vector3(g.x, 0, g.z), Math.PI / 2)
    this.world.scene.add(this.targetCar.group)

    this.marker = buildMarker()
    this.markerRing = this.marker.children[0] as THREE.Mesh
    this.marker.visible = false

    this.world.scene.add(
      this.player.root,
      this.player.shadowMesh,
      this.traffic.group,
      this.combat.group,
      this.police.group,
      this.fx.mesh,
      this.marker,
    )
    this.cam.reset(this.city.spawn, 0)
  }

  get camera(): THREE.PerspectiveCamera {
    return this.cam.camera
  }

  get scene(): THREE.Scene {
    return this.world.scene
  }

  start(): void {
    this.mode = 'playing'
    this.player.reset()
    // Face inland on mobile so the promenade kiosk is behind the camera.
    this.player.teleport(HIDEOUT, 0)
    this.progress.money = Math.max(0, this.progress.money)
    this.input.endFrame()
    this.input.takeLook()
    this.cam.reset(HIDEOUT, 0)
    this.audio.startMusic()
  }

  pause(): void {
    if (this.mode === 'playing') this.mode = 'paused'
  }

  resume(): void {
    if (this.mode !== 'paused') return
    this.mode = 'playing'
    this.phoneOpen = false
    this.shopOpen = false
    this.input.endFrame()
    this.input.takeLook()
  }

  toTitle(): void {
    this.mode = 'attract'
    this.hooks.prompt(null)
  }

  setQuality(quality: 'low' | 'medium' | 'high'): void {
    this.renderer.applyQuality(quality)
    const size = this.renderer.shadowMapSize
    const shadow = this.world.sun.shadow
    shadow.map?.dispose()
    shadow.map = null
    shadow.mapSize.set(size, size)
    this.world.scene.traverse(obj => {
      const material = (obj as THREE.Mesh).material
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true
    })
  }

  // ─── simulation ────────────────────────────────────────────────────────

  step(dt: number): void {
    this.time += dt
    const playing = this.mode === 'playing'
    const enterPressed = this.input.consume('enter')
    const jumpPressed = this.input.consume('jump')
    const firePressed = this.input.consume('fire')
    const phonePressed = this.input.consume('phone')
    const weapon1 = this.input.consume('weapon1')
    const weapon2 = this.input.consume('weapon2')
    const aim = playing && this.input.held('aim')

    if (phonePressed) {
      if (this.phoneOpen) this.closeOverlay()
      else if (playing) this.togglePhone()
      return
    }
    if (this.deadTimer > 0) {
      this.deadTimer -= dt
      this.physics.step(dt)
      if (this.deadTimer <= 0) this.respawn()
      return
    }
    if (this.bustedTimer > 0) {
      this.bustedTimer -= dt
      this.physics.step(dt)
      if (this.bustedTimer <= 0) this.respawn()
      return
    }

    this.fireCooldown = Math.max(0, this.fireCooldown - dt)
    this.crimeCooldown = Math.max(0, this.crimeCooldown - dt)

    if (playing) {
      if (this.inCar) this.stepCar(dt, jumpPressed)
      else this.stepPlayer(dt, jumpPressed, aim)
      if (weapon1) this.weapon = 'pistol'
      if (weapon2 && this.progress.smgOwned) this.weapon = 'smg'
      if (!this.inCar && (firePressed || (this.input.held('fire') && this.weapon === 'smg'))) this.shoot(aim)
      if (enterPressed) this.interact()
    }

    this.traffic.step(dt, this.player.position, this.inCar ?? undefined)
    this.stepEnemies(dt)
    this.police.step(dt, this.player.position, this.inCar ?? undefined, amount => this.hurtPlayer(amount))
    this.combat.update(dt)
    if (playing) this.stepMission(dt)
    this.physics.step(dt)

    if (playing && this.inCar?.wrecked) {
      this.hurtPlayer(200, true)
    }
    if (playing && this.police.wanted > 0 && !this.inCar) {
      const close = this.police.group.children.some(o => o.position.distanceTo(this.player.position) < 3.2)
      this.bustedTimer = close ? this.bustedTimer + dt : 0
      if (this.bustedTimer > 3) this.busted()
    }
    if (playing && this.player.health <= 0) this.wasted()
    this.updateMarker()
  }

  private stepPlayer(dt: number, jumpPressed: boolean, aim: boolean): void {
    const events: PlayerEvent[] = []
    this.player.step(
      dt,
      {
        moveX: this.input.move.x,
        moveY: this.input.move.y,
        sprint: this.input.held('sprint'),
        jumpPressed,
        jumpHeld: this.input.held('jump'),
        aim,
      },
      this.cam.yaw,
      events,
    )
    for (const e of events) {
      if (e.type === 'jump') this.audio.play('jump')
      if (e.type === 'land' && (e.impact ?? 0) > 0.4) this.audio.play('land')
    }
  }

  private stepCar(dt: number, jumpPressed: boolean): void {
    const car = this.inCar!
    const throttle = this.input.move.y
    const steer = -this.input.move.x
    car.step(dt, { throttle, steer, brake: jumpPressed ? 1 : 0 })
    if (Math.abs(car.speed) > 0.5) this.player.teleport(car.group.position.clone().setY(car.group.position.y + 0.4), car.heading)
  }

  private stepEnemies(dt: number): void {
    const target = this.inCar ? this.inCar.group.position : this.player.position
    for (const enemy of this.combat.enemies) {
      if (!enemy.alive) continue
      const eye = enemy.position.clone().setY(enemy.position.y + 1.35)
      const visible = this.canSee(eye, target)
      enemy.step(dt, target, visible, (from, to) => this.enemyShoot(from, to, enemy))
    }
  }

  private stepMission(dt: number): void {
    if (!this.missions.active) {
      this.objective = null
      return
    }
    const ctx = {
      player: this.player.position,
      inCar: !!this.inCar,
      inTargetCar: this.inCar === this.targetCar,
      targetCarHealth: this.targetCar.health,
      wanted: this.police.wanted,
      enemiesAlive: this.combat.aliveEnemies.length,
    }
    const events = this.missions.update(dt, ctx, this.city)
    const a = this.missions.active
    if (a) {
      const step = a.def.steps[a.stage]
      const target = this.missions.target(this.city)
      this.objective = { title: a.def.title, text: step.text, target, timeLeft: a.timeLeft }
    }
    for (const e of events) this.onMissionEvent(e)
  }

  private onMissionEvent(e: MissionEvent): void {
    switch (e.type) {
      case 'stage':
        this.hooks.toast(e.text, 'info')
        this.audio.play('ui')
        break
      case 'ambush':
        for (let i = 0; i < e.count; i += 1) {
          const a = (i / e.count) * Math.PI * 2
          const at = e.at.clone().add(new THREE.Vector3(Math.cos(a) * 6, 0, Math.sin(a) * 6))
          this.combat.addEnemy(at)
        }
        this.hooks.toast('Emboscada!', 'bad')
        break
      case 'wanted':
        this.police.crime(e.amount)
        break
      case 'complete': {
        const title = this.missions.active?.def.title ?? ''
        this.progress = completeMission(this.progress, e.id, e.reward)
        this.objective = null
        this.hooks.result('complete', title, 'Missão cumprida.', e.reward)
        this.hooks.save(this.saveData())
        this.audio.play('win')
        break
      }
      case 'fail':
        this.objective = null
        this.hooks.result('fail', '', e.reason === 'time' ? 'O tempo acabou.' : e.reason === 'car' ? 'Você detonou o carro.' : 'Missão abandonada.', 0)
        this.audio.play('lose')
        break
    }
  }

  // ─── actions ───────────────────────────────────────────────────────────

  private interact(): void {
    const pos = this.player.position
    if (this.inCar) {
      this.exitCar()
      return
    }
    if (pos.distanceTo(new THREE.Vector3(this.city.landmarks.boca.x, pos.y, this.city.landmarks.boca.z)) < 4.5) {
      this.openShop()
      return
    }
    if (pos.distanceTo(new THREE.Vector3(this.city.landmarks.workshop.x, pos.y, this.city.landmarks.workshop.z)) < 5.5) {
      this.useWorkshop()
      return
    }
    const car = this.nearestCar(4)
    if (car) this.enterCar(car)
  }

  enterCar(car: Car): void {
    if (car.wrecked) {
      this.hooks.toast('Esse carro virou sucata.', 'bad')
      return
    }
    if (car.driver === 'npc') {
      this.traffic.remove(car)
      this.police.crime(CONFIG.wanted.carjackHeat)
      this.hooks.toast('Carro roubado. A cidade não perdoa.', 'bad')
    }
    car.driver = 'player'
    car.speed = 0
    this.inCar = car
    this.player.setColliderEnabled(false)
    this.cam.setExclude(car.collider)
    this.cam.reset(car.group.position.clone().setY(1.4), car.heading)
    this.player.root.visible = false
    this.player.shadowMesh.visible = false
    this.hooks.prompt('F — Sair do carro')
    this.audio.play('ui')
  }

  private exitCar(): void {
    const car = this.inCar!
    const right = new THREE.Vector3(Math.cos(car.heading), 0, -Math.sin(car.heading))
    const spot = car.group.position.clone().addScaledVector(right, 2.1)
    spot.y = 1.1
    this.player.teleport(spot, car.heading)
    car.driver = 'none'
    car.speed = 0
    this.inCar = null
    this.player.setColliderEnabled(true)
    this.cam.setExclude(this.player.collider)
    this.cam.reset(spot, car.heading)
    this.player.root.visible = true
    this.player.shadowMesh.visible = true
    this.hooks.prompt(null)
  }

  private nearestCar(max: number): Car | undefined {
    const pos = this.player.position
    let best: Car | undefined
    let bestD = max
    for (const car of [...this.cars, this.targetCar, ...this.traffic.cars.map(c => c.car)]) {
      if (car === this.inCar) continue
      const d = car.group.position.distanceTo(pos)
      if (d < bestD) {
        bestD = d
        best = car
      }
    }
    return best
  }

  private shoot(aim: boolean): void {
    if (this.fireCooldown > 0 || !this.player.alive) return
    const weapon = WEAPONS[this.weapon]
    if (weapon.id === 'smg') {
      if (this.progress.ammo <= 0) {
        this.hooks.toast('Sem bala. Compra munição na Boca.', 'bad')
        this.weapon = 'pistol'
        return
      }
      this.progress.ammo -= 1
    }
    this.fireCooldown = weapon.rate
    const { origin: camOrigin, dir: camDir } = this.cam.aimRay()
    const enemy = this.combat.assist(camOrigin, camDir)
    const dir = enemy ? enemy.position.clone().setY(enemy.position.y + 1.05).sub(camOrigin).normalize() : camDir
    const muzzle = this.player.position.clone().setY(this.player.position.y + 1.35).addScaledVector(dir, 0.5)
    const hit = this.combat.fire(muzzle, dir, weapon, 'player')
    if (hit.enemy && hit.enemy.dead) {
      this.progress.money += 150
      this.hooks.toast('+R$ 150', 'money')
    }
    this.fx.burst(muzzle, '#ffe9a8', 5, 2.2)
    this.cam.addShake(weapon.id === 'smg' ? 0.16 : 0.28)
    this.audio.play('dash')
    for (const ped of this.traffic.peds) if (ped.position.distanceTo(this.player.position) < 20) ped.panic(this.player.position)
    if (this.crimeCooldown <= 0) {
      this.police.crime(CONFIG.wanted.shotHeat * 0.6)
      this.crimeCooldown = 2
    }
    if (aim) this.player.recoil = 1
    // Pedestrians in the line of fire go down.
    const ped = this.traffic.pedAt(hit.point, 1.1)
    if (ped && !hit.enemy) {
      ped.kill()
      this.police.crime(CONFIG.wanted.killHeat)
      this.cam.addShake(0.3)
    }
  }

  private enemyShoot(from: THREE.Vector3, to: THREE.Vector3, enemy: Enemy): void {
    if (Math.random() < 0.35) return
    const dir = to.clone().setY(to.y + 1).sub(from).normalize()
    this.combat.fire(from, dir, { id: 'pistol', name: '', damage: 0, rate: 0, range: 40 }, 'enemy')
    if (Math.random() < 0.5) this.hurtPlayer(CONFIG.combat.enemyDamage)
    void enemy
  }

  private hurtPlayer(amount: number, force = false): void {
    if (!force && this.inCar) {
      this.inCar.damage(amount * 1.4)
      return
    }
    const dead = this.player.takeDamage(amount)
    this.cam.addShake(0.4)
    this.audio.play('hurt')
    if (dead) this.wasted()
  }

  private wasted(): void {
    if (this.deadTimer > 0) return
    const loss = deathLoss(this.progress.money, CONFIG.economy.deathLoss)
    this.progress.money = Math.max(0, this.progress.money - loss)
    this.deadTimer = 2.8
    this.missions.cancel()
    this.objective = null
    this.combat.clear()
    this.police.clear()
    if (this.inCar) this.inCar.driver = 'none'
    this.inCar = null
    this.hooks.wasted()
    this.audio.play('lose')
    this.hooks.save(this.saveData())
  }

  private busted(): void {
    if (this.bustedTimer <= 0) return
    this.bustedTimer = -1
    this.deadTimer = 2.8
    this.missions.cancel()
    this.objective = null
    this.police.clear()
    this.combat.clear()
    if (this.inCar) this.inCar.driver = 'none'
    this.inCar = null
    this.hooks.toast('A polícia te pegou.', 'bad')
    this.hooks.wasted()
    this.audio.play('lose')
    this.hooks.save(this.saveData())
  }

  private respawn(): void {
    this.player.reset()
    this.player.teleport(HIDEOUT, 0)
    this.player.setColliderEnabled(true)
    this.player.root.visible = true
    this.player.shadowMesh.visible = true
    this.cam.setExclude(this.player.collider)
    this.cam.reset(HIDEOUT, 0)
    this.bustedTimer = 0
  }

  private useWorkshop(): void {
    if (this.police.wanted > 0) {
      const cost = CONFIG.economy.bribeCost
      const paid = spend(this.progress, cost)
      if (paid) {
        this.progress = paid
        this.police.clear()
        this.hooks.toast('Suborno pago. A ficha está limpa.', 'money')
        this.hooks.save(this.saveData())
      } else {
        this.hooks.toast('Falta dinheiro pro suborno.', 'bad')
      }
      return
    }
    this.player.heal(40)
    this.hooks.toast('Oficina do Nando: saúde recuperada.', 'info')
  }

  private togglePhone(): void {
    this.phoneOpen = !this.phoneOpen
    if (this.phoneOpen) this.pause()
    this.hooks.phone(this.phoneOpen)
    this.audio.play('ui')
  }

  private openShop(): void {
    this.shopOpen = true
    this.pause()
    this.hooks.shop(true)
    this.audio.play('ui')
  }

  closeOverlay(): void {
    this.phoneOpen = false
    this.shopOpen = false
    this.hooks.phone(false)
    this.hooks.shop(false)
    this.resume()
  }

  buy(item: ShopItem): boolean {
    const cost = item === 'medkit' ? CONFIG.economy.medkitCost : item === 'smg' ? CONFIG.economy.smgCost : item === 'ammo' ? CONFIG.economy.smgAmmoCost : CONFIG.economy.bribeCost
    if (item === 'smg' && this.progress.smgOwned) return false
    if (item === 'bribe' && this.police.wanted === 0) return false
    const paid = spend(this.progress, cost)
    if (!paid) return false
    this.progress = paid
    if (item === 'medkit') this.player.heal(60)
    if (item === 'smg') {
      this.progress.smgOwned = true
      this.progress.ammo += 60
      this.weapon = 'smg'
    }
    if (item === 'ammo') this.progress.ammo += 90
    if (item === 'bribe') this.police.clear()
    this.hooks.save(this.saveData())
    this.audio.play('pickup')
    return true
  }

  startMission(id: MissionId): boolean {
    const events = this.missions.start(id, this.progress)
    if (events.length === 0) return false
    this.closeOverlay()
    for (const e of events) this.onMissionEvent(e)
    return true
  }

  // ─── rendering ─────────────────────────────────────────────────────────

  render(alpha: number, frameSeconds: number): void {
    this.physics.sync(alpha)
    const target = this.inCar ? this.inCar.group.position : this.player.position
    if (this.mode === 'attract') {
      const t = this.time * 0.05 + 0.6
      const cam = this.cam.camera
      cam.position.set(Math.sin(t) * 120, 55 + Math.sin(this.time * 0.15) * 6, 40 + Math.cos(t) * 120)
      cam.lookAt(0, 6, -10)
    } else {
      const look = this.mode === 'playing' ? this.input.takeLook() : { x: 0, y: 0 }
      const mode: CameraMode = this.inCar ? 'car' : this.input.held('aim') ? 'aim' : 'foot'
      this.cam.update(target, look, frameSeconds, { mode, followYaw: this.inCar?.heading })
    }
    this.player.animate(frameSeconds, this.time, this.player.grounded)
    this.traffic.animate(this.time)
    this.fx.update(frameSeconds)
    this.world.update(target)
    this.updatePrompt()
    this.renderer.render(this.world.scene, this.cam.camera)
  }

  private updateMarker(): void {
    const t = this.objective?.target
    this.marker.visible = !!t
    if (!t) return
    this.marker.position.set(t.x, t.y + 0.1, t.z)
    const pulse = 1 + Math.sin(this.time * 4) * 0.12
    this.markerRing.scale.setScalar(pulse)
    this.marker.rotation.y = this.time * 0.8
  }

  private updatePrompt(): void {
    if (this.mode !== 'playing') return
    let text: string | null = null
    if (this.inCar) text = 'F — Sair do carro'
    else {
      const pos = this.player.position
      if (pos.distanceTo(new THREE.Vector3(this.city.landmarks.boca.x, pos.y, this.city.landmarks.boca.z)) < 4.5) text = 'F — Loja da Boca'
      else if (pos.distanceTo(new THREE.Vector3(this.city.landmarks.workshop.x, pos.y, this.city.landmarks.workshop.z)) < 5.5) text = 'F — Oficina'
      else if (this.nearestCar(4)) text = 'F — Entrar no carro'
    }
    if (text !== this.prompt) {
      this.prompt = text
      this.hooks.prompt(text)
    }
  }

  hud(): HudState {
    const a = this.missions.active
    return {
      money: this.progress.money,
      wanted: this.police.wanted,
      health: Math.round(this.player.health),
      weapon: this.weapon === 'smg' ? 'Metralhadora' : 'Pistola',
      ammo: this.weapon === 'smg' ? this.progress.ammo : null,
      mission: a && this.objective ? {
        title: this.objective.title,
        objective: this.objective.text,
        distance: this.objective.target ? this.objective.target.distanceTo(this.player.position) : 0,
        timeLeft: this.objective.timeLeft,
      } : null,
      inCar: !!this.inCar,
      carHealth: this.inCar ? Math.round(this.inCar.health) : 0,
      speed: this.inCar ? Math.round(Math.abs(this.inCar.speed) * 3.6) : 0,
      prompt: this.prompt,
      phone: this.phoneOpen,
      shop: this.shopOpen,
    }
  }

  mapState(): MapState {
    const p = this.inCar ? this.inCar.group.position : this.player.position
    const heading = this.inCar ? this.inCar.heading : this.player.facing
    const t = this.objective?.target
    const cops = this.police.group.children.map(o => ({ x: o.position.x, z: o.position.z }))
    return {
      player: { x: p.x, z: p.z, heading },
      car: this.inCar ? { x: p.x, z: p.z } : null,
      target: t ? { x: t.x, z: t.z } : null,
      cops,
      wanted: this.police.wanted,
    }
  }

  missionList(): { id: MissionId; title: string; giver: string; brief: string; status: MissionStatus; reward: number }[] {
    return (['entrega', 'carro', 'fuga'] as MissionId[]).map(id => {
      const def = MISSION_DEFS[id]
      return { id, title: def.title, giver: def.giver, brief: def.brief, status: this.progress.missions[id], reward: def.reward }
    })
  }

  landmarks(): { id: LandmarkId; label: string; x: number; z: number; color: number }[] {
    return Object.values(this.city.landmarks)
  }

  mapData(): { roads: Rect[]; blocks: Rect[]; beach: Rect; morro: Rect; bounds: { x0: number; x1: number; z0: number; z1: number } } {
    return { roads: this.city.roads, blocks: this.city.blocks, beach: this.city.beach, morro: this.city.morro, bounds: { x0: -152, x1: 152, z0: -200, z1: 94 } }
  }

  saveData(): SaveGame {
    return { money: this.progress.money, missions: { ...this.progress.missions }, smgOwned: this.progress.smgOwned, ammo: this.progress.ammo }
  }

  canSee(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const eye = to.clone().setY(to.y + 1)
    const d = from.distanceTo(eye)
    const dir = eye.clone().sub(from).normalize()
    this.ray.origin = { x: from.x, y: from.y, z: from.z }
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z }
    const hit = this.physics.world.castRay(this.ray, d, true)
    return !hit || hit.timeOfImpact >= d - 0.6
  }

  project(world: THREE.Vector3): { x: number; y: number } {
    const v = world.clone().project(this.cam.camera)
    const canvas = this.renderer.canvas
    return { x: ((v.x + 1) / 2) * canvas.clientWidth, y: ((1 - v.y) / 2) * canvas.clientHeight }
  }
}


function buildMarker(): THREE.Group {
  const g = new THREE.Group()
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(3.4, 0.16, 6, 40),
    new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.85, toneMapped: false }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.12
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 22, 6, 1, true),
    new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.25, toneMapped: false, side: THREE.DoubleSide }),
  )
  beam.position.y = 11
  g.add(ring, beam)
  return g
}
