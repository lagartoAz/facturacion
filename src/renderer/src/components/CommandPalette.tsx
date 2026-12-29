import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { Command } from 'cmdk'
import { ShoppingCart, PackagePlus, Landmark, BarChart3, Settings } from 'lucide-react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { navItems } from '@/components/layout/AppSidebar'

/**
 * Keyboard command palette (VS Code style). Opens with Ctrl+K / Cmd+K and lets
 * the user jump to any section or run a quick action without the mouse.
 *
 * Mount once at the app root — it manages its own open state and registers a
 * single global keydown listener. No props.
 */
function CommandPalette(): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const navigate = useNavigate()

  // Global Ctrl+K / Cmd+K toggles the palette. preventDefault stops the
  // browser's own shortcut. Escape is handled by the Dialog, but we also close
  // here defensively so it works even while the input is focused.
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        setOpen((prev) => !prev)
      } else if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // Running any command navigates, then closes the palette and clears the query
  // so the next open starts fresh.
  const run = React.useCallback(
    (to: string): void => {
      navigate(to)
      setOpen(false)
      setQuery('')
    },
    [navigate]
  )

  // Quick actions only reference routes known to exist (verified against
  // AppSidebar's navItems plus the POS route the sidebar itself navigates to).
  const quickActions: { label: string; to: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { label: 'Nueva venta', to: '/pos', icon: ShoppingCart },
    { label: 'Nuevo producto', to: '/products', icon: PackagePlus },
    { label: 'Abrir/Cerrar caja', to: '/cash-register', icon: Landmark },
    { label: 'Reportes', to: '/reports', icon: BarChart3 },
    { label: 'Configuración', to: '/settings', icon: Settings }
  ]

  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    if (!next) setQuery('')
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="p-0 overflow-hidden max-w-lg">
        <Command className="flex flex-col overflow-hidden rounded-lg bg-background">
          <Command.Input
            value={query}
            onValueChange={setQuery}
            placeholder="Escribe para buscar acciones o secciones…"
            className="w-full border-b bg-transparent px-4 py-3 text-sm outline-none placeholder:text-muted-foreground"
          />
          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="py-6 text-center text-sm text-muted-foreground">
              Sin resultados
            </Command.Empty>

            <Command.Group
              heading="Acciones rápidas"
              className="px-1 py-1 text-xs font-medium text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
            >
              {quickActions.map((action) => (
                <Command.Item
                  key={`action-${action.label}`}
                  value={`Acción ${action.label}`}
                  onSelect={() => run(action.to)}
                  className="flex cursor-pointer select-none items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                >
                  <action.icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{action.label}</span>
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group
              heading="Secciones"
              className="px-1 py-1 text-xs font-medium text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
            >
              {navItems.map((item) => (
                <Command.Item
                  key={`nav-${item.to}`}
                  value={`Sección ${item.label}`}
                  onSelect={() => run(item.to)}
                  className="flex cursor-pointer select-none items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

export default CommandPalette
