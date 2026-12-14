import { contextBridge, ipcRenderer } from 'electron'
import { PRO_SHELL_ALLOWED_CHANNELS } from './ipc-channels.ts'

contextBridge.exposeInMainWorld('dshProShell', {
  invoke: (channel: string, ...args: unknown[]) => {
    if (!PRO_SHELL_ALLOWED_CHANNELS.has(channel)) {
      return Promise.reject(new Error(`disallowed pro shell channel: ${channel}`))
    }
    return ipcRenderer.invoke(channel, ...args)
  },
})
