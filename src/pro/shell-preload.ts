import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('dshProShell', {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
})
