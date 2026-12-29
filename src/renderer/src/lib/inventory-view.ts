import { useSyncExternalStore } from 'react'

// How the inventory (Productos) list is rendered. Persisted per-device in
// localStorage so each PC/phone keeps its own preference, mirroring the theme
// helper. Changing it anywhere (Configuración or the Productos toolbar) notifies
// every mounted consumer through a custom event + the storage event.
//
//   list    – the default: detailed table (landscape) / detailed cards (portrait)
//   grid    – visual grid of product cards with a large thumbnail
//   compact – dense "matrix" table, minimal padding, many rows at a glance
export type InventoryView = 'list' | 'grid' | 'compact'

const KEY = 'facturacion.inventoryView'
const EVENT = 'facturacion:inventoryView'
const DEFAULT: InventoryView = 'compact'

const isValid = (v: unknown): v is InventoryView =>
  v === 'list' || v === 'grid' || v === 'compact'

export function getInventoryView(): InventoryView {
  try {
    const v = localStorage.getItem(KEY)
    return isValid(v) ? v : DEFAULT
  } catch {
    return DEFAULT
  }
}

export function setInventoryView(view: InventoryView): void {
  try {
    localStorage.setItem(KEY, view)
  } catch {
    // ignore storage failures; still notify for this session
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: view }))
}

function subscribe(cb: () => void): () => void {
  const onCustom = (): void => cb()
  const onStorage = (e: StorageEvent): void => {
    if (e.key === KEY) cb()
  }
  window.addEventListener(EVENT, onCustom)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(EVENT, onCustom)
    window.removeEventListener('storage', onStorage)
  }
}

/** React hook: current inventory view, reactive to changes from any component. */
export function useInventoryView(): InventoryView {
  return useSyncExternalStore(subscribe, getInventoryView, () => DEFAULT)
}

export const INVENTORY_VIEW_OPTIONS: { value: InventoryView; label: string }[] = [
  { value: 'list', label: 'Lista' },
  { value: 'grid', label: 'Cuadrícula' },
  { value: 'compact', label: 'Compacta' }
]
