// Smoke test for the current GTA-7 milestone.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const engine = process.env.SMOKE_ENGINE ?? 'three'
const url = `http://127.0.0.1:${port}/?engine=${encodeURIComponent(engine)}`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' })
let browser
const guard = setTimeout(() => fail('timed out'), 120_000)

function cleanup() { clearTimeout(guard); try { server.kill('SIGTERM') } catch {} }
async function fail(message) {
  console.error(`smoke: FAIL — ${message}`)
  await browser?.close().catch(() => {})
  cleanup()
  process.exit(1)
}
async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try { if ((await fetch(url)).ok) return } catch {}
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error('preview server did not start')
}
async function openGame(context, errors) {
  const page = await context.newPage()
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  page.on('pageerror', error => errors.push(String(error)))
  page.on('response', response => response.status() >= 400 && errors.push(`HTTP ${response.status()} ${response.url()}`))
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('[data-screen="title"]')?.classList.contains('is-active'), undefined, { timeout: 90_000 })
  return page
}
function state(page) {
  return page.evaluate(() => {
    const { game, babylon } = window.__game
    const p = babylon?.player?.position ?? game.player.root.position
    return { mode: game.mode, babylon: Boolean(babylon), pos: { x: p.x, y: p.y, z: p.z } }
  })
}

try {
  await waitForServer()
  browser = await chromium.launch({ args: ['--ignore-gpu-blocklist'], executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium' }).catch(() => chromium.launch({ args: ['--ignore-gpu-blocklist'], channel: 'chrome' }))
  const errors = []

  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await openGame(desktop, errors)
  if (engine === 'babylon') {
    const diagnostics = await page.evaluate(() => ({
      babylonMode: document.body.classList.contains('babylon-mode'),
      sceneLoader: Boolean(window.BABYLON?.SceneLoader),
    }))
    if (!diagnostics.babylonMode || !diagnostics.sceneLoader) throw new Error(`Babylon failed to initialize: ${JSON.stringify(diagnostics)}`)
  }
  await page.screenshot({ path: `${out}/01-title.png` })
  await page.click('[data-action="play"]')
  await page.waitForSelector('[data-screen="hud"].is-active')
  const before = await state(page)
  await page.keyboard.down('KeyW')
  // Allow the first render/shader compilation to settle on slower mobile-like GPUs.
  await page.waitForTimeout(1200)
  await page.keyboard.up('KeyW')
  await page.waitForTimeout(300)
  const after = await state(page)
  await page.screenshot({ path: `${out}/02-gameplay.png` })
  const moved = Math.hypot(after.pos.x - before.pos.x, after.pos.z - before.pos.z)
  if (after.mode !== 'playing') throw new Error(`expected playing, got ${after.mode}`)
  if (engine === 'babylon' && !after.babylon) throw new Error('Babylon runtime was not exposed')
  if (moved < 1) throw new Error(`player barely moved (${moved.toFixed(2)} m)`)

  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  await page.screenshot({ path: `${out}/03-pause.png` })
  await page.click('[data-screen="pause"] [data-action="settings"]')
  await page.waitForSelector('[data-screen="settings"].is-active')
  await page.screenshot({ path: `${out}/04-settings.png` })
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="pause"].is-active')
  if ((await state(page)).mode !== 'paused') throw new Error('settings escape unexpectedly resumed the game')
  await desktop.close()

  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const phonePage = await openGame(phone, errors)
  await phonePage.tap('[data-action="play"]')
  await phonePage.waitForSelector('[data-screen="hud"].is-active')
  await phonePage.waitForTimeout(800)
  await phonePage.screenshot({ path: `${out}/05-phone-hud.png` })
  if (!(await phonePage.locator('#minimap').count())) throw new Error('circular minimap canvas is missing')
  await phone.close()

  if (errors.length) throw new Error(`console errors:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log(`smoke: OK — moved ${moved.toFixed(1)} m; screenshots in ${out}/`)
} catch (error) {
  await fail(error?.message ?? String(error))
}
