import { miniBounds, dropEdge, sides } from './floating.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { menuPanel } from './panel.mjs'
import { switchService } from './service.mjs'
import {
  app,
  BaseWindow,
  WebContentsView,
  Menu,
  ipcMain,
  powerMonitor,
  protocol,
  session,
  shell,
  screen,
} from 'electron'
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { join, delimiter } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
const mac = process.platform === 'darwin'
const base = 'sinan://app/'
const port = Number(process.env.COUNCIL_PORT || 47831)
const windows = process.platform === 'win32'
let captionColor = '#182c35'
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('无效服务端口')
const service = 'http://127.0.0.1:' + port
const resources = join(process.resourcesPath, 'codex-council')
const files = new Map([
  ['/', ['public/index.html', 'text/html;charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/app.css', ['public/app.css', 'text/css']],
  ['/compass.svg', ['assets/compass.svg', 'image/svg+xml']],
])
const headers = { 'x-council': '1' }
const security = {
  'content-security-policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https: http:; media-src 'self' data:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
}
let win,
  primary,
  overlay,
  view,
  panel,
  quitting = false,
  mode = 'main',
  starting
let anchor, mini, drag, expanded
const validPoint = (p) =>
  Number.isFinite(p?.x) && Number.isFinite(p?.y) && Math.abs(p.x) < 1e6 && Math.abs(p.y) < 1e6
const center = (b) => ({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) })
const positionFile = () => join(app.getPath('userData'), 'mini-position.json')
function restoreMini() {
  try {
    const saved = JSON.parse(readFileSync(positionFile(), 'utf8'))
    if (validPoint(saved) && (!saved.edge || sides.includes(saved.edge))) mini = saved
  } catch {
    // First use or an invalid preference: collapse near the floating bar.
  }
}
function placeMini(point, edge, area, save = false) {
  const bounds = miniBounds(area, point, view.webContents.getZoomFactor(), edge)
  overlay.setBounds(bounds)
  mini = { ...center(bounds), edge }
  view.webContents.send('sinan:command', { edge })
  if (save) {
    try {
      writeFileSync(positionFile(), JSON.stringify(mini))
    } catch {
      console.warn('无法保存悬浮窗位置')
    }
  }
}
function moveMini(p) {
  if (mode !== 'mini' || !mini) return
  if (process.platform === 'win32' && p?.phase === 'press') {
    overlay.setIgnoreMouseEvents(false)
    drag = { origin: screen.getCursorScreenPoint() }
    return
  }
  if (p?.phase === 'dock' && sides.includes(p.edge)) {
    drag = null
    placeMini(mini, p.edge, screen.getDisplayNearestPoint(mini).workArea, true)
    return
  }
  if (p?.phase === 'cancel') {
    drag = null
    placeMini(mini, mini.edge, screen.getDisplayNearestPoint(mini).workArea)
    return
  }
  // Moving the transparent Windows host can produce more pointer moves.
  // Sample the cursor independently, in the window's display-independent units.
  if (drag?.origin && (p?.phase === 'move' || p?.phase === 'drop')) {
    const cursor = screen.getCursorScreenPoint()
    const { origin, last } = drag
    if (!last) {
      if (Math.hypot(cursor.x - origin.x, cursor.y - origin.y) < 4) {
        if (p.phase === 'drop') {
          drag = null
          command({ mode: 'float' })
        }
        return
      }
      drag.dx = mini.edge ? 0 : mini.x - origin.x
      drag.dy = mini.edge ? 0 : mini.y - origin.y
      view.webContents.send('sinan:command', { miniDragging: true })
    } else if (p.phase === 'move' && last.x === cursor.x && last.y === cursor.y) return
    drag.last = cursor
    p = { phase: p.phase, ...cursor }
  }
  if (!validPoint(p)) return
  if (p.phase === 'start') {
    overlay.setIgnoreMouseEvents(false)
    drag = { dx: mini.edge ? 0 : mini.x - p.x, dy: mini.edge ? 0 : mini.y - p.y }
    return
  }
  if (!drag) return
  const point = { x: Math.round(p.x + drag.dx), y: Math.round(p.y + drag.dy) }
  const zoom = view.webContents.getZoomFactor()
  if (p.phase === 'move') {
    const half = Math.round(64 * zoom)
    if (drag.origin) {
      // setPosition reuses rounded bounds, which can grow by a DIP at fractional scales.
      const size = Math.ceil(128 * zoom)
      overlay.setBounds({ x: point.x - half, y: point.y - half, width: size, height: size })
    } else overlay.setPosition(point.x - half, point.y - half)
  } else if (p.phase === 'drop') {
    drag = null
    const area = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea
    placeMini(point, dropEdge(area, point, p, zoom), area, true)
  }
}
function startService() {
  if (starting) return starting
  starting = (async () => {
    const status = await fetch(service + '/api/status', {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    }).catch(() => null)
    if (status) {
      if ((await status.json()).service !== 'codex-council') throw Error('服务端口已占用')
      return
    }
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    if (mac)
      env.PATH = [env.PATH, join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
        .filter(Boolean)
        .join(delimiter)
    await promisify(execFile)(process.execPath, [join(resources, 'council.mjs'), 'start'], {
      env,
      windowsHide: true,
      timeout: 12000,
    })
  })()
    .catch((e) => console.error('司南服务未启动', e.message))
    .finally(() => {
      starting = null
    })
  return starting
}
// Serve only our own signed renderer. The service provides data, never scripts or navigation.
async function handle(request) {
  const { pathname } = new URL(request.url)
  const { method } = request
  if (request.url !== base + pathname.slice(1)) return new Response(null, { status: 403 })
  const asset = files.get(pathname)
  if (asset && method === 'GET')
    return new Response(await readFile(join(resources, asset[0])), {
      headers: { ...security, 'content-type': asset[1] },
    })
  if (
    !/^\/api\/[a-z]+$/.test(pathname) ||
    !['GET', 'POST'].includes(method) ||
    request.headers.get('x-council') !== '1'
  )
    return new Response(null, { status: 403 })
  const h = new Headers(headers)
  for (const k of ['if-none-match', 'content-type'])
    if (request.headers.has(k)) h.set(k, request.headers.get(k))
  const res = await fetch(service + pathname, {
    method,
    headers: h,
    redirect: 'error',
    signal: request.signal,
    body: method === 'POST' ? await request.arrayBuffer() : undefined,
  })
  return new Response(res.body, {
    status: res.status,
    headers: { ...security, 'content-type': res.headers.get('content-type') || 'application/json' },
  })
}
function fitView() {
  // A minimized Windows host reports 0 x 0. Restoring it need not emit resize.
  if (quitting || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return false
  const { width, height } = win.getContentBounds()
  if (width <= 0 || height <= 0) return false
  const current = view.getBounds()
  if (current.width !== width || current.height !== height || current.x || current.y)
    view.setBounds({ x: 0, y: 0, width, height })
  return true
}
let refreshTimer
function refreshView() {
  if (quitting || win.isDestroyed() || view.webContents.isDestroyed()) return
  clearTimeout(refreshTimer)
  // Native visibility and client bounds can settle in different events.
  // Never poll a hidden window or apply a stale callback to a new owner.
  const host = win
  function sync(remaining) {
    if (quitting || host !== win || host.isDestroyed() || view.webContents.isDestroyed()) return
    if (fitView()) view.webContents.invalidate()
    else if (remaining && host.isVisible() && !host.isMinimized())
      refreshTimer = setTimeout(() => sync(remaining - 1), 50)
  }
  sync(4)
}
function show() {
  if (!win || quitting) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  view.webContents.focus()
  refreshView()
}
function floatBounds(next) {
  const { workArea: area } = mini
    ? screen.getDisplayNearestPoint(mini)
    : screen.getDisplayMatching(anchor || primary.getBounds())
  const zoom = view.webContents.getZoomFactor()
  const width = Math.min(area.width, Math.ceil(865 * zoom))
  const compact = next === 'float'
  const height = Math.min(area.height, Math.ceil((compact ? 214 : 556) * zoom))
  // Keep the input bar over its compact anchor and open into the work area.
  const x = mini ? mini.x - width / 2 : (anchor?.x ?? area.x + (area.width - width) / 2)
  const y = mini ? mini.y - Math.round(44 * zoom) : (anchor?.y ?? area.y + 60)
  return {
    x: Math.max(area.x, Math.min(Math.round(x), area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height,
  }
}
function command(data) {
  if (!win || view.webContents.isLoadingMainFrame()) return
  panel?.hide()
  const next = data.mode
  if (next && next !== mode) {
    overlay.setIgnoreMouseEvents(false)
    const target = next === 'main' ? primary : overlay
    if (win === overlay) {
      drag = null
      anchor = overlay.getBounds()
      if (mode !== 'mini' && expanded && (anchor.x !== expanded.x || anchor.y !== expanded.y)) {
        // A manual move of the expanded panel supersedes the old compact anchor.
        mini = null
      }
    }
    // A single renderer owns the composer, drafts and live streams. Move it
    // between opaque native chrome and a separate, fixed-size transparent panel.
    if (win !== target) {
      win.hide()
      win.contentView.removeChildView(view)
      win = target
      win.contentView.addChildView(view)
    }
    mode = next
    if (next === 'mini') {
      const point = mini || center(anchor || primary.getBounds())
      if (!mini && anchor) point.y = anchor.y + Math.round(44 * view.webContents.getZoomFactor())
      placeMini(point, mini?.edge ?? null, screen.getDisplayNearestPoint(point).workArea)
    } else if (win === overlay) {
      overlay.setBounds(floatBounds(next))
      expanded = overlay.getBounds()
    }
  }
  view.webContents.send('sinan:command', data)
  show()
}
const action = (label, data, accelerator) => ({ label, accelerator, click: () => command(data) })
const main = action('显示主窗口', { mode: 'main' }, 'CmdOrCtrl+1')
const floating = action('打开悬浮窗', { mode: 'float' }, 'CmdOrCtrl+2')
const settings = action('司南设置…', { mode: 'main', page: 'settings' }, 'CmdOrCtrl+,')
const create = action('新对话', { mode: 'main', page: 'new' }, 'CmdOrCtrl+N')
const sep = { type: 'separator' }
function watchHost(host) {
  host.on('resize', () => {
    if (host === win) fitView()
  })
  for (const event of ['show', 'restore', 'focus']) {
    host.on(event, () => {
      if (host === win) refreshView()
    })
  }
  host.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      host.hide()
    }
  })
  return host
}
function mainWindow(bounds) {
  return watchHost(
    new BaseWindow({
      width: 1260,
      height: 826,
      ...bounds,
      minWidth: 620,
      minHeight: 450,
      show: false,
      title: '司南',
      autoHideMenuBar: !mac,
      ...(windows
        ? {
            titleBarStyle: 'hidden',
            titleBarOverlay: { color: '#00000000', symbolColor: captionColor, height: 36 },
          }
        : {}),
      ...(mac ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 20 } } : {}),
    }),
  )
}
// Windows may keep presenting white pixels even when Chromium has a valid
// document. Replace just that native surface, retaining the live renderer.
function replacePrimary() {
  if (quitting || win !== primary || primary.isMinimized() || !primary.isVisible()) return
  const old = primary
  const bounds = old.getNormalBounds()
  const next = mainWindow(bounds)
  // At fractional scales two adjacent DIP sizes can round to the same
  // native frame. Correct the last request while the new host is hidden.
  const requested = { ...bounds }
  for (let attempt = 0; attempt < 3; attempt++) {
    next.setBounds(requested)
    const actual = next.getBounds()
    if (actual.width === bounds.width && actual.height === bounds.height) break
    requested.width += bounds.width - actual.width
    requested.height += bounds.height - actual.height
  }
  const maximized = old.isMaximized()
  const fullscreen = old.isFullScreen()
  old.contentView.removeChildView(view)
  next.contentView.addChildView(view)
  primary = win = next
  if (maximized) next.maximize()
  if (fullscreen) next.setFullScreen(true)
  show()
  old.destroy()
}
const repair =
  process.platform === 'win32'
    ? [
        {
          id: 'repair-display',
          label: '恢复主窗口显示',
          accelerator: 'Ctrl+Shift+R',
          click: () => {
            command({ mode: 'main' })
            replacePrimary()
          },
        },
      ]
    : []
function start() {
  protocol.handle('sinan', handle)
  session.defaultSession.setPermissionRequestHandler((_, __, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const webPreferences = {
    preload: join(import.meta.dirname, 'preload.cjs'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
  }
  primary = mainWindow()
  overlay = watchHost(
    new BaseWindow({
      show: false,
      title: '司南',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      fullscreenable: false,
      maximizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      autoHideMenuBar: true,
    }),
  )
  if (!mac) overlay.setMenu(null)
  win = primary
  view = new WebContentsView({ webPreferences })
  view.setBackgroundColor('#00000000')
  primary.contentView.addChildView(view)
  view.webContents.on('will-navigate', (e) => e.preventDefault())
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {})
    return { action: 'deny' }
  })
  // Reconcile an already visible window. Hidden windows wait for 'show'.
  powerMonitor.on('resume', refreshView)
  powerMonitor.on('unlock-screen', refreshView)
  app.on('will-quit', () => {
    clearTimeout(refreshTimer)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  })
  panel = menuPanel({
    base,
    webPreferences,
    command,
    actions: [
      action('CEO 办公室', { mode: 'main', page: 'office' }),
      create,
      main,
      floating,
      settings,
      ...repair,
      sep,
      { label: '退出司南客户端', role: 'quit' },
    ],
  })
  function listen(channel, fn) {
    ipcMain.on('sinan:' + channel, (event, payload) => {
      if (event.senderFrame === view.webContents.mainFrame && event.senderFrame.url === base) fn(payload)
    })
  }
  listen('mode', (mode) => {
    if (['main', 'float', 'tree', 'chat', 'mini'].includes(mode)) command({ mode })
  })
  if (windows)
    listen('caption', (dark) => {
      captionColor = dark ? '#eef5f9' : '#182c35'
      primary.setTitleBarOverlay({ symbolColor: captionColor })
    })
  restoreMini()
  listen('mini', moveMini)
  function refit() {
    if (win === primary) return refreshView()
    if (drag) return
    if (mode === 'mini') placeMini(mini, mini.edge, screen.getDisplayNearestPoint(mini).workArea)
    else {
      overlay.setBounds(floatBounds(mode))
      expanded = overlay.getBounds()
    }
  }
  listen('zoom', refit)
  screen.on('display-removed', refit)
  screen.on('display-metrics-changed', refit)
  listen('retry', startService)
  listen('summary', panel.refresh)
  listen('pass', (pass) => {
    if (win === overlay && !drag) overlay.setIgnoreMouseEvents(pass === true, { forward: true })
  })
  ipcMain.handle('sinan:switch', async (event) => {
    if (event.senderFrame !== view.webContents.mainFrame || event.senderFrame.url !== base)
      return '无效来源'
    try {
      await switchService(port, startService)
      return '已连接桌面版服务。'
    } catch (e) {
      return e.message
    }
  })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac
        ? [
            {
              label: '司南',
              submenu: [{ role: 'about' }, settings, sep, { role: 'hide' }, { role: 'quit' }],
            },
          ]
        : []),
      {
        label: '文件',
        submenu: [
          create,
          ...(mac ? [] : [settings]),
          sep,
          { role: 'close' },
          ...(mac ? [] : [{ role: 'quit' }]),
        ],
      },
      { role: 'editMenu' },
      {
        label: '显示',
        submenu: [
          main,
          floating,
          ...repair,
          {
            id: 'tray',
            label: mac ? '显示菜单栏面板' : '显示托盘面板',
            accelerator: 'CmdOrCtrl+3',
            click: panel.toggle,
          },
          sep,
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]),
  )
  startService()
    .then(() => view.webContents.loadURL(base))
    .then(show)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'sinan', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ])
  app.on('second-instance', show)
  app.on('activate', show)
  app.on('before-quit', () => {
    quitting = true
  })
  app.whenReady().then(start)
}
