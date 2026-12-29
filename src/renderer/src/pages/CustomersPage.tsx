import { useEffect, useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { formatUSD, formatVES, formatCOP, convertCurrency } from '@/lib/currency'
import { Plus, Search, Pencil, Trash2, Wallet, Eye, ChevronLeft, ChevronRight, DollarSign, CreditCard, ArrowRightLeft, Star, Ticket, BarChart3, Award, Gift, CalendarClock, List, Table2 } from 'lucide-react'
import { format } from 'date-fns'
import { useLoyalty } from '@/hooks/useLoyalty'
import { useListKeyboardNav } from '@/hooks/use-list-keyboard-nav'
import CustomerStatsDialog from '@/components/CustomerStatsDialog'
import { TableSkeleton, CardListSkeleton } from '@/components/ui/skeleton'

interface Customer {
  id: number
  name: string
  id_rif: string | null
  address: string | null
  phone: string | null
  email: string | null
  notes: string | null
  sector: string | null
  credit_grace_until: string | null
}

interface CreditInvoice {
  id: number
  invoice_number: string
  total_usd: number
  created_at: string
  pendingAmount?: number
}

interface Payment {
  id: number
  amount_usd: number
  notes: string | null
  method?: string
  currency?: string
  amount_ves?: number | null
  amount_cop?: number | null
  created_at: string
}

type PayMethod = 'cash' | 'card' | 'transfer'
type PayCurrency = 'USD' | 'VES' | 'COP'

const PAY_METHOD_LABEL: Record<string, string> = {
  cash: 'Efectivo',
  card: 'Tarjeta',
  transfer: 'Transferencia'
}

interface InvoiceDetail {
  id: number
  invoice_number: string
  customer_name: string | null
  total_usd: number
  created_at: string
  payment_method: string
  items: { product_name: string; quantity: number; unit_price: number; subtotal: number }[]
}

type DebtFilter = 'all' | 'debtor' | 'solvent' | 'extreme'
const CUSTOMER_PAGE_SIZE = 20

const emptyForm = {
  name: '',
  id_rif: '',
  address: '',
  phone: '',
  email: '',
  notes: '',
  sector: ''
}

export default function CustomersPage(): JSX.Element {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [search, setSearch] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [balances, setBalances] = useState<Record<number, number>>({})
  // Meses de atraso por cliente; 2+ meses = deudor crítico.
  const [overdue, setOverdue] = useState<Record<number, number>>({})
  // Sectores ya usados, para sugerir al registrar/editar un cliente.
  const [sectors, setSectors] = useState<string[]>([])
  const [loyaltySummary, setLoyaltySummary] = useState<
    Record<number, { points: number; entries: number }>
  >({})
  const [levels, setLevels] = useState<
    Record<number, { name: string; color: string | null; rank: number }>
  >({})
  // When on, the list shows the highest-level customers first.
  const [sortByLevel, setSortByLevel] = useState(false)
  const [statsCustomer, setStatsCustomer] = useState<{ id: number; name: string } | null>(null)
  const [criticalThreshold, setCriticalThreshold] = useState(40)
  const [debtDialogOpen, setDebtDialogOpen] = useState(false)
  const [debtCustomer, setDebtCustomer] = useState<Customer | null>(null)
  const [debtBalance, setDebtBalance] = useState(0)
  const [creditInvoices, setCreditInvoices] = useState<CreditInvoice[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentNotes, setPaymentNotes] = useState('')
  const [payMethod, setPayMethod] = useState<PayMethod>('cash')
  const [payCurrency, setPayCurrency] = useState<PayCurrency>('USD')
  const [rates, setRates] = useState<{ VES: number; COP: number }>({ VES: 0, COP: 0 })
  const [debtFilter, setDebtFilter] = useState<DebtFilter>('all')
  const [customerPage, setCustomerPage] = useState(1)
  const [invoiceDetailOpen, setInvoiceDetailOpen] = useState(false)
  const [invoiceDetail, setInvoiceDetail] = useState<InvoiceDetail | null>(null)
  const [invoiceDetailPending, setInvoiceDetailPending] = useState(0)
  // Otorgar puntos/tickets a gusto desde la lista de clientes.
  const [grantCustomer, setGrantCustomer] = useState<Customer | null>(null)
  const [grantPoints, setGrantPoints] = useState('')
  const [grantTickets, setGrantTickets] = useState('')
  // Prórroga de pago (fecha hasta la cual el deudor no cuenta como crítico).
  const [graceUntil, setGraceUntil] = useState('')
  const [loading, setLoading] = useState(true)
  // Vista de la lista: 'list' (por defecto) o 'compact' (tabla densa).
  const [custView, setCustView] = useState<'list' | 'compact'>(() => {
    try {
      return localStorage.getItem('facturacion.customersView') === 'compact' ? 'compact' : 'list'
    } catch {
      return 'list'
    }
  })
  function chooseCustView(v: 'list' | 'compact'): void {
    setCustView(v)
    try {
      localStorage.setItem('facturacion.customersView', v)
    } catch {
      /* ignore */
    }
  }

  const { status: loyalty } = useLoyalty()

  const loadLoyalty = useCallback(async () => {
    const [s, lv] = await Promise.all([
      window.api.getLoyaltySummaryByCustomer() as Promise<
        Record<number, { points: number; entries: number }>
      >,
      window.api.getLoyaltyLevelsByCustomer() as Promise<
        Record<number, { name: string; color: string | null; rank: number }>
      >
    ])
    setLoyaltySummary(s)
    setLevels(lv)
  }, [])

  const loadCustomers = useCallback(async () => {
    setLoading(true)
    try {
      const [customersData, balancesData, overdueData, sectorsData] = await Promise.all([
        window.api.getCustomers(search || undefined),
        window.api.getCustomerBalances(),
        window.api.getCustomerOverdueMonths() as Promise<Record<number, number>>,
        window.api.getCustomerSectors() as Promise<string[]>
      ])
      setCustomers(customersData)
      setBalances(balancesData)
      setOverdue(overdueData)
      setSectors(sectorsData)
    } finally {
      setLoading(false)
    }
  }, [search])

  // Points / raffle entries per customer, loaded only when the add-on is on.
  useEffect(() => {
    if (!loyalty.enabled) {
      setLoyaltySummary({})
      setLevels({})
      setSortByLevel(false)
      return
    }
    void loadLoyalty()
  }, [loyalty.enabled, loadLoyalty])

  useEffect(() => {
    setCustomerPage(1)
  }, [search, debtFilter, sortByLevel])

  useEffect(() => {
    loadCustomers()
  }, [loadCustomers])

  useEffect(() => {
    window.api.getSetting('critical_debt_threshold').then((v) => {
      const n = parseFloat((v as string | null) ?? '')
      if (!isNaN(n) && n > 0) setCriticalThreshold(n)
    })
    window.api.getExchangeRates().then((rs: { currency: string; rate: number }[]) => {
      setRates({
        VES: rs.find((r) => r.currency === 'VES')?.rate ?? 0,
        COP: rs.find((r) => r.currency === 'COP')?.rate ?? 0
      })
    })
  }, [])

  function openNew(): void {
    setEditingId(null)
    setForm(emptyForm)
    setDialogOpen(true)
  }

  function openEdit(c: Customer): void {
    setEditingId(c.id)
    setForm({
      name: c.name,
      id_rif: c.id_rif || '',
      address: c.address || '',
      phone: c.phone || '',
      email: c.email || '',
      notes: c.notes || '',
      sector: c.sector || ''
    })
    setDialogOpen(true)
  }

  async function handleSave(): Promise<void> {
    const data = {
      name: form.name,
      id_rif: form.id_rif || undefined,
      address: form.address || undefined,
      phone: form.phone || undefined,
      email: form.email || undefined,
      notes: form.notes || undefined,
      sector: form.sector || undefined
    }

    if (editingId) {
      await window.api.updateCustomer(editingId, data)
    } else {
      await window.api.createCustomer(data)
    }

    setDialogOpen(false)
    loadCustomers()
  }

  async function handleDelete(id: number): Promise<void> {
    if (confirm('Estas seguro de eliminar este cliente?')) {
      await window.api.deleteCustomer(id)
      loadCustomers()
    }
  }

  function openGrant(c: Customer): void {
    setGrantCustomer(c)
    setGrantPoints('')
    setGrantTickets('')
  }

  // Otorga puntos y/o tickets a gusto. Los tickets van al bolsón general (rifa
  // activa) y, junto con los puntos, hacen que el cliente aparezca participando.
  async function doGrant(): Promise<void> {
    if (!grantCustomer) return
    const pts = parseInt(grantPoints, 10)
    const tks = parseInt(grantTickets, 10)
    if ((!pts || pts <= 0) && (!tks || tks <= 0)) {
      alert('Ingresa una cantidad de puntos o tickets')
      return
    }
    try {
      if (pts && pts > 0) {
        await window.api.adjustLoyaltyPoints(grantCustomer.id, pts, 'Otorgado a gusto')
      }
      if (tks && tks > 0) {
        await window.api.adjustLoyaltyTickets(grantCustomer.id, tks, 'Otorgado a gusto')
      }
      setGrantCustomer(null)
      await loadLoyalty()
    } catch (e) {
      alert((e as Error).message || 'No se pudo otorgar')
    }
  }

  // Da (o quita, con cadena vacía) una prórroga de pago al deudor abierto en el
  // diálogo de deuda. Mientras esté vigente no cuenta como crítico.
  async function saveGrace(until: string): Promise<void> {
    if (!debtCustomer) return
    await window.api.setCustomerCreditGrace(debtCustomer.id, until || null)
    setDebtCustomer({ ...debtCustomer, credit_grace_until: until || null })
    loadCustomers()
  }

  function applyFifoToInvoices(invoices: CreditInvoice[], totalPaid: number): CreditInvoice[] {
    const sorted = [...invoices].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    )
    let remaining = totalPaid
    const result = sorted.map((inv) => {
      if (remaining >= inv.total_usd) {
        remaining -= inv.total_usd
        return { ...inv, pendingAmount: 0 }
      } else {
        const pendingAmount = inv.total_usd - remaining
        remaining = 0
        return { ...inv, pendingAmount }
      }
    })
    return result.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
  }

  async function openDebt(c: Customer): Promise<void> {
    setDebtCustomer(c)
    setPaymentAmount('')
    setPaymentNotes('')
    setPayMethod('cash')
    setPayCurrency('USD')
    setGraceUntil(c.credit_grace_until ? c.credit_grace_until.slice(0, 10) : '')
    setDebtBalance(balances[c.id] ?? 0)
    setDebtDialogOpen(true)
    const [balance, invoices, pays] = await Promise.all([
      window.api.getCustomerBalance(c.id),
      window.api.getCustomerCreditInvoices(c.id),
      window.api.getCustomerPayments(c.id)
    ])
    const totalPaid = pays.reduce((sum: number, p: Payment) => sum + p.amount_usd, 0)
    setDebtBalance(balance)
    setCreditInvoices(applyFifoToInvoices(invoices, totalPaid))
    setPayments(pays)
  }

  async function handleAddPayment(): Promise<void> {
    if (!debtCustomer) return
    const amount = parseFloat(paymentAmount)
    if (isNaN(amount) || amount <= 0 || amount > debtBalance) return
    await window.api.addCustomerPayment(debtCustomer.id, amount, paymentNotes || undefined, {
      method: payMethod,
      currency: payMethod === 'cash' ? payCurrency : undefined
    })
    const [balance, invoices, pays] = await Promise.all([
      window.api.getCustomerBalance(debtCustomer.id),
      window.api.getCustomerCreditInvoices(debtCustomer.id),
      window.api.getCustomerPayments(debtCustomer.id)
    ])
    const totalPaid = pays.reduce((sum: number, p: Payment) => sum + p.amount_usd, 0)
    setDebtBalance(balance)
    setCreditInvoices(applyFifoToInvoices(invoices, totalPaid))
    setPayments(pays)
    setPaymentAmount('')
    setPaymentNotes('')
    setPayMethod('cash')
    setPayCurrency('USD')
    loadCustomers()
  }

  async function openInvoiceDetail(inv: CreditInvoice): Promise<void> {
    const data = await window.api.getInvoiceById(inv.id)
    setInvoiceDetail(data)
    setInvoiceDetailPending(inv.pendingAmount ?? inv.total_usd)
    setInvoiceDetailOpen(true)
  }

  async function payInvoiceFromDetail(): Promise<void> {
    if (!debtCustomer || !invoiceDetail || invoiceDetailPending <= 0) return
    await window.api.addCustomerPayment(
      debtCustomer.id,
      invoiceDetailPending,
      `Pago factura ${invoiceDetail.invoice_number}`,
      { method: payMethod, currency: payMethod === 'cash' ? payCurrency : undefined }
    )
    setInvoiceDetailOpen(false)
    const [balance, invoices, pays] = await Promise.all([
      window.api.getCustomerBalance(debtCustomer.id),
      window.api.getCustomerCreditInvoices(debtCustomer.id),
      window.api.getCustomerPayments(debtCustomer.id)
    ])
    const totalPaid = pays.reduce((sum: number, p: Payment) => sum + p.amount_usd, 0)
    setDebtBalance(balance)
    setCreditInvoices(applyFifoToInvoices(invoices, totalPaid))
    setPayments(pays)
    loadCustomers()
  }

  function getDebtBadge(customerId: number): { label: string; variant: 'default' | 'secondary' | 'destructive'; className?: string } {
    const balance = balances[customerId] ?? 0
    if (balance <= 0) return { label: 'Solvente', variant: 'default', className: 'bg-green-600 hover:bg-green-700' }
    // Crítico = 2+ meses de atraso (no por monto). Rojo intenso.
    if ((overdue[customerId] ?? 0) >= 2)
      return {
        label: `Crítico · Debe ${formatUSD(balance)}`,
        variant: 'destructive',
        className: 'bg-red-700 hover:bg-red-800'
      }
    // Deuda alta por monto: rojo normal, pero NO crítico.
    if (balance > criticalThreshold) return { label: `Debe ${formatUSD(balance)}`, variant: 'destructive' }
    return { label: `Debe ${formatUSD(balance)}`, variant: 'secondary', className: 'bg-yellow-500 text-white hover:bg-yellow-600' }
  }

  // Small colored chip showing the customer's loyalty level, if any.
  function levelChip(customerId: number): JSX.Element | null {
    const lv = levels[customerId]
    if (!lv) return null
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium"
        style={lv.color ? { color: lv.color, borderColor: lv.color } : undefined}
      >
        <Award className="h-3 w-3" />
        {lv.name}
      </span>
    )
  }

  function updateForm(field: string, value: string): void {
    setForm((f) => ({ ...f, [field]: value }))
  }

  // Short label describing how a debt payment was received (method + currency).
  function paymentMethodLabel(p: Payment): string {
    const method = PAY_METHOD_LABEL[p.method ?? 'cash'] ?? 'Efectivo'
    if ((p.method ?? 'cash') === 'cash') {
      const cur = p.currency === 'VES' ? 'Bs' : p.currency === 'COP' ? 'Pesos' : 'USD'
      return `${method} (${cur})`
    }
    return `${method} (Bs)`
  }

  // Lista filtrada/ordenada/paginada, a nivel de componente para que el teclado
  // (↑/↓ + Enter) use exactamente las filas que se muestran.
  const filteredCustomers = customers.filter((c) => {
    const bal = balances[c.id] ?? 0
    if (debtFilter === 'debtor') return bal > 0
    if (debtFilter === 'solvent') return bal <= 0
    // "Críticos" = 2+ meses de atraso (no por monto).
    if (debtFilter === 'extreme') return (overdue[c.id] ?? 0) >= 2
    return true
  })
  if (sortByLevel) {
    filteredCustomers.sort(
      (a, b) =>
        (levels[b.id]?.rank ?? -1) - (levels[a.id]?.rank ?? -1) || a.name.localeCompare(b.name)
    )
  }
  const customerTotalPages = Math.ceil(filteredCustomers.length / CUSTOMER_PAGE_SIZE)
  const customerCurrentPage = Math.min(customerPage, customerTotalPages || 1)
  const pagedCustomers = filteredCustomers.slice(
    (customerCurrentPage - 1) * CUSTOMER_PAGE_SIZE,
    customerCurrentPage * CUSTOMER_PAGE_SIZE
  )

  const { activeIndex: custActiveIndex, setActiveIndex: setCustActiveIndex } = useListKeyboardNav(
    pagedCustomers.length,
    (i) => {
      const c = pagedCustomers[i]
      if (c) openEdit(c)
    }
  )
  useEffect(() => {
    setCustActiveIndex(-1)
  }, [customerPage, search, debtFilter, sortByLevel, setCustActiveIndex])

  return (
    <div className="p-4 landscape:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Clientes</h1>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" />
          Nuevo Cliente
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Buscar por nombre o RIF..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex gap-1 rounded-lg border p-1">
          {([
            ['all',     'Todos'],
            ['debtor',  'Deudores'],
            ['solvent', 'Solventes'],
            ['extreme', 'Criticos'],
          ] as [DebtFilter, string][]).map(([val, label]) => (
            <Button
              key={val}
              size="sm"
              variant={debtFilter === val ? 'default' : 'ghost'}
              onClick={() => setDebtFilter(val)}
            >
              {label}
            </Button>
          ))}
        </div>
        {loyalty.enabled && Object.keys(levels).length > 0 && (
          <Button
            size="sm"
            variant={sortByLevel ? 'default' : 'outline'}
            className="gap-1"
            onClick={() => setSortByLevel((v) => !v)}
            title="Ordenar: mayor nivel primero"
          >
            <Award className="h-4 w-4" />
            Por nivel
          </Button>
        )}
        <div className="flex gap-1 rounded-lg border p-1">
          <Button
            size="icon"
            className="h-8 w-8"
            variant={custView === 'list' ? 'default' : 'ghost'}
            onClick={() => chooseCustView('list')}
            title="Vista de lista"
          >
            <List className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            className="h-8 w-8"
            variant={custView === 'compact' ? 'default' : 'ghost'}
            onClick={() => chooseCustView('compact')}
            title="Vista compacta"
          >
            <Table2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {(() => {
        const filtered = filteredCustomers
        const totalPages = customerTotalPages
        const page = customerCurrentPage
        const paged = pagedCustomers
        if (loading && customers.length === 0) {
          return (
            <>
              <div className="hidden landscape:block"><TableSkeleton rows={8} cols={7} /></div>
              <div className="landscape:hidden"><CardListSkeleton count={6} /></div>
            </>
          )
        }
        if (custView === 'compact') {
          return (
            <>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-medium">Nombre</th>
                      <th className="px-2 py-1.5 text-left font-medium">RIF / Cedula</th>
                      <th className="px-2 py-1.5 text-left font-medium">Telefono</th>
                      {loyalty.enabled && (
                        <th className="px-2 py-1.5 text-left font-medium">
                          {loyalty.raffle_enabled ? 'Puntos / Rifa' : 'Puntos'}
                        </th>
                      )}
                      <th className="px-2 py-1.5 text-left font-medium">Estado</th>
                      <th className="px-2 py-1.5 text-left font-medium">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.map((c, i) => {
                      const badge = getDebtBadge(c.id)
                      return (
                        <tr
                          key={c.id}
                          data-kbd-active={i === custActiveIndex}
                          className={`border-t hover:bg-muted/30 ${i === custActiveIndex ? 'bg-accent' : ''}`}
                        >
                          <td className="px-2 py-1 font-medium">
                            <div className="flex items-center gap-1.5">
                              <span>{c.name}</span>
                              {levelChip(c.id)}
                            </div>
                          </td>
                          <td className="px-2 py-1">{c.id_rif || '-'}</td>
                          <td className="px-2 py-1">{c.phone || '-'}</td>
                          {loyalty.enabled && (
                            <td className="px-2 py-1">
                              <span className="inline-flex items-center gap-2">
                                <span className="inline-flex items-center gap-1 font-medium">
                                  <Star className="h-3 w-3 text-amber-500" />
                                  {loyaltySummary[c.id]?.points ?? 0}
                                </span>
                                {loyalty.raffle_enabled && (
                                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                                    <Ticket className="h-3 w-3" />
                                    {loyaltySummary[c.id]?.entries ?? 0}
                                  </span>
                                )}
                              </span>
                            </td>
                          )}
                          <td className="px-2 py-1">
                            <Badge variant={badge.variant} className={badge.className}>{badge.label}</Badge>
                          </td>
                          <td className="px-2 py-1">
                            <div className="flex items-center gap-0.5">
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setStatsCustomer({ id: c.id, name: c.name })} title="Estadisticas">
                                <BarChart3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openDebt(c)} title="Ver deuda">
                                <Wallet className="h-3.5 w-3.5" />
                              </Button>
                              {loyalty.enabled && (
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openGrant(c)} title="Otorgar puntos / tickets">
                                  <Gift className="h-3.5 w-3.5 text-fuchsia-600" />
                                </Button>
                              )}
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(c)} title="Editar">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleDelete(c.id)} title="Eliminar">
                                <Trash2 className="h-3.5 w-3.5 text-red-500" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                    {paged.length === 0 && (
                      <tr>
                        <td colSpan={loyalty.enabled ? 6 : 5} className="p-8 text-center text-muted-foreground">
                          {customers.length === 0 ? 'No hay clientes registrados.' : 'Sin resultados para el filtro seleccionado.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {filtered.length > CUSTOMER_PAGE_SIZE && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    Mostrando {Math.min((page - 1) * CUSTOMER_PAGE_SIZE + 1, filtered.length)}–{Math.min(page * CUSTOMER_PAGE_SIZE, filtered.length)} de {filtered.length} clientes
                  </span>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" onClick={() => setCustomerPage((p) => p - 1)} disabled={page <= 1}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="px-2 font-medium">{page} / {totalPages}</span>
                    <Button variant="outline" size="icon" onClick={() => setCustomerPage((p) => p + 1)} disabled={page >= totalPages}>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )
        }
        return (
          <>
            <div className="hidden landscape:block border rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left p-3 font-medium">Nombre</th>
                    <th className="text-left p-3 font-medium">RIF / Cedula</th>
                    <th className="text-left p-3 font-medium">Telefono</th>
                    <th className="text-left p-3 font-medium">Email</th>
                    {loyalty.enabled && (
                      <th className="text-center p-3 font-medium">
                        {loyalty.raffle_enabled ? 'Puntos / Rifa' : 'Puntos'}
                      </th>
                    )}
                    <th className="text-center p-3 font-medium">Estado</th>
                    <th className="text-center p-3 font-medium">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.map((c, i) => (
                    <tr
                      key={c.id}
                      data-kbd-active={i === custActiveIndex}
                      className={`border-t hover:bg-muted/30 ${i === custActiveIndex ? 'bg-accent' : ''}`}
                    >
                      <td className="p-3 font-medium">
                        <div className="flex flex-col gap-1">
                          <span>{c.name}</span>
                          {levelChip(c.id)}
                        </div>
                      </td>
                      <td className="p-3">{c.id_rif || '-'}</td>
                      <td className="p-3">{c.phone || '-'}</td>
                      <td className="p-3">{c.email || '-'}</td>
                      {loyalty.enabled && (
                        <td className="p-3 text-center">
                          <span className="inline-flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <Star className="h-3.5 w-3.5 text-amber-500" />
                              {loyaltySummary[c.id]?.points ?? 0}
                            </span>
                            {loyalty.raffle_enabled && (
                              <span className="inline-flex items-center gap-1 text-muted-foreground">
                                <Ticket className="h-3.5 w-3.5" />
                                {loyaltySummary[c.id]?.entries ?? 0}
                              </span>
                            )}
                          </span>
                        </td>
                      )}
                      <td className="p-3 text-center">
                        {(() => {
                          const badge = getDebtBadge(c.id)
                          return <Badge variant={badge.variant} className={badge.className}>{badge.label}</Badge>
                        })()}
                      </td>
                      <td className="p-3 text-center space-x-1">
                        <Button variant="ghost" size="icon" onClick={() => setStatsCustomer({ id: c.id, name: c.name })} title="Estadisticas">
                          <BarChart3 className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => openDebt(c)} title="Ver deuda">
                          <Wallet className="h-4 w-4" />
                        </Button>
                        {loyalty.enabled && (
                          <Button variant="ghost" size="icon" onClick={() => openGrant(c)} title="Otorgar puntos / tickets">
                            <Gift className="h-4 w-4 text-fuchsia-600" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => openEdit(c)} title="Editar">
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => handleDelete(c.id)} title="Eliminar">
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {paged.length === 0 && (
                    <tr>
                      <td colSpan={loyalty.enabled ? 7 : 6} className="p-8 text-center text-muted-foreground">
                        {customers.length === 0 ? 'No hay clientes registrados.' : 'Sin resultados para el filtro seleccionado.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="landscape:hidden space-y-2">
              {paged.map((c, i) => {
                const badge = getDebtBadge(c.id)
                return (
                  <div
                    key={c.id}
                    data-kbd-active={i === custActiveIndex}
                    className={`border rounded-lg p-3 space-y-2 ${i === custActiveIndex ? 'bg-accent' : ''}`}
                  >
                    <div className="flex justify-between items-start">
                      <div className="flex flex-col gap-1">
                        <span className="font-medium">{c.name}</span>
                        {levelChip(c.id)}
                      </div>
                      <Badge variant={badge.variant} className={badge.className}>{badge.label}</Badge>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">RIF / Cedula</span>
                      <span className="font-medium text-foreground">{c.id_rif || '-'}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Telefono</span>
                      <span className="font-medium text-foreground">{c.phone || '-'}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Email</span>
                      <span className="font-medium text-foreground">{c.email || '-'}</span>
                    </div>
                    {loyalty.enabled && (
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">
                          {loyalty.raffle_enabled ? 'Puntos / Rifa' : 'Puntos'}
                        </span>
                        <span className="inline-flex items-center gap-2 font-medium text-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Star className="h-3.5 w-3.5 text-amber-500" />
                            {loyaltySummary[c.id]?.points ?? 0}
                          </span>
                          {loyalty.raffle_enabled && (
                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                              <Ticket className="h-3.5 w-3.5" />
                              {loyaltySummary[c.id]?.entries ?? 0}
                            </span>
                          )}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-end gap-1 pt-1 border-t">
                      <Button variant="ghost" size="icon" onClick={() => setStatsCustomer({ id: c.id, name: c.name })} title="Estadisticas">
                        <BarChart3 className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => openDebt(c)} title="Ver deuda">
                        <Wallet className="h-4 w-4" />
                      </Button>
                      {loyalty.enabled && (
                        <Button variant="ghost" size="icon" onClick={() => openGrant(c)} title="Otorgar puntos / tickets">
                          <Gift className="h-4 w-4 text-fuchsia-600" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" onClick={() => openEdit(c)} title="Editar">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleDelete(c.id)} title="Eliminar">
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                  </div>
                )
              })}
              {paged.length === 0 && (
                <div className="p-8 text-center text-muted-foreground text-sm">
                  {customers.length === 0 ? 'No hay clientes registrados.' : 'Sin resultados para el filtro seleccionado.'}
                </div>
              )}
            </div>
            {filtered.length > CUSTOMER_PAGE_SIZE && (
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  Mostrando {Math.min((page - 1) * CUSTOMER_PAGE_SIZE + 1, filtered.length)}–{Math.min(page * CUSTOMER_PAGE_SIZE, filtered.length)} de {filtered.length} clientes
                </span>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" onClick={() => setCustomerPage((p) => p - 1)} disabled={page <= 1}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-2 font-medium">{page} / {totalPages}</span>
                  <Button variant="outline" size="icon" onClick={() => setCustomerPage((p) => p + 1)} disabled={page >= totalPages}>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )
      })()}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Editar Cliente' : 'Nuevo Cliente'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Nombre *</Label>
              <Input value={form.name} onChange={(e) => updateForm('name', e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>RIF / Cedula</Label>
                <Input value={form.id_rif} onChange={(e) => updateForm('id_rif', e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Telefono</Label>
                <Input value={form.phone} onChange={(e) => updateForm('phone', e.target.value)} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Email</Label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => updateForm('email', e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Direccion</Label>
              <Input
                value={form.address}
                onChange={(e) => updateForm('address', e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Sector / zona</Label>
              <Input
                list="customer-sectors"
                placeholder="Elige uno existente o escribe uno nuevo"
                value={form.sector}
                onChange={(e) => updateForm('sector', e.target.value)}
              />
              <datalist id="customer-sectors">
                {sectors.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div className="space-y-2">
              <Label>Notas</Label>
              <Input value={form.notes} onChange={(e) => updateForm('notes', e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleSave} disabled={!form.name}>
              {editingId ? 'Guardar Cambios' : 'Crear Cliente'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Debt Dialog */}
      <Dialog open={debtDialogOpen} onOpenChange={setDebtDialogOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5" />
              Deuda: {debtCustomer?.name}
            </DialogTitle>
          </DialogHeader>
          {debtCustomer && (
            <div className="space-y-4">
              {/* Balance total */}
              <div className="text-center p-4 border rounded-lg">
                <p className="text-sm text-muted-foreground">Balance pendiente</p>
                <p className={`text-3xl font-bold ${debtBalance > criticalThreshold ? 'text-red-500' : debtBalance > 0 ? 'text-yellow-500' : 'text-green-500'}`}>
                  {formatUSD(debtBalance)}
                </p>
              </div>

              {/* Prórroga de pago: mientras esté vigente, el deudor no cuenta como
                  crítico (ni en el contador ni al excluirse de la rifa). */}
              {debtBalance > 0 && (
                <div className="space-y-2 rounded-lg border p-3">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <CalendarClock className="h-4 w-4" />
                    Plazo de pago (prórroga)
                  </div>
                  {debtCustomer.credit_grace_until &&
                  debtCustomer.credit_grace_until.slice(0, 10) >= format(new Date(), 'yyyy-MM-dd') ? (
                    <p className="text-xs text-green-600">
                      Con prórroga hasta {format(new Date(debtCustomer.credit_grace_until.slice(0, 10) + 'T00:00:00'), 'dd/MM/yyyy')}: no cuenta como crítico y puede participar en la rifa.
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Da un plazo para que, aunque deba, no cuente como deudor crítico hasta esa fecha.
                    </p>
                  )}
                  <div className="flex flex-wrap items-end gap-2">
                    <Input
                      type="date"
                      value={graceUntil}
                      onChange={(e) => setGraceUntil(e.target.value)}
                      className="w-44"
                    />
                    <Button size="sm" variant="outline" onClick={() => saveGrace(graceUntil)} disabled={!graceUntil}>
                      Dar plazo
                    </Button>
                    {debtCustomer.credit_grace_until && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setGraceUntil('')
                          void saveGrace('')
                        }}
                      >
                        Quitar
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Credit invoices */}
              {creditInvoices.length > 0 && (
                <div>
                  <p className="text-sm font-medium mb-2">Facturas a credito</p>
                  <div className="hidden landscape:block border rounded overflow-x-auto max-h-48 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left p-2 font-medium">Factura</th>
                          <th className="text-left p-2 font-medium">Fecha</th>
                          <th className="text-right p-2 font-medium">Total</th>
                          <th className="text-right p-2 font-medium">Pendiente</th>
                          <th className="p-2" />
                        </tr>
                      </thead>
                      <tbody>
                        {creditInvoices.map((inv) => {
                          const pending = inv.pendingAmount ?? inv.total_usd
                          const isPaid = pending === 0
                          const isPartial = pending > 0 && pending < inv.total_usd
                          return (
                            <tr key={inv.id} className={`border-t ${isPaid ? 'opacity-50' : ''}`}>
                              <td className="p-2 font-mono text-xs">{inv.invoice_number}</td>
                              <td className="p-2">{format(new Date(inv.created_at), 'dd/MM/yyyy')}</td>
                              <td className="p-2 text-right text-muted-foreground">{formatUSD(inv.total_usd)}</td>
                              <td className="p-2 text-right">
                                {isPaid ? (
                                  <span className="text-green-600 font-medium">Pagada</span>
                                ) : (
                                  <span className={`font-semibold ${isPartial ? 'text-yellow-600' : 'text-red-600'}`}>
                                    {formatUSD(pending)}
                                  </span>
                                )}
                              </td>
                              <td className="p-2">
                                {!isPaid && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    title="Ver y pagar factura"
                                    onClick={() => openInvoiceDetail(inv)}
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="landscape:hidden space-y-2 max-h-48 overflow-y-auto">
                    {creditInvoices.map((inv) => {
                      const pending = inv.pendingAmount ?? inv.total_usd
                      const isPaid = pending === 0
                      const isPartial = pending > 0 && pending < inv.total_usd
                      return (
                        <div key={inv.id} className={`border rounded-lg p-3 space-y-2 ${isPaid ? 'opacity-50' : ''}`}>
                          <div className="flex justify-between items-start">
                            <span className="font-medium font-mono text-xs">{inv.invoice_number}</span>
                            {isPaid ? (
                              <span className="text-green-600 font-medium">Pagada</span>
                            ) : (
                              <span className={`font-semibold ${isPartial ? 'text-yellow-600' : 'text-red-600'}`}>
                                {formatUSD(pending)}
                              </span>
                            )}
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="text-muted-foreground">Fecha</span>
                            <span className="font-medium text-foreground">{format(new Date(inv.created_at), 'dd/MM/yyyy')}</span>
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="text-muted-foreground">Total</span>
                            <span className="font-medium text-foreground">{formatUSD(inv.total_usd)}</span>
                          </div>
                          {!isPaid && (
                            <div className="flex justify-end gap-1 pt-1 border-t">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                title="Ver y pagar factura"
                                onClick={() => openInvoiceDetail(inv)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Payment history */}
              {payments.length > 0 && (
                <div>
                  <p className="text-sm font-medium mb-2">Historial de pagos</p>
                  <div className="hidden landscape:block border rounded overflow-hidden max-h-40 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left p-2 font-medium">Fecha</th>
                          <th className="text-right p-2 font-medium">Monto</th>
                          <th className="text-left p-2 font-medium">Metodo</th>
                          <th className="text-left p-2 font-medium">Nota</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={p.id} className="border-t">
                            <td className="p-2">{format(new Date(p.created_at), 'dd/MM/yyyy')}</td>
                            <td className="p-2 text-right text-green-600">{formatUSD(p.amount_usd)}</td>
                            <td className="p-2 text-muted-foreground">{paymentMethodLabel(p)}</td>
                            <td className="p-2 text-muted-foreground">{p.notes || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="landscape:hidden space-y-2 max-h-40 overflow-y-auto">
                    {payments.map((p) => (
                      <div key={p.id} className="border rounded-lg p-3 space-y-2">
                        <div className="flex justify-between items-start">
                          <span className="font-medium">{format(new Date(p.created_at), 'dd/MM/yyyy')}</span>
                          <span className="text-green-600 font-medium">{formatUSD(p.amount_usd)}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-muted-foreground">Metodo</span>
                          <span className="font-medium text-foreground">{paymentMethodLabel(p)}</span>
                        </div>
                        <div className="flex justify-between text-xs">
                          <span className="text-muted-foreground">Nota</span>
                          <span className="font-medium text-foreground">{p.notes || '-'}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Register payment */}
              {debtBalance > 0 && (
                <>
                  <Separator />
                  <div className="space-y-3">
                    <p className="text-sm font-medium">Registrar pago</p>
                    <div className="flex gap-2">
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        max={debtBalance}
                        placeholder="Monto USD"
                        value={paymentAmount}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                        className="flex-1"
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPaymentAmount(String(debtBalance.toFixed(2)))}
                      >
                        Pagar Todo
                      </Button>
                    </div>

                    {/* Payment method — same choices as the point of sale, so the
                        money is routed to the right place in the cash register. */}
                    <div className="space-y-1">
                      <p className="text-xs text-muted-foreground">Metodo de pago</p>
                      <div className="grid grid-cols-3 gap-2">
                        {([
                          ['cash', 'Efectivo', DollarSign],
                          ['card', 'Tarjeta', CreditCard],
                          ['transfer', 'Transfer.', ArrowRightLeft]
                        ] as [PayMethod, string, typeof DollarSign][]).map(([val, label, Icon]) => (
                          <Button
                            key={val}
                            type="button"
                            variant={payMethod === val ? 'default' : 'outline'}
                            size="sm"
                            className="flex-col h-auto py-2 gap-1"
                            onClick={() => setPayMethod(val)}
                          >
                            <Icon className="h-4 w-4" />
                            <span className="text-xs">{label}</span>
                          </Button>
                        ))}
                      </div>
                    </div>

                    {payMethod === 'cash' && (
                      <div className="space-y-1">
                        <p className="text-xs text-muted-foreground">Moneda del efectivo</p>
                        <div className="grid grid-cols-3 gap-2">
                          {(['USD', 'VES', 'COP'] as PayCurrency[]).map((cur) => (
                            <Button
                              key={cur}
                              type="button"
                              variant={payCurrency === cur ? 'default' : 'outline'}
                              size="sm"
                              onClick={() => setPayCurrency(cur)}
                            >
                              {cur === 'USD' ? 'Dolares' : cur === 'VES' ? 'Bolivares' : 'Pesos'}
                            </Button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Equivalent in the currency actually received. */}
                    {paymentAmount && !isNaN(parseFloat(paymentAmount)) && (
                      (payMethod !== 'cash' || payCurrency === 'VES') && rates.VES > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Equivale a {formatVES(convertCurrency(parseFloat(paymentAmount), rates.VES))}
                        </p>
                      ) : payMethod === 'cash' && payCurrency === 'COP' && rates.COP > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Equivale a {formatCOP(convertCurrency(parseFloat(paymentAmount), rates.COP))}
                        </p>
                      ) : null
                    )}

                    <Input
                      placeholder="Nota (opcional)"
                      value={paymentNotes}
                      onChange={(e) => setPaymentNotes(e.target.value)}
                    />
                    <Button
                      onClick={handleAddPayment}
                      disabled={!paymentAmount || isNaN(parseFloat(paymentAmount)) || parseFloat(paymentAmount) <= 0 || parseFloat(paymentAmount) > debtBalance}
                      className="w-full"
                    >
                      Registrar Pago
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      {/* Invoice detail dialog */}
      <Dialog open={invoiceDetailOpen} onOpenChange={setInvoiceDetailOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Eye className="h-5 w-5" />
              {invoiceDetail?.invoice_number}
            </DialogTitle>
          </DialogHeader>
          {invoiceDetail && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 text-sm gap-2">
                <div>
                  <span className="text-muted-foreground">Fecha: </span>
                  {format(new Date(invoiceDetail.created_at), 'dd/MM/yyyy HH:mm')}
                </div>
                <div>
                  <span className="text-muted-foreground">Cliente: </span>
                  {invoiceDetail.customer_name || 'Consumidor Final'}
                </div>
              </div>

              <div className="hidden landscape:block border rounded overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="text-left p-2 font-medium">Producto</th>
                      <th className="text-center p-2 font-medium">Cant</th>
                      <th className="text-right p-2 font-medium">P.U.</th>
                      <th className="text-right p-2 font-medium">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoiceDetail.items?.map((item, i) => (
                      <tr key={i} className="border-t">
                        <td className="p-2">{item.product_name}</td>
                        <td className="p-2 text-center">{item.quantity}</td>
                        <td className="p-2 text-right">{formatUSD(item.unit_price)}</td>
                        <td className="p-2 text-right">{formatUSD(item.subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="landscape:hidden space-y-2">
                {invoiceDetail.items?.map((item, i) => (
                  <div key={i} className="border rounded-lg p-3 space-y-2">
                    <div className="flex justify-between items-start">
                      <span className="font-medium">{item.product_name}</span>
                      <span className="font-medium text-foreground">{formatUSD(item.subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Cant</span>
                      <span className="font-medium text-foreground">{item.quantity}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">P.U.</span>
                      <span className="font-medium text-foreground">{formatUSD(item.unit_price)}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-between text-sm font-bold">
                <span>Total factura</span>
                <span>{formatUSD(invoiceDetail.total_usd)}</span>
              </div>

              {invoiceDetailPending < invoiceDetail.total_usd && (
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Ya abonado</span>
                  <span className="text-green-600">{formatUSD(invoiceDetail.total_usd - invoiceDetailPending)}</span>
                </div>
              )}

              <div className="flex justify-between items-center p-3 rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/20 dark:border-red-900">
                <span className="text-sm font-medium">Pendiente por cobrar</span>
                <span className="text-lg font-bold text-red-600">{formatUSD(invoiceDetailPending)}</span>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setInvoiceDetailOpen(false)}>
                  Cerrar
                </Button>
                <Button onClick={payInvoiceFromDetail} className="bg-green-600 hover:bg-green-700">
                  Registrar pago {formatUSD(invoiceDetailPending)}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Otorgar puntos / tickets a gusto */}
      <Dialog open={grantCustomer !== null} onOpenChange={(v) => { if (!v) setGrantCustomer(null) }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Gift className="h-5 w-5 text-fuchsia-600" />
              Otorgar a {grantCustomer?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Dale puntos o tickets para que empiece a participar. Aparecerá en la lista de participantes y los tickets se podrán imprimir desde Fidelidad.
            </p>
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <Star className="h-4 w-4 text-amber-500" /> Puntos
              </Label>
              <Input
                type="number"
                min="0"
                value={grantPoints}
                onChange={(e) => setGrantPoints(e.target.value)}
                placeholder="0"
              />
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <Ticket className="h-4 w-4" /> Tickets
              </Label>
              <Input
                type="number"
                min="0"
                value={grantTickets}
                onChange={(e) => setGrantTickets(e.target.value)}
                placeholder="0"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGrantCustomer(null)}>
              Cancelar
            </Button>
            <Button onClick={doGrant}>Otorgar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CustomerStatsDialog
        customer={statsCustomer}
        open={statsCustomer !== null}
        onOpenChange={(v) => {
          if (!v) setStatsCustomer(null)
        }}
      />
    </div>
  )
}
