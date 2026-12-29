import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatUSD, formatVES, formatCOP } from '@/lib/currency'
import {
  DollarSign,
  CreditCard,
  ArrowRightLeft,
  UserCheck,
  ChevronDown,
  ChevronRight
} from 'lucide-react'

export interface BreakdownSales {
  cash: number
  cash_ves: number
  cash_cop: number
  card: number
  card_ves: number
  transfer: number
  transfer_ves: number
  transfer_cop: number
  credit: number
}

export interface CreditSale {
  customer_id: number | null
  customer_name: string
  total_usd: number
  count: number
}

interface Props {
  sales: BreakdownSales
  creditSales: CreditSale[]
}

function Row({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm font-semibold tabular-nums">{value}</span>
    </div>
  )
}

/**
 * Detailed payment breakdown shown on the cash-register page and inside the close
 * dialog: cash by currency, card + transfers in Bs, transfers in pesos, and an
 * expandable credit card listing who bought on credit today and how much.
 */
export function CashCloseBreakdown({ sales, creditSales }: Props): React.JSX.Element {
  const [creditOpen, setCreditOpen] = useState(false)
  const canExpand = creditSales.length > 0

  return (
    <div className="grid grid-cols-1 landscape:grid-cols-2 gap-4">
      {/* Crédito — total hoy, expandible por cliente */}
      <Card className={creditOpen ? 'landscape:col-span-2' : undefined}>
        <button
          type="button"
          onClick={() => canExpand && setCreditOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-6 py-3 text-left disabled:cursor-default"
          disabled={!canExpand}
        >
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-muted-foreground" />
            Crédito dado hoy
          </CardTitle>
          <span className="flex items-center gap-2">
            <span className="text-lg font-bold tabular-nums">{formatUSD(sales.credit)}</span>
            {canExpand &&
              (creditOpen ? (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              ))}
          </span>
        </button>
        {creditOpen && (
          <CardContent className="pt-0">
            <div className="divide-y rounded-md border">
              {creditSales.map((c, i) => (
                <div key={c.customer_id ?? `anon-${i}`} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.customer_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.count} {c.count === 1 ? 'venta' : 'ventas'}
                    </p>
                  </div>
                  <span className="text-sm font-semibold tabular-nums">{formatUSD(c.total_usd)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        )}
      </Card>

      {/* Efectivo por moneda */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between py-3">
          <CardTitle className="text-sm font-medium">Efectivo</CardTitle>
          <DollarSign className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent className="space-y-1">
          <Row label="Dólares ($)" value={formatUSD(sales.cash)} />
          <Row label="Bolívares (Bs)" value={formatVES(sales.cash_ves)} />
          <Row label="Pesos (COP)" value={formatCOP(sales.cash_cop)} />
        </CardContent>
      </Card>

      {/* Tarjeta + transferencias en bolívares */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between py-3">
          <CardTitle className="text-sm font-medium">Tarjeta y transferencia (Bs)</CardTitle>
          <CreditCard className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent className="space-y-1">
          <Row label="Tarjeta" value={formatVES(sales.card_ves)} />
          <Row label="Transferencia" value={formatVES(sales.transfer_ves)} />
          <Row label="Equivalente $" value={formatUSD(sales.card + sales.transfer)} />
        </CardContent>
      </Card>

      {/* Transferencias en pesos */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between py-3">
          <CardTitle className="text-sm font-medium">Transferencia (Pesos)</CardTitle>
          <ArrowRightLeft className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent className="space-y-1">
          <Row label="Pesos (COP)" value={formatCOP(sales.transfer_cop)} />
        </CardContent>
      </Card>
    </div>
  )
}
