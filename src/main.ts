import './styles/main.css'
import { Audio } from './engine/audio'
import { Assets } from './engine/assets'
import { I18n } from './engine/i18n'
import { Input } from './engine/input'
import { GameLoop } from './engine/loop'
import { SaveStore, type SaveData } from './engine/save'
import { Game } from './game/game'
import { TouchControls } from './ui/touch'
import { Ui } from './ui/ui'
import type { BabylonRuntime } from './babylon/runtime'

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!
  const save = new SaveStore()
  const i18n = new I18n()
  const input = new Input(canvas)
  const audio = new Audio()
  const assets = new Assets()
  const ui = new Ui(i18n, save, audio, input, {
    play: () => startGame(),
    resume: () => resumeGame(),
    quit: () => quitGame(),
    close: () => game?.closeOverlay(),
    settings: patch => applySettings(patch),
    startMission: id => { if (game?.startMission(id)) ui.show('hud') },
    buy: item => {
      const bought = game?.buy(item) ?? false
      if (game) ui.setShop({ money: game.progress.money, smgOwned: game.progress.smgOwned, wanted: game.hud().wanted })
      return bought
    },
    resetProgress: () => {
      save.reset()
      window.location.reload()
    },
  })

  let game: Game | undefined
  let babylon: BabylonRuntime | undefined
  let loop: GameLoop | undefined
  let lockLostAt = 0

  const applySettings = (patch: Partial<SaveData>): void => {
    const qualityChanged = patch.quality !== undefined && patch.quality !== save.data.quality
    save.update(patch)
    input.sensitivity = save.data.sensitivity
    input.invertY = save.data.invertY
    audio.setVolumes(save.data.musicVolume, save.data.sfxVolume, save.data.muted)
    if (game) {
      game.reducedMotion = save.data.reducedMotion
      if (qualityChanged) game.setQuality(save.data.quality)
    }
    ui.refreshSettings()
  }

  const startGame = (): void => {
    if (!game) return
    audio.unlock()
    game.start()
    babylon?.start()
    ui.setPhone(game.missionList())
    ui.show('hud')
    loop?.resetAccumulator()
    input.lockPointer()
  }

  const pauseGame = (): void => {
    if (game?.mode !== 'playing') return
    game.pause()
    babylon?.pause()
    ui.show('pause')
    input.unlockPointer()
  }

  const resumeGame = (): void => {
    if (game?.mode !== 'paused') return
    game.resume()
    babylon?.resume()
    ui.show('hud')
    loop?.resetAccumulator()
    input.lockPointer()
  }

  const quitGame = (): void => {
    game?.toTitle()
    babylon?.pause()
    ui.show('title')
    input.unlockPointer()
  }

  ui.show('boot')
  applySettings(save.data)
  const [{ Renderer, suggestQuality }, physics] = await Promise.all([
    import('./engine/renderer'),
    import('./engine/physics'),
    document.fonts.ready,
  ])
  await physics.initPhysics()
  if (save.data.quality === 'high' && matchMedia('(pointer: coarse)').matches) applySettings({ quality: suggestQuality() })

  const renderer = new Renderer(canvas, save.data.quality)
  const babylonMode = new URLSearchParams(location.search).get('engine') !== 'three'
  if (babylonMode) {
    try {
      await loadBabylonScripts()
      const { BabylonRuntime } = await import('./babylon/runtime')
      const babylonCanvas = document.querySelector<HTMLCanvasElement>('#babylon-game')!
      babylon = new BabylonRuntime(babylonCanvas, input)
      document.body.classList.add('babylon-mode')
    } catch (error) {
      console.warn('GTA-7: Babylon.js indisponível; mantendo renderizador Three.js.', error)
    }
  }
  const playerAsset = await assets.gltf(new URL('../assets/models/gta7-player-q-basechars-superhero-male-fullbody.glb', import.meta.url).href).then(gltf => gltf.scene).catch(error => {
    console.warn('GTA-7: personagem GLB indisponível; usando modelo procedural.', error)
    return undefined
  })
  game = new Game(renderer, input, audio, {
    toast: (text, kind) => ui.toast(text, kind),
    prompt: text => ui.prompt(text),
    phone: open => { if (open) { ui.setPhone(game!.missionList()); ui.show('phone') } else if (ui.screen === 'phone') ui.show('hud') },
    shop: open => { if (open) { ui.setShop({ money: game!.progress.money, smgOwned: game!.progress.smgOwned, wanted: game!.hud().wanted }); ui.show('shop') } else if (ui.screen === 'shop') ui.show('hud') },
    result: (kind, title, detail, reward) => ui.showResult(kind, title, detail, reward),
    wasted: () => ui.showWasted(game!.hud().wanted > 0 ? 'busted' : 'wasted'),
    save: data => save.update(data),
  }, { money: save.data.money, missions: save.data.missions, smgOwned: save.data.smgOwned, ammo: save.data.ammo }, { player: playerAsset })
  game.reducedMotion = save.data.reducedMotion
  ui.initMinimap({ roads: game.mapData().roads, blocks: game.mapData().blocks, beach: game.mapData().beach, morro: game.mapData().morro, landmarks: game.landmarks(), bounds: game.mapData().bounds })

  loop = new GameLoop({
    beforeFrame: seconds => input.update(seconds),
    step: dt => {
      babylon?.step(dt)
      game!.step(dt)
    },
    render: (alpha, seconds) => {
      const g = game!
      if (input.consume('pause') && performance.now() - lockLostAt > 300) {
        if (g.mode === 'playing') pauseGame()
        else if (g.mode === 'paused' && ui.screen === 'pause') resumeGame()
      }
      ui.frame(seconds)
      loop!.paused = g.mode === 'paused'
      g.render(alpha, seconds)
      if (g.mode === 'playing' || g.mode === 'paused') ui.updateHud(g.hud(), g.mapState())
    },
  })
  loop.start()

  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && game?.mode === 'playing' && input.method === 'keyboard') {
      lockLostAt = performance.now()
      pauseGame()
    }
  })
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame() })
  window.addEventListener('game:pause', pauseGame)
  canvas.addEventListener('click', () => { if (game?.mode === 'playing') input.lockPointer() })
  new TouchControls(document.getElementById('ui')!, input, () => game?.mode === 'playing')
  window.setTimeout(() => ui.show('title'), 250)
  ;(window as unknown as { __game: unknown }).__game = { game, babylon, ui, input, save }
}

async function loadBabylonScripts(): Promise<void> {
  if (window.BABYLON?.SceneLoader) return
  const load = (src: string): Promise<void> => new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`Falha ao carregar ${src}`))
    document.head.appendChild(script)
  })
  await Promise.race([
    load('https://cdn.babylonjs.com/babylon.js').then(() => load('https://cdn.babylonjs.com/loaders/babylonjs.loaders.min.js')),
    new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('Babylon.js CDN excedeu o tempo limite')), 60000)),
  ])
}

boot().catch(err => {
  console.error(err)
  const el = document.getElementById('ui')
  if (el) el.innerHTML = `<div class="fatal">Falha ao iniciar: ${String((err as Error)?.message ?? err).replace(/[<>&]/g, '')}</div>`
})
