const { contextBridge, ipcRenderer, webUtils } = require('electron')
contextBridge.exposeInMainWorld('octo', {
  send: value => ipcRenderer.send('action', value),
  pick: directory => ipcRenderer.invoke('pick', directory),
  copy: text => ipcRenderer.invoke('copy', text),
  path: file => webUtils.getPathForFile(file),
  listen: (state, diff, fatal) => {
    ipcRenderer.on('state', (_, v) => state(v))
    ipcRenderer.on('diff', (_, v) => diff(v))
    ipcRenderer.on('fatal', (_, v) => fatal(v))
    ipcRenderer.send('ready')
  }
})
