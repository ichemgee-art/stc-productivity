// Failed dynamic imports may remain rejected in the browser's module map.
// A single bounded reload obtains the current deployment and preserves the URL.
export const RELOAD_KEY = 'stc:route-module-reload'
export const RELOAD_COOLDOWN_MS = 120_000

export function isModuleLoadError(error) {
  const message = String(error?.message || error || '')
  return /(?:failed to (?:fetch|load) dynamically imported module|error loading dynamically imported module|importing a module script failed|failed to load module script|chunkloaderror|loading (?:css )?chunk .+ failed|unable to preload css)/i.test(message)
    || error?.name === 'ChunkLoadError'
}

export function recoverRouteModule(error, browser = typeof window === 'undefined' ? null : window, now = Date.now()) {
  if (!isModuleLoadError(error) || !browser || browser.navigator?.onLine === false) return false
  // Persist the guard before navigating. If storage is unavailable, let the
  // user retry explicitly instead of risking an automatic reload loop.
  try {
    const storage = browser.sessionStorage
    const last = storage.getItem(RELOAD_KEY)
    if (last !== null && Number.isFinite(Number(last)) && now - Number(last) < RELOAD_COOLDOWN_MS) return false
    storage.setItem(RELOAD_KEY, String(now))
    browser.location.reload()
    return true
  } catch {
    return false
  }
}

export async function loadRouteModule(importer, browser) {
  try {
    return await importer()
  } catch (error) {
    recoverRouteModule(error, browser)
    // If navigation is blocked or the new version is also unavailable, the
    // error boundary can show an actionable message rather than get stuck.
    throw error
  }
}
