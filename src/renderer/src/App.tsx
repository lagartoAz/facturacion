import { useEffect, useState } from 'react'
import { Routes, Route } from 'react-router-dom'
import { MainLayout } from './components/layout/MainLayout'
import ConnectScreen from './components/ConnectScreen'
import RoleSelectScreen from './components/RoleSelectScreen'
import DashboardPage from './pages/DashboardPage'
import PosPage from './pages/PosPage'
import ProductsPage from './pages/ProductsPage'
import CustomersPage from './pages/CustomersPage'
import SuppliersPage from './pages/SuppliersPage'
import InvoicesPage from './pages/InvoicesPage'
import QuotesPage from './pages/QuotesPage'
import ReportsPage from './pages/ReportsPage'
import CashRegisterPage from './pages/CashRegisterPage'
import SettingsPage from './pages/SettingsPage'
import LoyaltyPage from './pages/LoyaltyPage'
import { LoyaltyProvider } from './hooks/useLoyalty'
import { isMobileApp } from './lib/product-image'

export default function App(): JSX.Element {
  // Gate for client ("Acceso") terminals: they must connect to the server first.
  // Android devices with no role yet pick one first. Server/standalone builds
  // (and role:'server' Android devices) skip straight to the app.
  const [gate, setGate] = useState<'checking' | 'role' | 'connect' | 'ready'>('checking')
  const [serverHost, setServerHost] = useState('')

  async function refreshGate(): Promise<void> {
    const info = (await window.api.getNetworkInfo()) as {
      role: string
      serverHost: string
      connected?: boolean
    }
    if (info.role === 'unselected') {
      setGate('role')
      return
    }
    if (info.role !== 'client') {
      setGate('ready')
      return
    }
    setServerHost(info.serverHost || '')
    setGate(info.connected ? 'ready' : 'connect')
  }

  useEffect(() => {
    let active = true
    ;(async () => {
      await refreshGate().catch(() => active && setGate('ready'))
    })()
    return () => {
      active = false
    }
  }, [])

  // F11 alterna pantalla completa (escritorio). Se maneja en el renderer porque
  // el before-input-event del proceso principal resultó poco fiable.
  useEffect(() => {
    if (isMobileApp()) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'F11') {
        e.preventDefault()
        void window.api.toggleFullscreen()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (gate === 'checking') return <div className="min-h-screen bg-background" />
  if (gate === 'role') {
    return <RoleSelectScreen onDone={() => void refreshGate()} />
  }
  if (gate === 'connect') {
    return <ConnectScreen initialHost={serverHost} onConnected={() => setGate('ready')} />
  }

  return (
    <LoyaltyProvider>
      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/pos" element={<PosPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/quotes" element={<QuotesPage />} />
          <Route path="/cash-register" element={<CashRegisterPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/loyalty" element={<LoyaltyPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
        <Route path="/pos-window" element={<PosPage />} />
      </Routes>
    </LoyaltyProvider>
  )
}
