const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron')
contextBridge.exposeInMainWorld('octo', {
  send: value => ipcRenderer.send('action', value),
  pick: directory => ipcRenderer.invoke('pick', directory),
  shot: file => ipcRenderer.invoke('shot', file),
  copy: text => ipcRenderer.invoke('copy', text),
  open: url => ipcRenderer.send('open', url),
  zoom: factor => webFrame.setZoomFactor(factor),
  path: file => webUtils.getPathForFile(file),
  plugin: (op, id, name, value) => ipcRenderer.invoke('plugin', op, id, name, value),
  pulpit: op => ipcRenderer.invoke('pulpit', op),
  remote: (op, arg) => ipcRenderer.invoke('remote', op, arg),
  listen: (state, diff, fatal, plugins, insert, toast, desk, remote) => {
    if (desk) ipcRenderer.on('pulpit', (_, v) => desk(v))
    if (remote) ipcRenderer.on('remote', (_, v) => remote(v))
    ipcRenderer.on('insert', (_, v) => insert(v))
    ipcRenderer.on('toast', (_, v) => toast(v))
    ipcRenderer.on('plugins', (_, v) => plugins(v))
    ipcRenderer.on('state', (_, v) => state(v))
    ipcRenderer.on('diff', (_, v) => diff(v))
    ipcRenderer.on('fatal', (_, v) => fatal(v))
    ipcRenderer.send('ready')
  }
})
