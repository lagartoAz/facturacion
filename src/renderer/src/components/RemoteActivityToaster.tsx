import { useEffect, useState } from 'react'
import { ShoppingCart, PackagePlus } from 'lucide-react'

// Shape pushed by the main process (see src/main/server/rpc-server.ts).
interface RemoteActivity {
  kind: 'sale' | 'intake'
  title: string
  body: string
  at: number
}

interface Toast extends RemoteActivity {
  id: number
}

const DISMISS_MS = 7000

// Listens for sales/intakes made from remote terminals (only the primary/desktop
// receives these) and shows a stacked toast in the bottom-right corner. On the
// desktop a native OS notification also fires from the main process.
export function RemoteActivityToaster(): React.JSX.Element | null {
  const [toasts, setToasts] = useState<Toast[]>([])

  useEffect(() => {
    const ev = window.appEvents
    if (!ev) return // web/Android bundle: no push channel
    let counter = 0
    const unsubscribe = ev.onRemoteActivity((raw) => {
      const a = raw as RemoteActivity
      if (!a || (a.kind !== 'sale' && a.kind !== 'intake')) return
      const id = ++counter
      setToasts((prev) => [...prev, { ...a, id }])
      setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), DISMISS_MS)
    })
    return unsubscribe
  }, [])

  if (toasts.length === 0) return null

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
      {toasts.map((t) => {
        const Icon = t.kind === 'sale' ? ShoppingCart : PackagePlus
        return (
          <div
            key={t.id}
            onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
            className="flex max-w-sm cursor-pointer items-start gap-3 rounded-lg border border-primary/30 bg-card px-4 py-3 shadow-lg"
          >
            <div className="mt-0.5 rounded-full bg-primary/10 p-1.5 text-primary">
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t.title}</p>
              <p className="text-xs text-muted-foreground">{t.body}</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}
