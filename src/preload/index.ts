import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { createApi, type ApiType } from '../shared/create-api'

// Desktop transport: forward every api call straight to the main process via IPC.
const api = createApi((channel, ...args) => ipcRenderer.invoke(channel, ...args))

contextBridge.exposeInMainWorld('api', api)

// Push events from the main process to the renderer (one-way). Used by the
// primary to surface sales/intakes made from remote terminals. Returns an
// unsubscribe function.
const appEvents = {
  onRemoteActivity(cb: (activity: unknown) => void): () => void {
    const listener = (_e: IpcRendererEvent, activity: unknown): void => cb(activity)
    ipcRenderer.on('remote:activity', listener)
    return () => ipcRenderer.removeListener('remote:activity', listener)
  }
}

contextBridge.exposeInMainWorld('appEvents', appEvents)

export type AppEvents = typeof appEvents
export type { ApiType }
