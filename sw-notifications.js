self.__RELOAD_OPEN_PAGES = true
// Imported by the generated service worker (vite.config.ts → workbox.importScripts). Four jobs:
//  - `fetch` for NAVIGATIONS: network first, so opening the site always shows the latest deploy (D48). Until 2026-11-30 the
//    customer shell came from the precache (workbox navigateFallback): instant, but an open after a deploy showed the OLD
//    app and only the open after that the new one — on a phone that keeps the tab alive that could take days. Now the HTML
//    is fetched (no-store: GitHub Pages lets browsers keep it for 10 minutes); the precached shell answers only when the
//    network fails or takes longer than SHELL_TIMEOUT_MS — index.html for the customer app, kuhinja.html for /kuhinja…
//    (it carries the kitchen manifest iOS needs). Everything else (hashed assets, photos) stays cache first.
//  - `activate` of an UPDATE, demo sites only: open pages are reloaded into the new version (see below why not on live ones).
//  - `push`: a Web Push message from the Cloud Function `kitchenPush` (data-only payload { title, body, tag, url }) → show it,
//    unless a kitchen tab is on screen (that tab rings and shows its own notification; a focused window also exempts us
//    from Chrome's "site updated in the background" placeholder). The tag per order collapses duplicates.
//  - `notificationclick`: focus the open kitchen tab, or open one.
const kitchenUrl = () => self.registration.scope + 'kuhinja'
const scopePath = () => new URL(self.registration.scope).pathname
const SHELL_TIMEOUT_MS = 3500

/** The page from the network; the precached shell when the network is down or too slow to wait for. */
async function freshOrShell(url, shell) {
  const cached = () => caches.match(shell, { ignoreSearch: true })
  const network = fetch(url, { cache: 'no-store', credentials: 'same-origin' }).then((res) => {
    // the host is down or broken: the cached shell is the better answer
    if (res.status >= 500) throw new Error(`HTTP ${res.status}`)
    // GitHub Pages answers the app's deep links (/korpa, /porudzbina/…) with its 404 page — which IS the app (404.html is a
    // copy of index.html, scripts/tenant.mjs). Hand it on as the page it is, as the precached shell used to be.
    const appShell = res.status === 404 && (res.headers.get('content-type') || '').includes('text/html')
    // (and a navigation may not be answered with a redirected response: re-wrapping clears that too)
    return appShell || res.redirected ? new Response(res.body, { status: appShell ? 200 : res.status, statusText: appShell ? 'OK' : res.statusText, headers: res.headers }) : res
  })
  let timer
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), SHELL_TIMEOUT_MS)
  })
  try {
    const first = await Promise.race([network, slow])
    if (first) return first
    // slow network: show what we have; with nothing cached, keep waiting
    return (await cached()) || (await network)
  } catch {
    return (await cached()) || Response.error()
  } finally {
    clearTimeout(timer)
    network.catch(() => undefined) // a late failure after the shell was served is nobody's problem
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.mode !== 'navigate' || req.method !== 'GET') return
  const base = scopePath()
  const path = new URL(req.url).pathname
  if (!path.startsWith(base)) return
  event.respondWith(freshOrShell(req.url, base + (path.startsWith(base + 'kuhinja') ? 'kuhinja.html' : 'index.html')))
  // workbox's precache route would answer the same request from the cache (/ → index.html, /kuhinja → kuhinja.html)
  event.stopImmediatePropagation()
})

// A new version replaces an older worker (not the first install). Pages running the current app notice that themselves and
// reload when it interrupts nothing (src/lib/fresh.ts). Pages loaded BEFORE the app knew how (deploys up to 2026-11-30) cannot:
// they would show the old app until their next open. On DEMO sites the worker reloads those too — a tester or a prospect must
// see what was just deployed, and nobody there can lose an order. On LIVE sites it never does: a worker only knows the URL a
// page was loaded with, not the screen it is on now (pushState does not reach Client.url), so it cannot tell a customer who is
// browsing from one who is typing an address. The flag is written into this file by vite.config.ts (tenant stage).
// The reload is fired, not awaited: the navigation it starts is answered by THIS worker, which only answers once it has
// finished activating — waiting for it inside `activate` would wait forever.
let replacesOlder = false
self.addEventListener('install', () => {
  replacesOlder = !!self.registration.active
})
self.addEventListener('activate', (event) => {
  if (!replacesOlder || self.__RELOAD_OPEN_PAGES !== true) return
  event.waitUntil(
    (async () => {
      await self.clients.claim()
      const list = await self.clients.matchAll({ type: 'window' })
      for (const c of list) {
        // the kitchen board is never reloaded under the staff (its alert sound is unlocked by a tap)
        if (c.navigate && !new URL(c.url).pathname.startsWith(scopePath() + 'kuhinja')) c.navigate(c.url).catch(() => undefined)
      }
    })(),
  )
})

self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { data: { body: event.data ? event.data.text() : '' } }
  }
  // FCM wraps the message: data-only arrives as { data }, a notification message as { notification }
  const d = payload.data || payload.notification || payload
  const title = d.title || 'Nova narudžbina'
  const url = d.url && d.url.startsWith(self.registration.scope) ? d.url : kitchenUrl()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const onScreen = list.some((c) => c.url.includes('/kuhinja') && c.visibilityState === 'visible')
      if (onScreen) return undefined
      return self.registration.showNotification(title, {
        body: d.body || '',
        tag: d.tag || 'kitchen-order',
        renotify: true,
        requireInteraction: true,
        icon: self.registration.scope + 'icon-512.png',
        badge: self.registration.scope + 'icon-512.png',
        vibrate: [300, 120, 300, 120, 600],
        data: { url },
      })
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = (event.notification.data && event.notification.data.url) || kitchenUrl()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.includes('/kuhinja'))
      if (open) return open.focus()
      return self.clients.openWindow(target)
    }),
  )
})
