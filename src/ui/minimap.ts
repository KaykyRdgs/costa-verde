import type { Rect } from '../game/city'
import type { MapState } from '../game/game'

export type MinimapData = {
  roads: Rect[]
  blocks: Rect[]
  beach: Rect
  morro: Rect
  landmarks: { x: number; z: number; color: number; label: string }[]
  bounds: { x0: number; x1: number; z0: number; z1: number }
}

/** Navegação detalhada do GTA-7: janela arredondada, rota magenta e posição central. */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D
  private width = 300
  private height = 184
  private frame = 0
  private dpr = 1
  private viewX = 0
  private viewZ = 0
  // Overview scale: the complete playable island fits in the panel, like a navigation map.
  private viewWidth = 360
  private viewHeight = 300

  constructor(private readonly canvas: HTMLCanvasElement, private readonly data: MinimapData) {
    this.ctx = canvas.getContext('2d')!
    this.resize()
    new ResizeObserver(() => this.resize()).observe(canvas)
  }

  private resize(): void {
    const box = this.canvas.getBoundingClientRect()
    this.width = Math.max(180, Math.round(box.width || this.canvas.clientWidth || 300))
    this.height = Math.max(112, Math.round(box.height || this.canvas.clientHeight || 184))
    this.dpr = Math.min(2, window.devicePixelRatio || 1)
    this.canvas.width = Math.round(this.width * this.dpr)
    this.canvas.height = Math.round(this.height * this.dpr)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
  }

  private px(x: number): number {
    return ((x - this.viewX) / this.viewWidth + 0.5) * this.width
  }

  private pz(z: number): number {
    return ((z - this.viewZ) / this.viewHeight + 0.5) * this.height
  }

  private dot(x: number, z: number, color: string, radius = 2.5): void {
    const c = this.ctx
    c.fillStyle = color
    c.beginPath()
    c.arc(this.px(x), this.pz(z), radius, 0, Math.PI * 2)
    c.fill()
  }

  private roundedClip(): void {
    const c = this.ctx
    c.beginPath()
    c.roundRect(1, 1, this.width - 2, this.height - 2, 18)
    c.clip()
  }

  draw(state: MapState): void {
    this.frame += 1
    const c = this.ctx
    const w = this.width
    const h = this.height
    const p = state.player
    this.viewX = (this.data.bounds.x0 + this.data.bounds.x1) / 2
    this.viewZ = (this.data.bounds.z0 + this.data.bounds.z1) / 2
    c.clearRect(0, 0, w, h)

    c.save()
    this.roundedClip()
    c.fillStyle = '#18252d'
    c.fillRect(0, 0, w, h)

    const sea = { x0: this.data.beach.x0, z0: this.data.beach.z1, x1: this.data.beach.x1, z1: this.data.bounds.z1 }
    const rect = (r: Rect, color: string, stroke?: string): void => {
      const x = this.px(r.x0)
      const y = this.pz(r.z0)
      const rw = this.px(r.x1) - x
      const rh = this.pz(r.z1) - y
      c.fillStyle = color
      c.fillRect(x, y, rw, rh)
      if (stroke) {
        c.strokeStyle = stroke
        c.lineWidth = 0.7
        c.strokeRect(x, y, rw, rh)
      }
    }

    rect(sea, '#164c5e')
    c.strokeStyle = 'rgba(103, 224, 235, .25)'
    c.lineWidth = 1
    for (let z = this.data.beach.z1 + 3; z < this.data.bounds.z1; z += 6) {
      c.beginPath()
      c.moveTo(this.px(sea.x0), this.pz(z))
      c.lineTo(this.px(sea.x1), this.pz(z))
      c.stroke()
    }
    rect(this.data.beach, '#b3a77b', '#d4c691')
    rect(this.data.morro, '#4b5655', '#7d8880')
    // City blocks are drawn first as neighbourhood parcels, then roads over them.
    for (const block of this.data.blocks) {
      rect(block, '#59645f', 'rgba(227, 224, 192, .34)')
      const inset = 5
      rect({ x0: block.x0 + inset, z0: block.z0 + inset, x1: block.x1 - inset, z1: block.z1 - inset }, '#66716b', 'rgba(24, 36, 38, .32)')
    }
    for (const road of this.data.roads) rect(road, '#77807c', 'rgba(233, 230, 205, .5)')

    // Lane-center detail gives the map the layered navigation look of the reference.
    c.strokeStyle = 'rgba(238, 235, 211, .35)'
    c.lineWidth = 1.1
    c.setLineDash([7, 5])
    for (const road of this.data.roads) {
      const x0 = this.px(road.x0)
      const x1 = this.px(road.x1)
      const y0 = this.pz(road.z0)
      const y1 = this.pz(road.z1)
      c.beginPath()
      if (Math.abs(x1 - x0) > Math.abs(y1 - y0)) {
        c.moveTo(x0, (y0 + y1) / 2)
        c.lineTo(x1, (y0 + y1) / 2)
      } else {
        c.moveTo((x0 + x1) / 2, y0)
        c.lineTo((x0 + x1) / 2, y1)
      }
      c.stroke()
    }
    c.setLineDash([])

    // A few named streets and neighbourhoods make the overview legible as a city map.
    c.fillStyle = 'rgba(245, 241, 215, .62)'
    c.font = '600 9px ManusCC0, sans-serif'
    c.textAlign = 'center'
    c.fillText('CENTRO', this.px(0), this.pz(-8))
    c.fillText('MORRO', this.px(-92), this.pz(-156))
    c.fillText('PRAIA', this.px(88), this.pz(72))
    c.save()
    c.translate(this.px(-120), this.pz(-36))
    c.rotate(-Math.PI / 2)
    c.fillText('AV. CENTRAL', 0, 0)
    c.restore()
    c.save()
    c.translate(this.px(40), this.pz(-84))
    c.rotate(-Math.PI / 2)
    c.fillText('AV. LITORÂNEA', 0, 0)
    c.restore()

    if (state.target) {
      const x0 = this.px(p.x)
      const y0 = this.pz(p.z)
      const x1 = this.px(state.target.x)
      const y1 = this.pz(state.target.z)
      c.save()
      c.lineCap = 'round'
      c.strokeStyle = 'rgba(255, 47, 150, .25)'
      c.lineWidth = 11
      c.beginPath()
      c.moveTo(x0, y0)
      c.lineTo(x1, y1)
      c.stroke()
      c.strokeStyle = '#ff3d9d'
      c.lineWidth = 4
      c.beginPath()
      c.moveTo(x0, y0)
      c.lineTo(x1, y1)
      c.stroke()
      c.restore()
    }

    for (const landmark of this.data.landmarks) {
      const x = this.px(landmark.x)
      const y = this.pz(landmark.z)
      if (x > -8 && x < w + 8 && y > -8 && y < h + 8) this.dot(landmark.x, landmark.z, `#${landmark.color.toString(16).padStart(6, '0')}`, 3)
    }

    if (state.target) {
      const tx = this.px(state.target.x)
      const ty = this.pz(state.target.z)
      c.fillStyle = '#ffd166'
      c.beginPath()
      c.arc(tx, ty, 4 + Math.sin(this.frame * .18) * 1.2, 0, Math.PI * 2)
      c.fill()
    }

    for (const cop of state.cops) {
      this.dot(cop.x, cop.z, '#ff4056', 3)
      c.strokeStyle = 'rgba(255, 64, 86, .55)'
      c.lineWidth = 1
      c.beginPath()
      c.arc(this.px(cop.x), this.pz(cop.z), 7 + Math.sin(this.frame * .16), 0, Math.PI * 2)
      c.stroke()
    }

    // Distance card, matching the upper-left navigation readout in the reference.
    if (state.target) {
      const distance = Math.hypot(state.target.x - p.x, state.target.z - p.z)
      const label = distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance)} m`
      c.fillStyle = 'rgba(10, 19, 25, .7)'
      c.fillRect(12, 11, Math.max(54, label.length * 7 + 18), 24)
      c.fillStyle = '#f6f4df'
      c.font = '700 14px ManusCC0, sans-serif'
      c.textAlign = 'left'
      c.fillText(label, 21, 28)
    }

    // The overview map shows the player at their actual city position.
    c.save()
    c.translate(this.px(p.x), this.pz(p.z))
    c.rotate(-p.heading)
    c.shadowColor = 'rgba(0, 0, 0, .75)'
    c.shadowBlur = 5
    c.fillStyle = '#05090d'
    c.beginPath()
    c.arc(0, 0, 11, 0, Math.PI * 2)
    c.fill()
    c.shadowBlur = 0
    c.fillStyle = '#f7f4dc'
    c.beginPath()
    c.moveTo(0, -8)
    c.lineTo(6, 6)
    c.lineTo(0, 3)
    c.lineTo(-6, 6)
    c.closePath()
    c.fill()
    c.restore()
    c.restore()

    c.strokeStyle = state.wanted > 0 ? '#ff4056' : 'rgba(244, 225, 178, .95)'
    c.lineWidth = state.wanted > 0 ? 3 : 2
    c.beginPath()
    c.roundRect(2, 2, w - 4, h - 4, 17)
    c.stroke()
    c.strokeStyle = 'rgba(255, 255, 255, .16)'
    c.lineWidth = 1
    c.beginPath()
    c.roundRect(8, 8, w - 16, h - 16, 12)
    c.stroke()
    c.fillStyle = '#f4f1d8'
    c.font = '700 13px ManusCC0, sans-serif'
    c.textAlign = 'left'
    c.fillText('N', 12, h - 13)
  }
}
