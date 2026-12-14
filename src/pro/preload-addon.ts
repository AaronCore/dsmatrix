import { contextBridge } from 'electron'

export function installProPreload(): void {
  contextBridge.exposeInMainWorld('desktop', {
    platform: process.platform,
    bridgeReady: true,
  })
}
