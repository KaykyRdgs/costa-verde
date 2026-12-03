import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Physics } from '../engine/physics'

export type Rect = { x0: number; z0: number; x1: number; z1: number }
export type LandmarkId = 'hideout' | 'workshop' | 'market' | 'mansion' | 'boca' | 'drop' | 'meet' | 'garage'
export type Landmark = { id: LandmarkId; label: string; x: number; z: number; y: number; color: number }
export type ParkingSpot = { x: number; z: number; angle: number }
export type LanePoint = { x: number; z: number }
export type Lane = { points: LanePoint[]; length: number; loop: boolean }
export type PedRoute = { points: LanePoint[]; length: number }

/** Grid constants shared by the city mesh, traffic lanes and the minimap. */
export const CITY = {
  road: 14,
  block: 66,
  cols: [-80, 0, 80],
  rows: [-80, 0],
  beachStart: 47,
  seaStart: 92,
  morroStart: -127,
  terrace1: -148,
  terrace2: -170,
  terrace3: -192,
  bounds: { x0: -152, x1: 152, z0: -200, z1: 94 },
} as const

const PALETTE = ['#f2e3c6', '#e9b8a0', '#a9cfc4', '#f4d06f', '#d9a7c7', '#9fb7d9', '#e8d8c0', '#c9d6a5']
const NEON = ['#ff4d8d', '#ffd166', '#4df2ff', '#ff7a45', '#b388ff']
const SIGN_WORDS = ['BOTECO', 'HOTEL', 'PADARIA', 'SINUCA', 'MOTEL', 'AÇAÍ', 'BAR DO ZÉ', 'VIDEOLOK']

function blockRect(cx: number, cz: number, inset = 0): Rect {
  const h = CITY.block / 2 - inset
  return { x0: cx - h, z0: cz - h, x1: cx + h, z1: cz + h }
}

function ringLoop(r: Rect, offset: number, clockwise: boolean): PedRoute {
  const x0 = r.x0 + offset
  const x1 = r.x1 - offset
  const z0 = r.z0 + offset
  const z1 = r.z1 - offset
  const points = clockwise
    ? [{ x: x0, z: z0 }, { x: x0, z: z1 }, { x: x1, z: z1 }, { x: x1, z: z0 }]
    : [{ x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }, { x: x0, z: z0 }]
  return { points, length: 2 * (x1 - x0) + 2 * (z1 - z0) }
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  draw(ctx)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Copacabana-style wave mosaic for the promenade. */
function mosaicTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(256, 256, ctx => {
    ctx.fillStyle = '#f2e6cf'
    ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = '#1f1b26'
    for (let row = 0; row < 16; row += 1) {
      for (let col = 0; col < 16; col += 1) {
        const wave = Math.sin((col / 16) * Math.PI * 2 + row * 0.35)
        if (wave > 0.25) ctx.fillRect(col * 16, row * 16, 16, 16)
      }
    }
  })
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(24, 2)
  return tex
}

function sandTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(128, 128, ctx => {
    ctx.fillStyle = '#e7cfa3'
    ctx.fillRect(0, 0, 128, 128)
    for (let i = 0; i < 900; i += 1) {
      const v = 200 + Math.floor(Math.random() * 40)
      ctx.fillStyle = `rgba(${v},${v - 20},${v - 60},0.5)`
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2)
    }
  })
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(40, 18)
  return tex
}

function seaTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(128, 128, ctx => {
    ctx.fillStyle = '#0f4c5c'
    ctx.fillRect(0, 0, 128, 128)
    for (let i = 0; i < 40; i += 1) {
      ctx.strokeStyle = `rgba(140,220,230,${0.05 + Math.random() * 0.12})`
      ctx.lineWidth = 1 + Math.random() * 2
      const y = Math.random() * 128
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.bezierCurveTo(40, y + 6, 80, y - 6, 128, y)
      ctx.stroke()
    }
  })
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(18, 18)
  return tex
}

function signTexture(word: string, color: string): THREE.CanvasTexture {
  return canvasTexture(256, 96, ctx => {
    ctx.fillStyle = '#140b1d'
    ctx.fillRect(0, 0, 256, 96)
    ctx.strokeStyle = color
    ctx.lineWidth = 5
    ctx.strokeRect(6, 6, 244, 84)
    ctx.font = 'bold 46px "ManusCC0", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = color
    ctx.shadowBlur = 18
    ctx.fillStyle = color
    ctx.fillText(word, 128, 52)
  })
}

function skyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(420, 32, 16)
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color('#1d3857') },
      mid: { value: new THREE.Color('#6e9eb2') },
      horizon: { value: new THREE.Color('#d8c8b0') },
      bottom: { value: new THREE.Color('#8c8f8a') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 bottom;
      varying vec3 vPos;
      void main() {
        float h = clamp(vPos.y, -1.0, 1.0);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.32, h));
        c = mix(c, top, smoothstep(0.28, 0.9, h));
        c = mix(bottom, c, smoothstep(-0.35, 0.02, h));
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
  return new THREE.Mesh(geo, mat)
}

/** Procedural low-poly Rio-inspired city: grid blocks, beach promenade, morro terraces, neon. */
export class City {
  readonly group = new THREE.Group()
  readonly blocks: Rect[] = []
  readonly roads: Rect[] = []
  readonly beach: Rect = { x0: -152, z0: CITY.beachStart, x1: 152, z1: CITY.seaStart }
  readonly sea: Rect = { x0: -400, z0: CITY.seaStart, x1: 400, z1: 400 }
  readonly morro: Rect = { x0: -152, z0: -200, x1: 152, z1: CITY.morroStart }
  readonly landmarks: Record<LandmarkId, Landmark>
  readonly parkings: ParkingSpot[] = []
  readonly lanes: Lane[] = []
  readonly pedRoutes: PedRoute[] = []
  readonly spawn = new THREE.Vector3(0, 1.2, 52)
  readonly sun: THREE.DirectionalLight

  constructor(private readonly physics: Physics, shadowSize: number) {
    this.group.name = 'city'
    for (const cx of CITY.cols) for (const cz of CITY.rows) this.blocks.push(blockRect(cx, cz))
    this.roads.push(
      ...[-120, -40, 40, 120].map(x => ({ x0: x - CITY.road / 2, z0: -127, x1: x + CITY.road / 2, z1: 47 })),
      ...[-120, -40, 40].map(z => ({ x0: -127, z0: z - CITY.road / 2, x1: 127, z1: z + CITY.road / 2 })),
    )

    this.landmarks = {
      hideout: { id: 'hideout', label: 'Bar do Zé', x: 0, z: 56, y: 0, color: 0xffd166 },
      workshop: { id: 'workshop', label: 'Oficina do Nando', x: -80, z: 36, y: 0, color: 0x4df2ff },
      market: { id: 'market', label: 'Mercado', x: 0, z: 36, y: 0, color: 0xffd166 },
      boca: { id: 'boca', label: 'Boca', x: 62, z: 16, y: 0, color: 0xb388ff },
      mansion: { id: 'mansion', label: 'Mansão', x: 84, z: -62, y: 0, color: 0xff4d8d },
      drop: { id: 'drop', label: 'Ladeira', x: -30, z: -176, y: 8, color: 0xff4d8d },
      meet: { id: 'meet', label: 'Posto 9', x: 44, z: 72, y: 0, color: 0x4df2ff },
      garage: { id: 'garage', label: 'Garagem', x: 80, z: -50, y: 0, color: 0xff4d8d },
    }

    this.sun = new THREE.DirectionalLight('#ffb37a', 2.6)
    this.sun.position.set(-70, 80, 90)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(shadowSize, shadowSize)
    this.sun.shadow.camera.left = -140
    this.sun.shadow.camera.right = 140
    this.sun.shadow.camera.top = 140
    this.sun.shadow.camera.bottom = -140
    this.sun.shadow.camera.far = 320
    this.sun.shadow.bias = -0.0006
    this.group.add(this.sun, this.sun.target)

    this.group.add(skyDome())
    this.buildGround()
    this.buildBeach()
    this.buildMorro()
    this.buildCityBlocks()
    const windowData: { pos: THREE.Vector3; rotY: number; color: THREE.Color }[] = []
    this.buildBuildings(windowData)
    this.buildWindows(windowData)
    this.buildStreetFurniture()
    this.buildLandmarks()
    this.buildParking()
    this.buildLanes()
    this.buildBounds()
    this.group.add(new THREE.HemisphereLight('#d8e7ee', '#40504d', 1.35))
    this.group.add(new THREE.AmbientLight('#b5c7c8', 0.28))
  }

  /** Road width under a point, used for off-road drag and minimap colouring. */
  onRoad(x: number, z: number): boolean {
    const r = CITY.road / 2 + 1
    for (const rx of [-120, -40, 40, 120]) if (Math.abs(x - rx) < r && z > -127 && z < 47) return true
    for (const rz of [-120, -40, 40]) if (Math.abs(z - rz) < r && x > -127 && x < 127) return true
    return false
  }

  // ─── ground, beach, sea ────────────────────────────────────────────────

  private buildGround(): void {
    const base = new THREE.Mesh(
      new THREE.PlaneGeometry(340, 340),
      new THREE.MeshStandardMaterial({ color: '#66715f', roughness: 0.98, metalness: 0.02 }),
    )
    base.rotation.x = -Math.PI / 2
    base.position.set(0, -0.02, -50)
    base.receiveShadow = true
    this.group.add(base)
    // The visual ground is a plane, so give the whole playable city a matching
    // thin collider. Without it the kinematic player falls through at spawn.
    this.physics.addStaticBox(new THREE.Vector3(0, -0.25, -50), new THREE.Vector3(340, 0.5, 340))

    const asphalt = new THREE.MeshStandardMaterial({ color: '#353b3d', roughness: 0.78, metalness: 0.06 })
    for (const r of this.roads) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(r.x1 - r.x0, r.z1 - r.z0), asphalt)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.set((r.x0 + r.x1) / 2, 0.01, (r.z0 + r.z1) / 2)
      mesh.receiveShadow = true
      this.group.add(mesh)
    }

    // Lane dashes (one instanced mesh for every stripe).
    const dashGeo = new THREE.PlaneGeometry(0.28, 2.6)
    const dashMat = new THREE.MeshBasicMaterial({ color: '#f2e6cf', toneMapped: false })
    const dashes: THREE.Matrix4[] = []
    const m = new THREE.Matrix4()
    for (const x of [-120, -40, 40, 120]) {
      for (let z = -124; z < 44; z += 6) {
        m.compose(new THREE.Vector3(x, 0.02, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1))
        dashes.push(m.clone())
      }
    }
    for (const z of [-120, -40, 40]) {
      for (let x = -124; x < 124; x += 6) {
        m.compose(new THREE.Vector3(x, 0.02, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2)), new THREE.Vector3(1, 1, 1))
        dashes.push(m.clone())
      }
    }
    const dashMesh = new THREE.InstancedMesh(dashGeo, dashMat, dashes.length)
    dashes.forEach((mat, i) => dashMesh.setMatrixAt(i, mat))
    dashMesh.instanceMatrix.needsUpdate = true
    dashMesh.frustumCulled = false
    this.group.add(dashMesh)

    // Crosswalk stripes at intersections.
    const stripe = new THREE.PlaneGeometry(1.1, 3.6)
    const stripes: THREE.Matrix4[] = []
    for (const x of [-120, -40, 40, 120]) {
      for (const z of [-120, -40, 40]) {
        for (let i = -3; i <= 3; i += 1) {
          m.compose(new THREE.Vector3(x + i * 1.9, 0.025, z - CITY.road / 2 - 2.4), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1))
          stripes.push(m.clone())
          m.compose(new THREE.Vector3(x + i * 1.9, 0.025, z + CITY.road / 2 + 2.4), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1))
          stripes.push(m.clone())
        }
      }
    }
    const stripeMesh = new THREE.InstancedMesh(stripe, new THREE.MeshBasicMaterial({ color: '#e9e2d0', toneMapped: false }), stripes.length)
    stripes.forEach((mat, i) => stripeMesh.setMatrixAt(i, mat))
    stripeMesh.instanceMatrix.needsUpdate = true
    stripeMesh.frustumCulled = false
    this.group.add(stripeMesh)
  }

  private buildBeach(): void {
    const sand = new THREE.Mesh(
      new THREE.PlaneGeometry(320, CITY.seaStart - CITY.beachStart + 4),
      new THREE.MeshStandardMaterial({ map: sandTexture(), color: '#d9c294', roughness: 0.96, metalness: 0 }),
    )
    sand.rotation.x = -Math.PI / 2
    sand.position.set(0, 0.03, (CITY.beachStart + CITY.seaStart) / 2)
    sand.receiveShadow = true
    this.group.add(sand)

    const promenade = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 11),
      new THREE.MeshStandardMaterial({ map: mosaicTexture(), roughness: 0.85 }),
    )
    promenade.rotation.x = -Math.PI / 2
    promenade.position.set(0, 0.05, CITY.beachStart + 5.5)
    promenade.receiveShadow = true
    this.group.add(promenade)

    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 700, 1, 1),
      new THREE.MeshPhysicalMaterial({ map: seaTexture(), color: '#4c9eaa', roughness: 0.2, metalness: 0.08, clearcoat: 0.65, clearcoatRoughness: 0.12, transmission: 0.08 }),
    )
    sea.rotation.x = -Math.PI / 2
    sea.position.set(0, -0.4, CITY.seaStart + 349)
    this.group.add(sea)

    // Foam line at the shore.
    const foam = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 2.4),
      new THREE.MeshBasicMaterial({ color: '#e8fbff', transparent: true, opacity: 0.55, toneMapped: false }),
    )
    foam.rotation.x = -Math.PI / 2
    foam.position.set(0, 0.02, CITY.seaStart + 1)
    this.group.add(foam)

    // Quiosques along the promenade.
    for (const x of [-96, -32, 36, 100]) {
      const kiosk = new THREE.Group()
      const body = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 4), new THREE.MeshStandardMaterial({ color: '#f4d06f', roughness: 0.7 }))
      body.position.y = 1.5
      body.castShadow = true
      const roof = new THREE.Mesh(new THREE.ConeGeometry(5, 2.2, 4), new THREE.MeshStandardMaterial({ color: '#a0522d', roughness: 0.9 }))
      roof.position.y = 4
      roof.rotation.y = Math.PI / 4
      roof.castShadow = true
      const counter = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.4, 1), new THREE.MeshStandardMaterial({ color: '#2b1a3a' }))
      counter.position.set(0, 1.3, 2.2)
      kiosk.add(body, roof, counter)
      kiosk.position.set(x, 0, 62)
      this.group.add(kiosk)
      this.physics.addStaticBox(new THREE.Vector3(x, 1.5, 62), new THREE.Vector3(6, 3, 4))
    }

    // Lifeguard towers.
    for (const x of [-64, 64]) {
      const tower = new THREE.Group()
      const base = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 4), new THREE.MeshStandardMaterial({ color: '#ff7a45' }))
      base.position.y = 1.3
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2, 3), new THREE.MeshStandardMaterial({ color: '#f2e6cf' }))
      cabin.position.y = 3.6
      tower.add(base, cabin)
      tower.position.set(x, 0, 78)
      this.group.add(tower)
      this.physics.addStaticBox(new THREE.Vector3(x, 1.5, 78), new THREE.Vector3(4, 3, 4))
    }
  }

  private buildMorro(): void {
    const terraceMat = new THREE.MeshStandardMaterial({ color: '#5a4a52', roughness: 0.95 })
    const wallMat = new THREE.MeshStandardMaterial({ color: '#6e5a52', roughness: 0.9 })
    const terraces = [
      { z0: CITY.morroStart, z1: CITY.terrace1, y: 0 },
      { z0: CITY.terrace1, z1: CITY.terrace2, y: 4 },
      { z0: CITY.terrace2, z1: CITY.terrace3, y: 8 },
    ]
    for (const t of terraces) {
      const depth = t.z0 - t.z1
      const zc = (t.z0 + t.z1) / 2
      const top = new THREE.Mesh(new THREE.BoxGeometry(304, t.y + 0.4, depth), terraceMat)
      top.position.set(0, (t.y + 0.4) / 2 - 0.2, zc)
      top.receiveShadow = true
      this.group.add(top)
      if (t.y > 0) this.physics.addStaticBox(new THREE.Vector3(0, t.y / 2, zc), new THREE.Vector3(304, t.y, depth))

      const wall = new THREE.Mesh(new THREE.BoxGeometry(304, 1.2, 0.8), wallMat)
      wall.position.set(0, t.y + 0.6, t.z0)
      this.group.add(wall)
      this.physics.addStaticBox(new THREE.Vector3(0, t.y + 0.6, t.z0), new THREE.Vector3(304, 1.2, 0.8))
    }

    // Ramps between terraces.
    const ramp = (x: number, z0: number, z1: number, y0: number, y1: number) => {
      const len = Math.hypot(z1 - z0, y1 - y0)
      const geo = new THREE.BoxGeometry(9, 0.6, len)
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#4a3f47', roughness: 0.95 }))
      const angle = Math.atan2(y1 - y0, z0 - z1)
      mesh.position.set(x, (y0 + y1) / 2, (z0 + z1) / 2)
      mesh.rotation.x = angle
      mesh.receiveShadow = true
      this.group.add(mesh)
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(angle, 0, 0))
      this.physics.addStaticBox(mesh.position, new THREE.Vector3(9, 0.6, len), q)
    }
    ramp(-70, CITY.terrace1 + 8, CITY.terrace1 - 8, 0, 4)
    ramp(30, CITY.terrace1 + 8, CITY.terrace1 - 8, 0, 4)
    ramp(-10, CITY.terrace2 + 8, CITY.terrace2 - 8, 4, 8)
    ramp(90, CITY.terrace2 + 8, CITY.terrace2 - 8, 4, 8)

    // Colourful morro houses stacked on the terraces.
    const rng = mulberry(7)
    const colors = ['#ff8fb1', '#7ee0d2', '#ffd166', '#b9f27a', '#c9a0ff', '#ffb38a']
    for (let i = 0; i < 46; i += 1) {
      const terrace = i % 3
      const y = terrace === 0 ? 0 : terrace === 1 ? 4 : 8
      const z0 = terrace === 0 ? CITY.morroStart - 4 : terrace === 1 ? CITY.terrace1 - 4 : CITY.terrace2 - 4
      const z = z0 - 4 - rng() * 12
      const x = -140 + rng() * 280
      const w = 6 + rng() * 6
      const h = 5 + rng() * 8
      const d = 6 + rng() * 6
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.85 }))
      mesh.position.set(x, y + h / 2, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.group.add(mesh)
      this.physics.addStaticBox(mesh.position, new THREE.Vector3(w, h, d))
      // Blue water tank.
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.8, 8), new THREE.MeshStandardMaterial({ color: '#3f7fd6' }))
      tank.position.set(x + w * 0.2, y + h + 0.9, z)
      tank.castShadow = true
      this.group.add(tank)
    }
  }

  private buildCityBlocks(): void {
    const walkMat = new THREE.MeshStandardMaterial({ color: '#b8b7ac', roughness: 0.86, metalness: 0.02 })
    const curbMat = new THREE.MeshStandardMaterial({ color: '#8f9692', roughness: 0.92 })
    for (const b of this.blocks) {
      const ring: Rect[] = [
        { x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z0 + 5 },
        { x0: b.x0, z0: b.z1 - 5, x1: b.x1, z1: b.z1 },
        { x0: b.x0, z0: b.z0 + 5, x1: b.x0 + 5, z1: b.z1 - 5 },
        { x0: b.x1 - 5, z0: b.z0 + 5, x1: b.x1, z1: b.z1 - 5 },
      ]
      for (const r of ring) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(r.x1 - r.x0, 0.16, r.z1 - r.z0), walkMat)
        mesh.position.set((r.x0 + r.x1) / 2, 0.08, (r.z0 + r.z1) / 2)
        mesh.receiveShadow = true
        this.group.add(mesh)
      }
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0 - 10, 0.1, b.z1 - b.z0 - 10), curbMat)
      plaza.position.set((b.x0 + b.x1) / 2, 0.05, (b.z0 + b.z1) / 2)
      plaza.receiveShadow = true
      this.group.add(plaza)
    }
  }

  private buildBuildings(windows: { pos: THREE.Vector3; rotY: number; color: THREE.Color }[]): void {
    const rng = mulberry(21)
    const buckets = new Map<string, THREE.BufferGeometry[]>()
    const addBox = (color: string, size: THREE.Vector3, pos: THREE.Vector3, rotY = 0) => {
      const geo = new THREE.BoxGeometry(size.x, size.y, size.z)
      geo.applyMatrix4(new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)), new THREE.Vector3(1, 1, 1)))
      if (!buckets.has(color)) buckets.set(color, [])
      buckets.get(color)!.push(geo)
      this.physics.addStaticBox(pos, size, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)))
    }

    for (const [bi, b] of this.blocks.entries()) {
      const sides = [
        { ax: 'x', sign: -1 }, { ax: 'x', sign: 1 }, { ax: 'z', sign: -1 }, { ax: 'z', sign: 1 },
      ] as const
      for (const side of sides) {
        // Leave the south face of the workshop block open for the garage.
        if (bi === 1 && side.ax === 'z' && side.sign === 1) continue
        const span = CITY.block - 14
        let cursor = -span / 2
        while (cursor < span / 2 - 6) {
          const w = Math.min(span / 2 - cursor, 8 + rng() * 10)
          const d = 12 + rng() * 6
          const h = 8 + Math.floor(rng() * 5) * 4 + (bi % 2 === 0 ? 4 : 0)
          const color = PALETTE[Math.floor(rng() * PALETTE.length)]
          const along = cursor + w / 2
          cursor += w + 2
          const center = new THREE.Vector3((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2)
          const pos = side.ax === 'x'
            ? new THREE.Vector3(center.x + side.sign * (CITY.block / 2 - 5 - d / 2), h / 2, center.z + along)
            : new THREE.Vector3(center.x + along, h / 2, center.z + side.sign * (CITY.block / 2 - 5 - d / 2))
          const size = side.ax === 'x' ? new THREE.Vector3(d, h, w) : new THREE.Vector3(w, h, d)
          addBox(color, size, pos)

          // Rooftop details.
          if (rng() > 0.45) {
            const tankPos = pos.clone().setY(h + 1)
            const tank = new THREE.CylinderGeometry(1.2, 1.2, 2, 8)
            tank.applyMatrix4(new THREE.Matrix4().makeTranslation(tankPos.x, tankPos.y, tankPos.z))
            const key = '#3f7fd6'
            if (!buckets.has(key)) buckets.set(key, [])
            buckets.get(key)!.push(tank)
          }

          // Window grid on the street-facing facade.
          const rows = Math.max(1, Math.floor(h / 3.4) - 1)
          const cols = Math.max(1, Math.floor(w / 2.6))
          const rotY = side.ax === 'x' ? (side.sign > 0 ? -Math.PI / 2 : Math.PI / 2) : side.sign > 0 ? 0 : Math.PI
          const face = side.ax === 'x'
            ? new THREE.Vector3(pos.x + side.sign * (d / 2 + 0.06), 0, pos.z)
            : new THREE.Vector3(pos.x, 0, pos.z + side.sign * (d / 2 + 0.06))
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              if (rng() < 0.32) continue
              const off = (c - (cols - 1) / 2) * 2.4
              const y = 2.6 + r * 3.2
              const p = side.ax === 'x'
                ? new THREE.Vector3(face.x, y, face.z + off)
                : new THREE.Vector3(face.x + off, y, face.z)
              const warm = rng() > 0.22
              windows.push({ pos: p, rotY, color: new THREE.Color(warm ? '#ffcf87' : '#7fe6ff').multiplyScalar(0.55 + rng() * 0.7) })
            }
          }

          // Neon sign on some street-facing facades.
          if (rng() > 0.55) {
            const word = SIGN_WORDS[Math.floor(rng() * SIGN_WORDS.length)]
            const color = NEON[Math.floor(rng() * NEON.length)]
            const sign = new THREE.Mesh(
              new THREE.PlaneGeometry(5.4, 2),
              new THREE.MeshBasicMaterial({ map: signTexture(word, color), transparent: true, toneMapped: false }),
            )
            sign.position.copy(face).setY(6 + rng() * 4)
            sign.position.x += side.ax === 'x' ? side.sign * 0.12 : 0
            sign.position.z += side.ax === 'z' ? side.sign * 0.12 : 0
            sign.rotation.y = rotY
            this.group.add(sign)
          }
        }
      }
    }

    // Mansion landmark: a bigger house with a walled garden on the south-east block.
    const mansionPos = new THREE.Vector3(84, 5, -66)
    addBox('#f2e6cf', new THREE.Vector3(20, 10, 16), mansionPos)
    addBox('#ff4d8d', new THREE.Vector3(21, 0.6, 17), mansionPos.clone().setY(10.3))
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2
      const x = 84 + Math.cos(a) * 18
      const z = -66 + Math.sin(a) * 15
      if (z > -54 && Math.abs(x - 80) < 6) continue
      addBox('#e8d8c0', new THREE.Vector3(0.8, 2.2, 0.8), new THREE.Vector3(x, 1.1, z))
    }

    for (const [color, geos] of buckets) {
      const merged = mergeGeometries(geos, false)
      if (!merged) continue
      const mesh = new THREE.Mesh(merged, new THREE.MeshPhysicalMaterial({ color, roughness: 0.68, metalness: 0.02, clearcoat: 0.08, clearcoatRoughness: 0.55 }))
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.group.add(mesh)
    }
  }

  private buildWindows(data: { pos: THREE.Vector3; rotY: number; color: THREE.Color }[]): THREE.InstancedMesh {
    const geo = new THREE.PlaneGeometry(1.15, 1.45)
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide })
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, data.length))
    const dummy = new THREE.Object3D()
    data.forEach((w, i) => {
      dummy.position.copy(w.pos)
      dummy.rotation.set(0, w.rotY, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, w.color)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.frustumCulled = false
    this.group.add(mesh)
    return mesh
  }

  private buildStreetFurniture(): void {
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 0.95 })
    const leafMat = new THREE.MeshStandardMaterial({ color: '#3f8f5a', roughness: 0.8 })
    const palm = (x: number, z: number, scale: number) => {
      const g = new THREE.Group()
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 6, 6), trunkMat)
      trunk.position.y = 3
      trunk.castShadow = true
      g.add(trunk)
      for (let i = 0; i < 7; i += 1) {
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.5, 4.2, 4), leafMat)
        leaf.position.y = 6.2
        leaf.rotation.z = Math.PI / 2.4
        leaf.rotation.y = (i / 7) * Math.PI * 2
        leaf.position.x = Math.cos((i / 7) * Math.PI * 2) * 1.4
        leaf.position.z = Math.sin((i / 7) * Math.PI * 2) * 1.4
        leaf.castShadow = true
        g.add(leaf)
      }
      g.position.set(x, 0, z)
      g.scale.setScalar(scale)
      this.group.add(g)
    }
    for (let x = -140; x <= 140; x += 20) palm(x, 50.5, 0.9 + Math.random() * 0.3)
    for (const b of this.blocks) {
      palm(b.x0 + 2.5, b.z0 + 2.5, 0.8)
      palm(b.x1 - 2.5, b.z1 - 2.5, 0.8)
    }

    const poleMat = new THREE.MeshStandardMaterial({ color: '#2b2b33', roughness: 0.6, metalness: 0.4 })
    const lampMat = new THREE.MeshBasicMaterial({ color: '#ffe0a8', toneMapped: false })
    for (const x of [-120, -40, 40, 120]) {
      for (let z = -110; z <= 30; z += 30) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7, 6), poleMat)
        pole.position.set(x + 8, 3.5, z)
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), lampMat)
        lamp.position.set(x + 8, 7.1, z)
        this.group.add(pole, lamp)
      }
    }

    // Central plaza fountain on the middle block.
    const fountain = new THREE.Mesh(new THREE.CylinderGeometry(4, 4.4, 0.8, 20), new THREE.MeshStandardMaterial({ color: '#d8cdb8' }))
    fountain.position.set(0, 0.4, 0)
    const water = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.6, 0.2, 20), new THREE.MeshStandardMaterial({ color: '#4df2ff', emissive: '#1a6b7a', roughness: 0.2 }))
    water.position.set(0, 0.75, 0)
    this.group.add(fountain, water)
    this.physics.addStaticCylinder(new THREE.Vector3(0, 0.4, 0), 4, 0.8)
  }

  private buildLandmarks(): void {
    // Workshop garage door (south face of block 1).
    const garage = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 1), new THREE.MeshStandardMaterial({ color: '#2b2b33', roughness: 0.7 }))
    garage.position.set(-80, 3, 33.4)
    this.group.add(garage)
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), new THREE.MeshBasicMaterial({ map: signTexture('OFICINA', '#4df2ff'), transparent: true, toneMapped: false }))
    sign.position.set(-80, 7.6, 33.55)
    this.group.add(sign)

    // Market sign on the south face of the middle block.
    const market = new THREE.Mesh(new THREE.PlaneGeometry(9, 3.4), new THREE.MeshBasicMaterial({ map: signTexture('MERCADO', '#ffd166'), transparent: true, toneMapped: false }))
    market.position.set(0, 8, 33.55)
    this.group.add(market)

    // Boca da favela sign at the morro ramp.
    const boca = new THREE.Mesh(new THREE.PlaneGeometry(7, 2.6), new THREE.MeshBasicMaterial({ map: signTexture('BOCA', '#b388ff'), transparent: true, toneMapped: false }))
    boca.position.set(62, 5, -126.5)
    this.group.add(boca)

    // Hideout kiosk with string lights.
    const hide = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(8, 3.4, 5), new THREE.MeshStandardMaterial({ color: '#2f6f5a', roughness: 0.8 }))
    body.position.y = 1.7
    body.castShadow = true
    const roof = new THREE.Mesh(new THREE.ConeGeometry(6.6, 2.6, 4), new THREE.MeshStandardMaterial({ color: '#a0522d' }))
    roof.position.y = 4.7
    roof.rotation.y = Math.PI / 4
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffd166', toneMapped: false }))
    for (let i = 0; i < 8; i += 1) {
      const bulb = glow.clone()
      bulb.position.set(-3.6 + i * 1.03, 3.4 + Math.sin((i / 7) * Math.PI) * 0.5, 2.6)
      hide.add(bulb)
    }
    hide.add(body, roof)
    hide.position.set(0, 0, 60)
    this.group.add(hide)
    this.physics.addStaticBox(new THREE.Vector3(0, 1.7, 60), new THREE.Vector3(8, 3.4, 5))
  }

  private buildParking(): void {
    const rng = mulberry(99)
    for (const b of this.blocks) {
      const spots = [
        { x: (b.x0 + b.x1) / 2 - 14, z: b.z1 + 2.6, angle: 0 },
        { x: (b.x0 + b.x1) / 2 + 12, z: b.z1 + 2.6, angle: 0 },
        { x: b.x0 - 2.6, z: (b.z0 + b.z1) / 2 - 12, angle: Math.PI / 2 },
        { x: b.x1 + 2.6, z: (b.z0 + b.z1) / 2 + 10, angle: -Math.PI / 2 },
      ]
      for (const s of spots) if (rng() > 0.25) this.parkings.push(s)
    }
  }

  private buildLanes(): void {
    for (const [i, b] of this.blocks.entries()) {
      const clockwise = i % 2 === 0
      const loop = ringLoop(b, -7, clockwise)
      this.lanes.push({ points: loop.points, length: loop.length, loop: true })
      const ped = ringLoop(b, -2.6, !clockwise)
      this.pedRoutes.push(ped)
    }
  }

  private buildBounds(): void {
    const b = CITY.bounds
    const add = (c: THREE.Vector3, s: THREE.Vector3) => this.physics.addStaticBox(c, s)
    add(new THREE.Vector3(0, 4, b.z1), new THREE.Vector3(320, 8, 1))
    add(new THREE.Vector3(b.x0, 4, -50), new THREE.Vector3(1, 8, 320))
    add(new THREE.Vector3(b.x1, 4, -50), new THREE.Vector3(1, 8, 320))
    add(new THREE.Vector3(0, 4, b.z0), new THREE.Vector3(320, 8, 1))
  }
}

/** Small deterministic PRNG so the city looks the same every load. */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
