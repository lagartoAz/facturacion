import { app, BrowserWindow } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync } from 'fs'

// How the app's windows open at startup. Stored per-machine in a small JSON file
// under userData (works for both the server and client builds, and survives
// reinstalls since userData is a fixed path). Read synchronously by the main
// process when it creates a window.
export type WindowMode = 'fullscreen' | 'maximized' | 'windowed'

const DEFAULT_MODE: WindowMode = 'fullscreen'

function configPath(): string {
  return join(app.getPath('userData'), 'window-mode.json')
}

function isValid(v: unknown): v is WindowMode {
  return v === 'fullscreen' || v === 'maximized' || v === 'windowed'
}

export function getWindowMode(): WindowMode {
  try {
    const raw = JSON.parse(readFileSync(configPath(), 'utf8')) as { mode?: unknown }
    return isValid(raw.mode) ? raw.mode : DEFAULT_MODE
  } catch {
    return DEFAULT_MODE
  }
}

export function setWindowMode(mode: WindowMode): void {
  const next = isValid(mode) ? mode : DEFAULT_MODE
  try {
    writeFileSync(configPath(), JSON.stringify({ mode: next }))
  } catch {
    // ignore write failures; the choice still applies to the running session
  }
  for (const win of BrowserWindow.getAllWindows()) applyWindowMode(win, next)
}

/** Reflect a mode on an existing window (used live from Settings). */
export function applyWindowMode(win: BrowserWindow, mode: WindowMode): void {
  if (mode === 'fullscreen') {
    win.setFullScreen(true)
    return
  }
  if (win.isFullScreen()) win.setFullScreen(false)
  if (mode === 'maximized') win.maximize()
  else win.unmaximize()
}

/** True if the config file hasn't been created yet (first run / default). */
export function hasStoredWindowMode(): boolean {
  return existsSync(configPath())
}
