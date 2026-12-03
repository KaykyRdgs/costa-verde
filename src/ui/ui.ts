import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import type { Input } from '../engine/input'
import type { Quality, SaveData, SaveStore } from '../engine/save'
import type { HudState, MapState, ShopItem } from '../game/game'
import type { MissionId, MissionStatus } from '../game/rules'
import { Minimap, type MinimapData } from './minimap'

export type Screen = 'boot' | 'title' | 'hud' | 'pause' | 'settings' | 'controls' | 'phone' | 'shop' | 'result' | 'wasted'

export type MissionCard = { id: MissionId; title: string; giver: string; brief: string; status: MissionStatus; reward: number }
export type ShopData = { money: number; smgOwned: boolean; wanted: number }

export type UiActions = {
  play(): void
  resume(): void
  quit(): void
  close(): void
  settings(patch: Partial<SaveData>): void
  startMission(id: MissionId): void
  buy(item: ShopItem): boolean
  resetProgress(): void
}

const ICON = {
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.8 5.7 21.4l1.5-7.1L1.8 9.4 9 8.6Z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5" fill="currentColor"/><rect x="14" y="4" width="5" height="16" rx="1.5" fill="currentColor"/></svg>',
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><rect x="9" y="5" width="6" height="11" rx="1" fill="currentColor"/></svg>',
  health: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-8-4.9-8-11a4.6 4.6 0 0 1 8-3 4.6 4.6 0 0 1 8 3c0 6.1-8 11-8 11Z" fill="currentColor"/></svg>',
}

/** DOM game UI: title, HUD, phone, shop, pause, settings, results. Every screen is keyboard- and touch-navigable. */
export class Ui {
  screen: Screen = 'boot'
  private readonly root: HTMLElement
  private readonly stack: Screen[] = []
  private readonly hudCache = new Map<string, string>()
  private minimap?: Minimap
  private toastTimer = 0
  private navRepeat = 0
  private lastMethod = ''
  private phoneCards: MissionCard[] = []
  private shopState: ShopData = { money: 0, smgOwned: false, wanted: 0 }

  constructor(
    private readonly i18n: I18n,
    private readonly save: SaveStore,
    private readonly audio: Audio,
    private readonly input: Input,
    private readonly actions: UiActions,
  ) {
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.root.addEventListener('click', e => this.onClick(e))
    this.root.addEventListener('input', e => this.onInput(e))
    this.root.addEventListener('focusin', e => {
      if ((e.target as HTMLElement).matches('.btn, .seg button, .toggle, .card-start')) this.audio.play('ui')
    })
    window.addEventListener('keydown', e => this.onKey(e))
    this.translate()
    this.refreshSettings()
  }

  initMinimap(data: MinimapData): void {
    const canvas = this.q<HTMLCanvasElement>('#minimap')
    this.minimap = new Minimap(canvas, data)
  }

  // ─── screens ────────────────────────────────────────────────────────────

  show(screen: Screen): void {
    this.stack.length = 0
    this.setScreen(screen)
  }

  push(screen: Screen): void {
    this.stack.push(this.screen)
    this.setScreen(screen)
  }

  back(): void {
    const prev = this.stack.pop()
    if (prev) this.setScreen(prev)
  }

  private setScreen(screen: Screen): void {
    this.screen = screen
    const overlays: Screen[] = ['pause', 'settings', 'controls', 'phone', 'shop', 'result', 'wasted']
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-screen]')) {
      const name = el.dataset.screen as Screen
      const active = name === screen || (name === 'hud' && (overlays.includes(screen) || (screen === 'settings' && this.stack.includes('hud'))))
      el.classList.toggle('is-active', active)
      el.setAttribute('aria-hidden', String(!active))
    }
    this.root.dataset.activeScreen = screen
    if (screen === 'title') this.renderProgress()
    if (screen === 'phone') this.renderPhone()
    if (screen === 'shop') this.renderShop()
    requestAnimationFrame(() => {
      const first = this.navItems()[0]
      if (first && this.input.method !== 'touch') first.focus({ preventScroll: true })
      else (document.activeElement as HTMLElement | null)?.blur?.()
    })
  }

  setBootProgress(progress: number): void {
    const bar = this.q<HTMLElement>('.boot-bar i')
    bar.style.transform = `scaleX(${Math.max(0.04, Math.min(1, progress))})`
  }

  // ─── HUD ────────────────────────────────────────────────────────────────

  updateHud(hud: HudState, map: MapState): void {
    this.set('money', this.money(hud.money))
    this.set('weapon', hud.weapon)
    this.set('ammo', hud.ammo === null ? '∞' : String(hud.ammo))
    this.q<HTMLElement>('.health-fill').style.transform = `scaleX(${Math.max(0, Math.min(1, hud.health / 100))})`
    this.set('health', String(hud.health))

    for (const [i, star] of this.qa('.hud-stars .star').entries()) star.classList.toggle('is-on', i < hud.wanted)
    this.q('.hud-stars').classList.toggle('is-hot', hud.wanted > 0)

    const panel = this.q('.hud-mission')
    panel.classList.toggle('is-hidden', !hud.mission)
    if (hud.mission) {
      this.set('missionTitle', hud.mission.title)
      this.set('objective', hud.mission.objective)
      this.set('missionDist', hud.mission.distance > 0 ? this.i18n.t('hud.distance', { m: Math.round(hud.mission.distance) }) : '')
      this.set('missionTime', formatClock(hud.mission.timeLeft))
      panel.classList.toggle('is-low', hud.mission.timeLeft < 30)
    }

    this.q('.hud-car').classList.toggle('is-hidden', !hud.inCar)
    if (hud.inCar) {
      this.set('speed', this.i18n.t('hud.speed', { v: hud.speed }))
      this.q<HTMLElement>('.car-fill').style.transform = `scaleX(${Math.max(0, Math.min(1, hud.carHealth / 100))})`
    }

    const prompt = this.q('.hud-prompt')
    prompt.classList.toggle('is-active', !!hud.prompt && !hud.inCar)
    if (hud.prompt) this.set('prompt', hud.prompt)

    this.minimap?.draw(map)
  }

  toast(text: string, kind: 'money' | 'info' | 'bad' = 'info'): void {
    const el = document.createElement('div')
    el.className = `toast toast-${kind}`
    el.textContent = text
    this.q('.toasts').append(el)
    this.toastTimer = 2.8
    window.setTimeout(() => el.classList.add('is-out'), 2200)
    window.setTimeout(() => el.remove(), 2800)
    void this.toastTimer
  }

  prompt(text: string | null): void {
    const el = this.q('.hud-prompt')
    el.classList.toggle('is-active', !!text)
    if (text) this.set('prompt', text)
  }

  // ─── phone / shop ──────────────────────────────────────────────────────

  setPhone(cards: MissionCard[]): void {
    this.phoneCards = cards
    if (this.screen === 'phone') this.renderPhone()
  }

  private renderPhone(): void {
    const list = this.q('.phone-list')
    list.innerHTML = this.phoneCards
      .map(c => {
        const statusKey = `phone.status.${c.status}`
        const canStart = c.status === 'available'
        return `<article class="mission-card status-${c.status}">
          <header><h3>${escapeHtml(c.title)}</h3><span class="mission-status">${this.i18n.t(statusKey)}</span></header>
          <p class="mission-giver">${escapeHtml(c.giver)}</p>
          <p class="mission-brief">${escapeHtml(c.brief)}</p>
          <footer><span class="mission-reward">${this.i18n.t('phone.reward', { v: c.reward })}</span>
          ${canStart ? `<button data-nav class="btn btn-small card-start" data-action="start" data-mission="${c.id}">${this.i18n.t('phone.start')}</button>` : ''}</footer>
        </article>`
      })
      .join('')
    this.set('phoneMoney', this.money(this.shopState.money))
  }

  setShop(data: ShopData): void {
    this.shopState = data
    if (this.screen === 'shop') this.renderShop()
  }

  private renderShop(): void {
    this.set('shopMoney', this.money(this.shopState.money))
    for (const btn of this.qa<HTMLButtonElement>('.buy-btn')) {
      const item = btn.dataset.item as ShopItem
      const owned = item === 'smg' && this.shopState.smgOwned
      const unavailable = item === 'bribe' && this.shopState.wanted === 0
      btn.disabled = owned || unavailable
      btn.querySelector('span')!.textContent = owned ? this.i18n.t('shop.owned') : this.i18n.t('shop.buy')
    }
  }

  showResult(kind: 'complete' | 'fail', title: string, detail: string, reward: number): void {
    const el = this.q('[data-screen="result"]')
    el.classList.toggle('is-won', kind === 'complete')
    this.q('.result-title').textContent = kind === 'complete' ? title || this.i18n.t('result.complete') : this.i18n.t('result.fail')
    this.q('.result-detail').textContent = detail
    this.q('.result-reward').textContent = reward > 0 ? this.i18n.t('result.reward', { v: reward }) : ''
    this.show('result')
  }

  showWasted(kind: 'wasted' | 'busted'): void {
    const el = this.q('[data-screen="wasted"]')
    this.q('.wasted-title').textContent = this.i18n.t(`${kind}.title`)
    this.q('.wasted-text').textContent = this.i18n.t(`${kind}.text`)
    el.classList.add('is-active')
    window.setTimeout(() => {
      el.classList.remove('is-active')
      if (this.screen === 'wasted') this.show('hud')
    }, 2600)
  }

  // ─── settings ──────────────────────────────────────────────────────────

  refreshSettings(): void {
    const d = this.save.data
    this.q<HTMLInputElement>('[name="musicVolume"]').value = String(d.musicVolume)
    this.q<HTMLInputElement>('[name="sfxVolume"]').value = String(d.sfxVolume)
    this.q<HTMLInputElement>('[name="sensitivity"]').value = String(d.sensitivity)
    for (const t of this.qa<HTMLButtonElement>('.toggle')) {
      const on = d[t.dataset.setting as 'muted' | 'invertY' | 'reducedMotion'] === true
      t.setAttribute('aria-pressed', String(on))
      t.querySelector('span')!.textContent = this.i18n.t(on ? 'settings.on' : 'settings.off')
    }
    for (const b of this.qa<HTMLButtonElement>('.seg button')) {
      const key = b.parentElement!.dataset.setting as 'quality'
      b.setAttribute('aria-pressed', String(b.dataset.value === d[key]))
    }
    for (const r of this.qa<HTMLInputElement>('input[type="range"]')) r.style.setProperty('--fill', `${((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min))) * 100}%`)
  }

  // ─── events ─────────────────────────────────────────────────────────────

  private onClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action], .toggle, .seg button')
    if (!target) return
    this.audio.unlock()
    if (target.matches('.toggle')) {
      const key = target.dataset.setting as 'muted' | 'invertY' | 'reducedMotion'
      this.actions.settings({ [key]: !this.save.data[key] })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    if (target.matches('.seg button')) {
      this.actions.settings({ quality: target.dataset.value as Quality })
      this.refreshSettings()
      this.audio.play('ui')
      return
    }
    switch (target.dataset.action) {
      case 'play': this.actions.play(); break
      case 'resume': this.actions.resume(); break
      case 'quit': this.actions.quit(); break
      case 'settings': this.push('settings'); break
      case 'controls': this.push('controls'); break
      case 'back': this.back(); break
      case 'close': this.actions.close(); break
      case 'start': this.actions.startMission(target.dataset.mission as MissionId); break
      case 'buy': this.actions.buy(target.dataset.item as ShopItem); break
      case 'pause': window.dispatchEvent(new CustomEvent('game:pause')); break
      case 'reset': this.actions.resetProgress(); break
    }
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement
    if (el.type !== 'range') return
    el.style.setProperty('--fill', `${((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))) * 100}%`)
    this.actions.settings({ [el.name]: Number(el.value) } as Partial<SaveData>)
  }

  private onKey(e: KeyboardEvent): void {
    if (this.screen === 'hud' || this.screen === 'boot' || this.screen === 'wasted') return
    if (e.code === 'Escape' || e.code === 'Backspace') {
      if (this.screen === 'pause' || this.screen === 'result') return
      e.preventDefault()
      this.input.consume('pause')
      if (this.screen === 'phone' || this.screen === 'shop') this.actions.close()
      else if (this.stack.length) this.back()
      return
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault()
      this.moveFocus(e.code === 'ArrowDown' ? 1 : -1)
    }
  }

  frame(frameSeconds: number): void {
    if (this.input.method !== this.lastMethod) {
      this.lastMethod = this.input.method
      this.renderPrompts()
    }
    if (this.screen === 'hud' || this.screen === 'boot' || this.screen === 'wasted') return
    if (this.input.method !== 'gamepad') {
      this.input.consume('confirm')
      this.input.consume('back')
      return
    }
    const y = this.input.move.y
    const x = this.input.move.x
    this.navRepeat = Math.max(0, this.navRepeat - frameSeconds)
    const active = document.activeElement as HTMLElement | null
    if (Math.abs(y) > 0.6 && this.navRepeat <= 0) {
      this.moveFocus(y < 0 ? 1 : -1)
      this.navRepeat = 0.22
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.matches('input[type="range"]')) {
      const r = active as HTMLInputElement
      r.value = String(Number(r.value) + Math.sign(x) * Number(r.step || 0.1))
      r.dispatchEvent(new Event('input', { bubbles: true }))
      this.navRepeat = 0.12
    } else if (Math.abs(x) > 0.6 && this.navRepeat <= 0 && active?.parentElement?.matches('.seg')) {
      const sib = (Math.sign(x) > 0 ? active.nextElementSibling : active.previousElementSibling) as HTMLElement | null
      sib?.focus()
      this.navRepeat = 0.22
    } else if (Math.abs(y) < 0.3 && Math.abs(x) < 0.3) {
      this.navRepeat = 0
    }
    if (this.input.consume('confirm')) (document.activeElement as HTMLElement | null)?.click()
    if (this.input.consume('back')) {
      if (this.screen === 'phone' || this.screen === 'shop') this.actions.close()
      else if (this.screen !== 'title') this.back()
    }
  }

  private navItems(): HTMLElement[] {
    const screen = this.q(`[data-screen="${this.screen}"]`)
    return [...screen.querySelectorAll<HTMLElement>('[data-nav]')].filter(el => el.offsetParent !== null && !el.closest('.is-hidden'))
  }

  private moveFocus(dir: 1 | -1): void {
    const items = this.navItems()
    if (items.length === 0) return
    const rows: HTMLElement[][] = []
    for (const el of items) {
      const seg = el.parentElement?.matches('.seg') ? el.parentElement : null
      const last = rows[rows.length - 1]
      if (seg && last && last[0].parentElement === seg) last.push(el)
      else rows.push([el])
    }
    const current = rows.findIndex(r => r.includes(document.activeElement as HTMLElement))
    const next = rows[(current + dir + rows.length) % rows.length]
    ;(next.find(el => el.getAttribute('aria-pressed') === 'true') ?? next[0]).focus()
  }

  // ─── helpers ────────────────────────────────────────────────────────────

  private money(v: number): string {
    return `R$ ${v.toLocaleString('pt-BR')}`
  }

  private translate(): void {
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = this.i18n.t(el.dataset.i18n!)
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-i18n-label]')) el.setAttribute('aria-label', this.i18n.t(el.dataset.i18nLabel!))
    this.renderPrompts()
    this.renderProgress()
    this.hudCache.clear()
    document.title = this.i18n.t('game.title')
  }

  private renderProgress(): void {
    const done = Object.values(this.save.data.missions).filter(s => s === 'done').length
    const el = this.q('.title-progress')
    el.textContent = this.i18n.t('title.progress', { money: this.save.data.money.toLocaleString('pt-BR'), done })
  }

  renderPrompts(): void {
    const html = this.input.method === 'touch' ? '' : `<span><kbd>Esc</kbd> ${this.i18n.t('controls.pause')}</span><span><kbd>M</kbd> ${this.i18n.t('controls.phone')}</span>`
    for (const el of this.qa('.prompts')) el.innerHTML = html
  }

  private set(slot: string, text: string): boolean {
    if (this.hudCache.get(slot) === text) return false
    this.hudCache.set(slot, text)
    const el = this.root.querySelector(`[data-slot="${slot}"]`)
    if (el) el.textContent = text
    return true
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.root.querySelector<T>(sel)!
  }

  private qa<T extends HTMLElement = HTMLElement>(sel: string): T[] {
    return [...this.root.querySelectorAll<T>(sel)]
  }

  private template(): string {
    const range = (name: string, label: string, min: number, max: number, step: number) =>
      `<label class="row"><span data-i18n="${label}"></span><input data-nav type="range" name="${name}" min="${min}" max="${max}" step="${step}"></label>`
    const toggle = (setting: string, label: string) =>
      `<div class="row"><span data-i18n="${label}"></span><button data-nav class="toggle" data-setting="${setting}" aria-pressed="false"><i></i><span></span></button></div>`
    const shopItem = (item: ShopItem, label: string, desc: string, price: number) => `
      <div class="shop-item">
        <div><h3 data-i18n="${label}"></h3><p data-i18n="${desc}"></p></div>
        <div class="shop-side"><b>R$ ${price}</b><button data-nav class="btn btn-small buy-btn" data-action="buy" data-item="${item}"><span data-i18n="shop.buy"></span></button></div>
      </div>`
    return /* html */ `
<section class="screen screen-boot is-active" data-screen="boot">
  <div class="boot-logo" data-i18n="game.title"></div>
  <div class="boot-bar"><i></i></div>
  <div class="boot-label" data-i18n="boot.loading"></div>
</section>

<section class="screen screen-title" data-screen="title">
  <div class="title-vignette"></div>
  <div class="title-block">
    <p class="kicker">Rio de Janeiro · 2026</p>
    <h1 class="logo-text" data-i18n="game.title"></h1>
    <p class="tagline" data-i18n="game.tagline"></p>
    <p class="title-progress"></p>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="play"><span data-i18n="menu.play"></span></button>
      <button data-nav class="btn" data-action="controls"><span data-i18n="menu.controls"></span></button>
      <button data-nav class="btn" data-action="settings"><span data-i18n="menu.settings"></span></button>
    </nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div><small data-i18n="credits.fonts"></small></footer>
</section>

<section class="screen screen-hud" data-screen="hud">
  <div class="hurt-vignette"></div>
  <div class="toasts"></div>
  <div class="hud-top">
    <div class="hud-left">
      <div class="hud-stars">${`<span class="star">${ICON.star}</span>`.repeat(3)}</div>
      <div class="hud-health"><span class="hud-icon">${ICON.health}</span><div class="health-bar"><i class="health-fill"></i></div><b data-slot="health"></b></div>
    </div>
    <div class="hud-right">
      <div class="hud-money"><span data-i18n="hud.money"></span><b data-slot="money"></b></div>
      <div class="hud-weapon"><b data-slot="weapon"></b><span data-slot="ammo"></span></div>
    </div>
  </div>
  <div class="hud-mission is-hidden">
    <span class="mission-kicker" data-i18n="hud.mission"></span>
    <b data-slot="missionTitle"></b>
    <p data-slot="objective"></p>
    <div class="mission-meta"><span data-slot="missionDist"></span><span class="mission-clock" data-slot="missionTime"></span></div>
  </div>
  <div class="hud-car is-hidden"><b data-slot="speed"></b><div class="car-bar"><i class="car-fill"></i></div></div>
  <div class="hud-prompt"><kbd>F</kbd><span data-slot="prompt"></span></div>
  <div class="hud-bottom-left"><canvas id="minimap" width="168" height="168"></canvas></div>
  <div class="hud-actions">
    <button class="hud-btn" data-action="pause" data-i18n-label="touch.pause">${ICON.pause}</button>
    <button class="hud-btn hud-btn-phone" data-touch="phone" data-i18n-label="hud.phone">${ICON.phone}</button>
  </div>
  <div class="touch">
    <div class="touch-stick"><i></i></div>
    <button class="touch-btn touch-fire" data-touch="fire"><span data-i18n="touch.fire"></span></button>
    <button class="touch-btn touch-aim" data-touch="aim"><span data-i18n="touch.aim"></span></button>
    <button class="touch-btn touch-enter" data-touch="enter"><span data-i18n="touch.enter"></span></button>
    <button class="touch-btn touch-jump" data-touch="jump"><span data-i18n="touch.jump"></span></button>
  </div>
</section>

<section class="screen screen-phone screen-modal" data-screen="phone">
  <div class="phone-frame">
    <header class="phone-head">
      <div><h2 data-i18n="phone.title"></h2><p data-i18n="phone.subtitle"></p></div>
      <div class="phone-wallet"><span data-i18n="phone.money"></span><b data-slot="phoneMoney"></b></div>
    </header>
    <div class="phone-list"></div>
    <footer class="modal-foot"><button data-nav class="btn" data-action="close"><span data-i18n="phone.close"></span></button></footer>
  </div>
</section>

<section class="screen screen-shop screen-modal" data-screen="shop">
  <div class="modal modal-wide">
    <h2 class="modal-title" data-i18n="shop.title"></h2>
    <p class="modal-sub" data-i18n="shop.subtitle"></p>
    <div class="shop-money"><span data-i18n="phone.money"></span><b data-slot="shopMoney"></b></div>
    <div class="shop-list">
      ${shopItem('medkit', 'shop.medkit', 'shop.medkit.desc', 250)}
      ${shopItem('smg', 'shop.smg', 'shop.smg.desc', 1400)}
      ${shopItem('ammo', 'shop.ammo', 'shop.ammo.desc', 300)}
      ${shopItem('bribe', 'shop.bribe', 'shop.bribe.desc', 400)}
    </div>
    <footer class="modal-foot"><button data-nav class="btn" data-action="close"><span data-i18n="shop.close"></span></button></footer>
  </div>
</section>

<section class="screen screen-pause screen-modal" data-screen="pause">
  <div class="modal">
    <h2 class="modal-title" data-i18n="pause.title"></h2>
    <nav class="menu">
      <button data-nav class="btn btn-primary" data-action="resume"><span data-i18n="menu.continue"></span></button>
      <button data-nav class="btn" data-action="controls"><span data-i18n="menu.controls"></span></button>
      <button data-nav class="btn" data-action="settings"><span data-i18n="menu.settings"></span></button>
      <button data-nav class="btn" data-action="quit"><span data-i18n="menu.quit"></span></button>
    </nav>
    <footer class="modal-foot"><div class="prompts"></div></footer>
  </div>
</section>

<section class="screen screen-settings screen-modal" data-screen="settings">
  <div class="modal modal-wide">
    <h2 class="modal-title" data-i18n="settings.title"></h2>
    <div class="settings-grid">
      <fieldset><legend data-i18n="settings.audio"></legend>
        ${range('musicVolume', 'settings.music', 0, 1, 0.05)}
        ${range('sfxVolume', 'settings.sfx', 0, 1, 0.05)}
        ${toggle('muted', 'settings.mute')}
      </fieldset>
      <fieldset><legend data-i18n="settings.controls"></legend>
        ${range('sensitivity', 'settings.sensitivity', 0.2, 3, 0.1)}
        ${toggle('invertY', 'settings.invertY')}
      </fieldset>
      <fieldset><legend data-i18n="settings.display"></legend>
        <div class="row"><span data-i18n="settings.quality"></span><div class="seg" data-setting="quality">
          <button data-nav data-value="low" data-i18n="settings.quality.low"></button><button data-nav data-value="medium" data-i18n="settings.quality.medium"></button><button data-nav data-value="high" data-i18n="settings.quality.high"></button>
        </div></div>
        ${toggle('reducedMotion', 'settings.reducedMotion')}
      </fieldset>
    </div>
    <footer class="modal-foot">
      <button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button>
      <button data-nav class="btn btn-danger" data-action="reset"><span data-i18n="menu.reset"></span></button>
    </footer>
  </div>
</section>

<section class="screen screen-controls screen-modal" data-screen="controls">
  <div class="modal modal-wide">
    <h2 class="modal-title" data-i18n="controls.title"></h2>
    <dl class="controls-list">
      <div><dt data-i18n="controls.move"></dt><dd><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dd></div>
      <div><dt data-i18n="controls.look"></dt><dd>Mouse</dd></div>
      <div><dt data-i18n="controls.fire"></dt><dd><kbd>Clique esq.</kbd></dd></div>
      <div><dt data-i18n="controls.aim"></dt><dd><kbd>Clique dir.</kbd></dd></div>
      <div><dt data-i18n="controls.enter"></dt><dd><kbd>F</kbd></dd></div>
      <div><dt data-i18n="controls.sprint"></dt><dd><kbd>Shift</kbd></dd></div>
      <div><dt data-i18n="controls.phone"></dt><dd><kbd>M</kbd></dd></div>
      <div><dt data-i18n="controls.pause"></dt><dd><kbd>Esc</kbd></dd></div>
    </dl>
    <p class="controls-touch" data-i18n="controls.touch"></p>
    <footer class="modal-foot"><button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button></footer>
  </div>
</section>

<section class="screen screen-result screen-modal" data-screen="result">
  <div class="modal modal-result">
    <span class="result-kicker">Trampo</span>
    <h2 class="result-title modal-title"></h2>
    <p class="result-detail"></p>
    <b class="result-reward"></b>
    <nav class="menu menu-row"><button data-nav class="btn btn-primary" data-action="close"><span data-i18n="result.continue"></span></button></nav>
  </div>
</section>

<section class="screen screen-wasted" data-screen="wasted">
  <div class="wasted-box"><h2 class="wasted-title"></h2><p class="wasted-text"></p></div>
</section>`
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
