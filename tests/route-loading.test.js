import test from 'node:test'
import assert from 'node:assert/strict'
import { isModuleLoadError, recoverRouteModule, loadRouteModule, RELOAD_KEY, RELOAD_COOLDOWN_MS } from '../src/lib/routeLoading.js'

function fakeBrowser(store = new Map(), online = true) {
  let reloads = 0
  return {
    navigator: { onLine: online },
    sessionStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    location: { href: 'https://example.test/productivity?cycle=2027-01#row', reload: () => { reloads += 1 } },
    get reloads() { return reloads },
  }
}

const stale = new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/ProductivityPage-old.js')

test('recognizes browser and Vite module load failures only', () => {
  for (const error of [stale, new Error('Importing a module script failed.'), new Error('error loading dynamically imported module'), new Error('Unable to preload CSS for /assets/style.css'), { name: 'ChunkLoadError' }, new Error('Loading chunk 123 failed')]) assert.equal(isModuleLoadError(error), true)
  for (const error of [new Error('Failed to fetch'), new Error('Cannot read properties of undefined'), new Error('permission denied'), null]) assert.equal(isModuleLoadError(error), false)
})

test('stale route automatically reloads the same URL once, even across reloads', () => {
  const storage = new Map()
  const first = fakeBrowser(storage)
  const url = first.location.href
  assert.equal(recoverRouteModule(stale, first, 10_000), true)
  assert.equal(first.reloads, 1)
  assert.equal(first.location.href, url)
  assert.equal(storage.get(RELOAD_KEY), '10000')
  assert.equal(recoverRouteModule(stale, first, 10_001), false)
  const nextDocument = fakeBrowser(storage)
  assert.equal(recoverRouteModule(stale, nextDocument, 10_002), false)
  assert.equal(nextDocument.reloads, 0)
  assert.equal(recoverRouteModule(stale, nextDocument, 10_000 + RELOAD_COOLDOWN_MS), true)
  assert.equal(nextDocument.reloads, 1)
})

test('offline, runtime, and inaccessible storage failures do not trigger reload loops', () => {
  const browser = fakeBrowser(new Map(), false)
  assert.equal(recoverRouteModule(stale, browser), false)
  browser.navigator.onLine = true
  assert.equal(recoverRouteModule(new Error('Invalid project'), browser), false)
  Object.defineProperty(browser, 'sessionStorage', { get() { throw new Error('blocked') } })
  assert.equal(recoverRouteModule(stale, browser), false)
  assert.equal(browser.reloads, 0)
})

test('route loader returns modules and surfaces an actionable error when recovery cannot proceed', async () => {
  const browser = fakeBrowser()
  const module = { default: () => null }
  assert.equal(await loadRouteModule(async () => module, browser), module)
  await assert.rejects(loadRouteModule(async () => { throw stale }, browser), stale)
  assert.equal(browser.reloads, 1)
  await assert.rejects(loadRouteModule(async () => { throw stale }, browser), stale)
  assert.equal(browser.reloads, 1)
})
