import { BrowserWindow, ipcMain, Menu, nativeImage, screen, Tray } from 'electron'
import { join } from 'node:path'

const mac = process.platform === 'darwin'
function icon(count) {
  const image = nativeImage.createFromPath(
    join(import.meta.dirname, mac ? 'tray-' + Math.min(count, 10) + '@2x.png' : 'tray.png'),
  )
  if (mac) image.setTemplateImage(true)
  return image
}

// The menu panel receives only the current organization's display rows. Resolve
// clicks against the latest snapshot, even if a decision has just been handled.
export function menuPanel({ base, webPreferences, command, actions }) {
  const tray = new Tray(icon(0))
  let popup,
    key,
    snapshot = { name: '司南', online: false, count: 0, rows: [] }
  let height = 240
  function refresh(next) {
    const digest = JSON.stringify(next)
    if (key === digest) return
    key = digest
    if (mac && next.count !== snapshot.count) tray.setImage(icon(next.count))
    snapshot = next
    tray.setToolTip(
      next.name + (next.online ? ' · 服务在线' : ' · 离线') + ' · ' + next.count + ' 项待决策',
    )
    if (popup && !popup.webContents.isLoadingMainFrame()) popup.webContents.send('sinan:command', next)
  }
  function place() {
    const rect = tray.getBounds()
    const point = screen.getCursorScreenPoint()
    const x = rect.width ? rect.x + Math.round(rect.width / 2) : point.x
    const y = rect.height ? rect.y : point.y
    const area = screen.getDisplayNearestPoint({ x, y }).workArea
    const width = Math.min(338, area.width)
    const h = Math.min(height, area.height - 20)
    const top = y < area.y + area.height / 2
    popup.setBounds({
      width,
      height: h,
      x: Math.max(area.x + 6, Math.min(x - Math.round(width / 2), area.x + area.width - width - 6)),
      y: Math.max(
        area.y + 6,
        Math.min(top ? y + rect.height + 6 : y - h - 6, area.y + area.height - h - 6),
      ),
    })
  }
  function toggle() {
    if (popup?.isVisible()) return popup.hide()
    if (!popup) {
      popup = new BrowserWindow({
        width: 338,
        height,
        show: false,
        transparent: true,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        webPreferences: { ...webPreferences, additionalArguments: ['--sinan-panel'] },
      })
      popup.setMenu(null)
      popup.on('closed', () => {
        popup = null
      })
      popup.on('blur', () => popup?.hide())
      popup.webContents.on('will-navigate', (e) => e.preventDefault())
      popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      popup.webContents.on('before-input-event', (_, input) => {
        if (input.key === 'Escape') popup?.hide()
      })
      popup.loadURL(base)
      return
    }
    if (!popup.webContents.isLoadingMainFrame()) reveal()
  }
  function reveal() {
    place()
    popup.show()
    popup.focus()
    popup.webContents.send('sinan:command', snapshot)
  }
  ipcMain.on('sinan:panel', (event, action) => {
    if (!popup || event.senderFrame !== popup.webContents.mainFrame || event.senderFrame.url !== base)
      return
    if (action === 'ready') return reveal()
    if (Number.isFinite(action)) {
      height = Math.max(140, Math.min(600, Math.ceil(action)))
      return place()
    }
    popup.hide()
    if (action === 'main' || action === 'float') return command({ mode: action })
    const row = snapshot.rows.find((item) => item.key === action)
    if (row)
      command({
        mode: 'main',
        org: snapshot.org,
        job: row.job,
        actor: row.actor,
        page: row.page,
        decision: row.decision,
      })
  })
  const menu = Menu.buildFromTemplate(actions)
  tray.on('click', toggle)
  tray.on('right-click', () => {
    popup?.hide()
    tray.popUpContextMenu(menu)
  })
  refresh(snapshot)
  return { refresh, toggle, hide: () => popup?.hide() }
}
