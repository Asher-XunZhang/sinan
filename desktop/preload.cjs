const { contextBridge, ipcRenderer, webFrame } = require('electron')
function onCommand(fn) {
  const receive = (_, data) => fn(data)
  ipcRenderer.on('sinan:command', receive)
  return () => ipcRenderer.removeListener('sinan:command', receive)
}
if (process.argv.includes('--sinan-panel')) {
  contextBridge.exposeInMainWorld('sinanDesktop', {
    panel: (key) => ipcRenderer.send('sinan:panel', key),
    onCommand,
  })
} else {
  let zoom = webFrame.getZoomFactor()
  window.addEventListener('resize', () => {
    const next = webFrame.getZoomFactor()
    if (zoom !== next) {
      zoom = next
      ipcRenderer.send('sinan:zoom')
    }
  })
  if (process.platform === 'darwin') {
    const inset = () =>
      document.documentElement.style.setProperty('--window-inset', 90 / webFrame.getZoomFactor() + 'px')
    window.addEventListener('DOMContentLoaded', inset)
    window.addEventListener('resize', inset)
  }
  if (process.platform === 'win32') {
    window.addEventListener('DOMContentLoaded', () => {
      const root = document.documentElement
      root.dataset.windows = ''
      const sync = () => ipcRenderer.send('sinan:caption', root.dataset.scheme === 'dark')
      new MutationObserver(sync).observe(root, { attributeFilter: ['data-scheme'] })
      sync()
    })
  }
  contextBridge.exposeInMainWorld('sinanDesktop', {
    mac: process.platform === 'darwin',
    nativeMiniMouse: process.platform === 'win32',
    mode: (mode) => ipcRenderer.send('sinan:mode', mode),
    moveMini: (event) => ipcRenderer.send('sinan:mini', event),
    passThrough: (pass) => ipcRenderer.send('sinan:pass', pass),
    switchService: () => ipcRenderer.invoke('sinan:switch'),
    retry: () => ipcRenderer.send('sinan:retry'),
    report: (summary) => ipcRenderer.send('sinan:summary', summary),
    onCommand,
  })
}
