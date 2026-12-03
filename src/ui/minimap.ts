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

/** Mapa tático circular do Costa Verde, desenhado a partir da planta real da cidade. */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D
  private size = 168
  private frame = 0
  private dpr = 1

  constructor(private readonly canvas: HTMLCanvasElement, private readonly data: MinimapData) {
    this.ctx = canvas.getContext('2d')!
    this.resize()
    new ResizeObserver(() => this.resize()).observe(canvas)
  }

  private resize(): void {
    const cssSize = Math.max(120, Math.round(this.canvas.getBoundingClientRect().width || this.canvas.clientWidth || 168))
    this.size = cssSize
    this.dpr = Math.min(2, window.devicePixelRatio || 1)
    this.canvas.width = Math.round(cssSize * this.dpr)
    this.canvas.height = Math.round(cssSize * this.dpr)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
  }

  private px(x: number): number {
    const b = this.data.bounds
    return ((x - b.x0) / (b.x1 - b.x0)) * this.size
  }

  private pz(z: number): number {
    const b = this.data.bounds
    return ((z - b.z0) / (b.z1 - b.z0)) * this.size
  }

  private dot(x: number, z: number, color: string, radius = 2.5): void {
    const c = this.ctx
    c.fillStyle = color
    c.beginPath()
    c.arc(this.px(x), this.pz(z), radius, 0, Math.PI * 2)
    c.fill()
  }

  draw(state: MapState): void {
    this.frame += 1
    const c = this.ctx
    const s = this.size
    const center = s / 2
    c.clearRect(0, 0, s, s)

    c.save()
    c.beginPath()
    c.arc(center, center, s / 2 - 2, 0, Math.PI * 2)
    c.clip()
    c.fillStyle = '#101923'
    c.fillRect(0, 0, s, s)

    const glow = c.createRadialGradient(center, center, s * 0.1, center, center, s * 0.75)
    glow.addColorStop(0, 'rgba(47, 72, 83, .38)')
    glow.addColorStop(1, 'rgba(5, 10, 16, .82)')
    c.fillStyle = glow
    c.fillRect(0, 0, s, s)

    const rect = (r: Rect, color: string, stroke?: string): void => {
      const x = this.px(r.x0)
      const y = this.pz(r.z0)
      const w = this.px(r.x1) - x
      const h = this.pz(r.z1) - y
      c.fillStyle = color
      c.fillRect(x, y, w, h)
      if (stroke) {
        c.strokeStyle = stroke
        c.lineWidth = 0.7
        c.strokeRect(x, y, w, h)
      }
    }

    const sea = { x0: this.data.beach.x0, z0: this.data.beach.z1, x1: this.data.beach.x1, z1: this.data.bounds.z1 }
    rect(sea, '#123f52')
    c.strokeStyle = 'rgba(111, 224, 235, .28)'
    c.lineWidth = 1
    for (let z = this.data.beach.z1 + 5; z < this.data.bounds.z1; z += 7) {
      c.beginPath()
      c.moveTo(this.px(sea.x0), this.pz(z))
      c.lineTo(this.px(sea.x1), this.pz(z))
      c.stroke()
    }
    rect(this.data.beach, '#bd9b62')
    rect(this.data.morro, '#3b3d42', '#55565d')
    for (const block of this.data.blocks) rect(block, '#353b42', 'rgba(207, 184, 133, .18)')
    for (const road of this.data.roads) rect(road, '#1d2730', 'rgba(119, 142, 145, .36)')

    c.strokeStyle = 'rgba(231, 217, 173, .24)'
    c.lineWidth = 0.65
    for (const road of this.data.roads) {
      const x0 = this.px(road.x0)
      const x1 = this.px(road.x1)
      const y0 = this.pz(road.z0)
      const y1 = this.pz(road.z1)
      c.beginPath()
      if (x1 - x0 > y1 - y0) {
        c.moveTo(x0, (y0 + y1) / 2)
        c.lineTo(x1, (y0 + y1) / 2)
      } else {
        c.moveTo((x0 + x1) / 2, y0)
        c.lineTo((x0 + x1) / 2, y1)
      }
      c.stroke()
    }

    // Navigation overlay inspired by modern driving HUDs: a glowing magenta
    // route connects the player to the active objective.
    if (state.target) {
      const p = state.player
      const x0 = this.px(p.x)
      const y0 = this.pz(p.z)
      const x1 = this.px(state.target.x)
      const y1 = this.pz(state.target.z)
      c.save()
      c.lineCap = 'round'
      c.strokeStyle = 'rgba(255, 57, 154, .22)'
      c.lineWidth = 7
      c.beginPath()
      c.moveTo(x0, y0)
      c.lineTo(x1, y1)
      c.stroke()
      c.strokeStyle = '#ff399a'
      c.lineWidth = 2.4
      c.beginPath()
      c.moveTo(x0, y0)
      c.lineTo(x1, y1)
      c.stroke()
      c.restore()
    }

    for (const landmark of this.data.landmarks) {
      this.dot(landmark.x, landmark.z, `#${landmark.color.toString(16).padStart(6, '0')}`, 2.7)
    }

    if (state.target) {
      const pulse = 4 + Math.sin(this.frame * 0.18) * 1.35
      this.dot(state.target.x, state.target.z, '#ffd166', 2.1)
      c.strokeStyle = '#ffd166'
      c.lineWidth = 1.6
      c.beginPath()
      c.arc(this.px(state.target.x), this.pz(state.target.z), pulse, 0, Math.PI * 2)
      c.stroke()
    }

    for (const cop of state.cops) {
      this.dot(cop.x, cop.z, '#ff4056', 2.5)
      c.strokeStyle = 'rgba(255, 64, 86, .45)'
      c.lineWidth = 1
      c.beginPath()
      c.arc(this.px(cop.x), this.pz(cop.z), 4.5 + Math.sin(this.frame * .16) * .7, 0, Math.PI * 2)
      c.stroke()
    }

    const p = state.player
    c.save()
    c.translate(this.px(p.x), this.pz(p.z))
    c.rotate(-p.heading)
    c.shadowColor = 'rgba(255, 255, 255, .8)'
    c.shadowBlur = 5
    c.fillStyle = '#fff3cf'
    c.beginPath()
    c.moveTo(0, -7)
    c.lineTo(4.8, 5)
    c.lineTo(0, 2.4)
    c.lineTo(-4.8, 5)
    c.closePath()
    c.fill()
    c.restore()

    if (state.target) {
      const distance = Math.hypot(state.target.x - p.x, state.target.z - p.z)
      const label = distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance)} m`
      c.fillStyle = 'rgba(7, 14, 22, .78)'
      c.fillRect(10, 9, Math.max(42, label.length * 6.3 + 14), 18)
      c.fillStyle = '#f5f7f8'
      c.font = '700 11px ManusCC0, sans-serif'
      c.textAlign = 'left'
      c.fillText(label, 17, 22)
    }
    c.restore()

    const wanted = state.wanted > 0
    c.strokeStyle = wanted ? '#ff4056' : 'rgba(244, 225, 178, .95)'
    c.lineWidth = wanted ? 3 : 2
    c.beginPath()
    c.arc(center, center, s / 2 - 2.5, 0, Math.PI * 2)
    c.stroke()
    c.strokeStyle = wanted ? 'rgba(255, 64, 86, .28)' : 'rgba(244, 225, 178, .22)'
    c.lineWidth = 1
    c.beginPath()
    c.arc(center, center, s / 2 - 7, 0, Math.PI * 2)
    c.stroke()
    c.fillStyle = '#fff3cf'
    c.font = '700 9px ManusCC0, sans-serif'
    c.textAlign = 'center'
    c.fillText('N', center, 13)
  }
}
