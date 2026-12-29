import type { ApiType, AppEvents } from './index'

declare global {
  interface Window {
    api: ApiType
    // Only present on the Electron (desktop) build. Guard before use so the web/
    // Android bundle keeps working.
    appEvents?: AppEvents
  }
}
