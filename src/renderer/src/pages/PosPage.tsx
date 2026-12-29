import { useEffect, useState, useRef, useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { ReceiptData } from '../../../shared/receipt'
import { isMobileApp } from '@/lib/product-image'
import { scanBarcode } from '@/lib/barcode-scanner'
import { shareReceiptToWhatsApp } from '@/lib/whatsapp'
import { notifyLargeSale } from '@/lib/notifications'
import { NumericKeypad } from '@/components/NumericKeypad'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog'
import { useBarcode } from '@/hooks/use-barcode'
import { ProductThumb } from '@/components/ProductThumb'
import {
  formatUSD,
  formatVES,
  formatCOP,
  convertCurrency,
  getPaidCurrency,
  plainAmountIn
} from '@/lib/currency'
import {
  Barcode,
  Plus,
  Minus,
  Pencil,
  Trash2,
  Search,
  ShoppingCart,
  DollarSign,
  CreditCard,
  ArrowRightLeft,
  Printer,
  CheckCircle2,
  UserCheck,
  PlusCircle,
  Layers,
  Check,
  Pause,
  Clock,
  ArrowLeft,
  Camera,
  User,
  UserPlus,
  Package,
  MessageCircle,
  AlertTriangle,
  Ticket,
  Tag,
  X,
  Star,
  StickyNote
} from 'lucide-react'
import { format } from 'date-fns'
import { useLoyalty, pointsActive } from '@/hooks/useLoyalty'
import { printRaffleTickets } from '@/lib/raffle-tickets'

interface CouponOpt {
  id: number
  name: string
  kind: string
  value: number
}
interface RewardOpt {
  id: number
  name: string
  kind: string
  value: number
  cost_points: number
}

// USD discount a coupon/reward yields on a given pre-discount base (mirrors the
// backend; the backend recomputes authoritatively at checkout).
function discountOf(kind: string, value: number, base: number): number {
  if (base <= 0) return 0
  let d = kind === 'discount_usd' ? value : kind === 'discount_pct' ? (base * value) / 100 : 0
  d = Math.round(d * 100) / 100
  return Math.min(Math.max(d, 0), base)
}

interface Product {
  id: number
  barcode: string | null
  name: string
  price_usd: number
  stock: number
  has_image: number
  is_by_weight: number
}

interface CartItem {
  productId: number
  productName: string
  unitPrice: number
  quantity: number
  stock: number
  isByWeight: boolean
  isCustom?: boolean
}

interface CompletedInvoice {
  id: number
  invoice_number: string
  customer_name: string | null
  subtotal_usd: number
  total_usd: number
  discount_usd?: number
  rate_ves: number | null
  rate_cop: number | null
  total_ves: number | null
  total_cop: number | null
  payment_method: string
  cash_currency: string | null
  payment_amount_ves: number | null
  payment_amount_cop: number | null
  payments?: { method: string; amount: number }[]
  created_at: string
  items: { product_name: string; quantity: number; unit_price: number; subtotal: number }[]
}

interface ExchangeRate {
  currency: string
  rate: number
}

type MixMethod = 'cash' | 'card' | 'transfer' | 'credit'
type MixCurrency = 'USD' | 'VES' | 'COP'
interface MixLine {
  id: number
  method: MixMethod
  currency: MixCurrency
  amount: string
}

const MIX_METHOD_OPTS: { value: MixMethod; label: string }[] = [
  { value: 'cash', label: 'Efectivo' },
  { value: 'card', label: 'Tarjeta' },
  { value: 'transfer', label: 'Transferencia' },
  { value: 'credit', label: 'Crédito' }
]
const MIX_CURRENCY_LABEL: Record<MixCurrency, string> = { USD: '$', VES: 'Bs', COP: 'Pesos' }

interface PendingCart {
  id: number
  label: string | null
  cart_data: string
  created_at: string
}

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Efectivo',
  card: 'Tarjeta',
  transfer: 'Transferencia',
  credit: 'Credito',
  mixed: 'Pago Mixto'
}

interface PaymentLine {
  label: string
  amount: string
}

// Cart names on the phone show in full up to 20 chars; longer names are cut
// with an ellipsis so the row stays compact and the price stays visible.
function capName(name: string): string {
  return name.length > 20 ? `${name.slice(0, 20).trimEnd()}…` : name
}

function getPaymentSummary(inv: CompletedInvoice): { title: string; lines: PaymentLine[] } {
  const title = PAYMENT_METHOD_LABEL[inv.payment_method] ?? inv.payment_method

  if (inv.payment_method === 'cash') {
    let amount = formatUSD(inv.total_usd)
    if (inv.cash_currency === 'VES' && inv.total_ves) amount = formatVES(inv.total_ves)
    else if (inv.cash_currency === 'COP' && inv.total_cop) amount = formatCOP(inv.total_cop)
    return { title, lines: [{ label: 'Efectivo recibido', amount }] }
  }

  if (inv.payment_method === 'card') {
    const amount = inv.payment_amount_ves
      ? formatVES(inv.payment_amount_ves)
      : formatUSD(inv.total_usd)
    return { title, lines: [{ label: 'Cobrado en tarjeta', amount }] }
  }

  if (inv.payment_method === 'transfer') {
    let amount = formatUSD(inv.total_usd)
    if (inv.payment_amount_ves) amount = formatVES(inv.payment_amount_ves)
    else if (inv.payment_amount_cop) amount = formatCOP(inv.payment_amount_cop)
    return { title, lines: [{ label: 'Transferido', amount }] }
  }

  if (inv.payment_method === 'credit') {
    return { title, lines: [{ label: 'Monto fiado', amount: formatUSD(inv.total_usd) }] }
  }

  if (inv.payment_method === 'mixed' && inv.payments) {
    return {
      title,
      lines: inv.payments.map((p) => ({
        label: PAYMENT_METHOD_LABEL[p.method] ?? p.method,
        amount: formatUSD(p.amount)
      }))
    }
  }

  return { title, lines: [{ label: 'Total', amount: formatUSD(inv.total_usd) }] }
}

export default function PosPage(): JSX.Element {
  const location = useLocation()
  const navigate = useNavigate()
  const isStandaloneWindow = location.pathname === '/pos-window'

  const [cart, setCart] = useState<CartItem[]>([])
  const [editingQtyId, setEditingQtyId] = useState<number | null>(null)
  const [editingQtyValue, setEditingQtyValue] = useState('')
  const [rates, setRates] = useState<ExchangeRate[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [weightDialogOpen, setWeightDialogOpen] = useState(false)
  const [weightInput, setWeightInput] = useState('')
  const [pendingWeightProduct, setPendingWeightProduct] = useState<Product | null>(null)
  const [customDialogOpen, setCustomDialogOpen] = useState(false)
  const [customAmount, setCustomAmount] = useState('')
  const [customNote, setCustomNote] = useState('')
  const [searchResults, setSearchResults] = useState<Product[]>([])
  const [customers, setCustomers] = useState<{ id: number; name: string; id_rif: string | null }[]>([])
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null)
  // Meses de atraso por cliente. 2+ meses = deudor crítico: alerta roja y no
  // puede comprar a crédito (la deuda alta por monto no bloquea).
  const [overdueMonths, setOverdueMonths] = useState<Record<number, number>>({})
  // Barra de cliente en tres partes: búsqueda por nombre (incremental), por
  // cédula (autocompleta el nombre al coincidir) y botón para crear cliente.
  const [custNameQuery, setCustNameQuery] = useState('')
  const [custCedulaQuery, setCustCedulaQuery] = useState('')
  const [custDropdownOpen, setCustDropdownOpen] = useState(false)
  const [newCustomerDialogOpen, setNewCustomerDialogOpen] = useState(false)
  const [ncName, setNcName] = useState('')
  const [ncCedula, setNcCedula] = useState('')
  const [ncPhone, setNcPhone] = useState('')
  const [ncSector, setNcSector] = useState('')
  // Sectores ya usados, para sugerir al crear un cliente desde el POS.
  const [sectors, setSectors] = useState<string[]>([])
  // Diálogo para registrar un producto nuevo y agregarlo al carrito al momento.
  const [newProductDialogOpen, setNewProductDialogOpen] = useState(false)
  const [npName, setNpName] = useState('')
  const [npPrice, setNpPrice] = useState('')
  const [npStock, setNpStock] = useState('')
  const [npBarcode, setNpBarcode] = useState('')
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [cashCurrency, setCashCurrency] = useState('USD')
  const [transferCurrency, setTransferCurrency] = useState<'VES' | 'COP'>('VES')
  const [paymentVes, setPaymentVes] = useState('')
  const [paymentCop, setPaymentCop] = useState('')
  // Pago mixto: líneas dinámicas. Cada línea tiene método, moneda y monto EN ESA
  // moneda. El equivalente en USD se calcula para validar contra el total.
  const [mixedLines, setMixedLines] = useState<MixLine[]>([])
  const mixLineSeq = useRef(0)
  const [notification, setNotification] = useState('')
  // Confirmación al cerrar la ventana de venta con carrito no vacío.
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const { status: loyalty } = useLoyalty()
  const [pendingTickets, setPendingTickets] = useState<{
    count: number
    printed: boolean
    points: number
  }>({ count: 0, printed: false, points: 0 })
  const [couponDialogOpen, setCouponDialogOpen] = useState(false)
  const [activeCoupons, setActiveCoupons] = useState<CouponOpt[]>([])
  const [affordableRewards, setAffordableRewards] = useState<RewardOpt[]>([])
  const [selectedCoupon, setSelectedCoupon] = useState<CouponOpt | null>(null)
  // Automatic USD discount the selected customer's loyalty level grants.
  const [levelDiscount, setLevelDiscount] = useState(0)
  const [salePreview, setSalePreview] = useState<{ points: number; tickets: number }>({
    points: 0,
    tickets: 0
  })
  const [successDialogOpen, setSuccessDialogOpen] = useState(false)
  const [completedInvoice, setCompletedInvoice] = useState<CompletedInvoice | null>(null)
  const [pendingCarts, setPendingCarts] = useState<PendingCart[]>([])
  const [pauseDialogOpen, setPauseDialogOpen] = useState(false)
  // Nota opcional de la venta: se guarda en la factura y solo se ve en la lista
  // de facturas (no se imprime ni se muestra en otro lado).
  const [saleNote, setSaleNote] = useState('')
  const [noteDialogOpen, setNoteDialogOpen] = useState(false)
  const [pauseLabel, setPauseLabel] = useState('')
  const [pendingCartsOpen, setPendingCartsOpen] = useState(false)
  const [printBehavior, setPrintBehavior] = useState<'ask' | 'always' | 'never'>('ask')
  const barcodeInputRef = useRef<HTMLInputElement>(null)

  // Printing: one job at a time, no queue. `printingRef` blocks re-taps while a
  // job is in flight; the resolve dialog lets the cashier retry on failure.
  const printingRef = useRef(false)
  const [isPrinting, setIsPrinting] = useState(false)
  const [printErrorOpen, setPrintErrorOpen] = useState(false)
  const [printErrorMsg, setPrintErrorMsg] = useState('')
  const lastReceiptRef = useRef<{ html: string; receipt: ReceiptData } | null>(null)

  // Android-only POS: keep the sale view clean (no OS keyboard). Product search
  // and customer selection open dedicated full-screen views; quantities/weights
  // are entered with the in-app numeric keypad.
  const mobile = isMobileApp()
  const [mobileScreen, setMobileScreen] = useState<null | 'search'>(null)
  const [keypadTarget, setKeypadTarget] = useState<
    | { type: 'qty'; productId: number; current: number }
    | { type: 'weight'; product: Product }
    | null
  >(null)
  const [showScannerBtn, setShowScannerBtn] = useState(false)
  const [showCustomBtn, setShowCustomBtn] = useState(true)

  useEffect(() => {
    loadInitialData()
  }, [])

  // Prevent accidental close with unsaved cart in standalone window
  const cartRef = useRef(cart)
  cartRef.current = cart
  useEffect(() => {
    if (!isStandaloneWindow) return
    const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (cartRef.current.length > 0) {
        e.preventDefault()
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isStandaloneWindow])

  // Pressing Space always focuses the barcode input (unless already typing in a field).
  // Desktop only: the phone POS has no hardware keyboard and no barcode input in view.
  useEffect(() => {
    if (mobile) return
    const handleGlobalSpace = (e: KeyboardEvent): void => {
      if (e.code !== 'Space' && e.key !== ' ') return
      const target = e.target as HTMLElement
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) return
      e.preventDefault()
      barcodeInputRef.current?.focus()
    }
    document.addEventListener('keydown', handleGlobalSpace)
    return () => document.removeEventListener('keydown', handleGlobalSpace)
  }, [mobile])

  // Atajos de venta rápida (escritorio): "/" enfoca la búsqueda; F12 abre el
  // cobro cuando hay items. Enter/Tab dentro del diálogo confirman el pago.
  useEffect(() => {
    if (mobile) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      const typing =
        t.tagName === 'INPUT' ||
        t.tagName === 'TEXTAREA' ||
        t.tagName === 'SELECT' ||
        t.isContentEditable
      if (e.key === '/' && !typing) {
        e.preventDefault()
        barcodeInputRef.current?.focus()
      } else if (e.key === 'F12' && cart.length > 0 && !paymentDialogOpen) {
        e.preventDefault()
        setPaymentDialogOpen(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [mobile, cart.length, paymentDialogOpen])

  async function loadInitialData(): Promise<void> {
    const [ratesData, customersData, pendingCartsData, settings, overdue, sectorsData] =
      await Promise.all([
        window.api.getExchangeRates(),
        window.api.getCustomers(),
        window.api.getPendingCarts(),
        window.api.getAllSettings(),
        window.api.getCustomerOverdueMonths() as Promise<Record<number, number>>,
        window.api.getCustomerSectors() as Promise<string[]>
      ])
    setRates(ratesData)
    setCustomers(customersData)
    setOverdueMonths(overdue)
    setSectors(sectorsData)
    setPendingCarts(pendingCartsData)
    const pas = settings.print_after_sale
    if (pas === 'always' || pas === 'never') setPrintBehavior(pas)
    else setPrintBehavior('ask')
    setShowScannerBtn(settings.pos_mobile_show_scanner === 'true')
    setShowCustomBtn(settings.pos_mobile_show_custom !== 'false')
  }

  const getRate = (currency: string): number =>
    rates.find((r) => r.currency === currency)?.rate ?? 0

  // Pago mixto — conversión entre una moneda y su equivalente en USD.
  // native = usd * rate (igual que total_ves = total * rate_ves).
  const mixToUsd = (amount: number, currency: MixCurrency): number => {
    if (currency === 'USD') return amount
    const r = getRate(currency)
    return r ? amount / r : 0
  }
  const mixFromUsd = (usd: number, currency: MixCurrency): number => {
    if (currency === 'USD') return usd
    return usd * getRate(currency)
  }

  const addMixLine = (method: MixMethod = 'cash', currency: MixCurrency = 'USD'): void =>
    setMixedLines((lines) => [...lines, { id: ++mixLineSeq.current, method, currency, amount: '' }])
  const removeMixLine = (id: number): void =>
    setMixedLines((lines) => lines.filter((l) => l.id !== id))
  const updateMixLine = (id: number, patch: Partial<Omit<MixLine, 'id'>>): void =>
    setMixedLines((lines) =>
      lines.map((l) => {
        if (l.id !== id) return l
        const next = { ...l, ...patch }
        // El crédito siempre se registra en USD.
        if (next.method === 'credit') next.currency = 'USD'
        return next
      })
    )

  // Al elegir "Pago Mixto" por primera vez, siembra una línea para empezar.
  useEffect(() => {
    if (paymentMethod === 'mixed' && mixedLines.length === 0) addMixLine('cash', 'USD')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentMethod])

  // Deudor crítico: 2+ meses de atraso en su deuda más vieja. No puede comprar
  // a crédito y se marca con una alerta roja junto al nombre.
  const CRITICAL_MONTHS = 2
  const isCriticalCustomer = (id: number | null | undefined): boolean =>
    id != null && (overdueMonths[id] ?? 0) >= CRITICAL_MONTHS
  const selectedIsCritical = isCriticalCustomer(selectedCustomerId)

  const addToCart = useCallback(
    (product: Product) => {
      if (product.is_by_weight) {
        // On the phone use the in-app numeric keypad instead of a text input so
        // the OS keyboard never appears.
        if (mobile) {
          setKeypadTarget({ type: 'weight', product })
          return
        }
        setPendingWeightProduct(product)
        setWeightInput('')
        setWeightDialogOpen(true)
        return
      }
      addToCartDirect(product, 1, false)
    },
    [mobile]
  )

  async function handleScanCamera(): Promise<void> {
    const code = await scanBarcode()
    if (!code) return
    const product = await window.api.getProductByBarcode(code)
    if (product) addToCart(product)
    else showNotification(`Producto no encontrado: ${code}`)
  }

  function handleKeypadConfirm(value: string): void {
    if (!keypadTarget) return
    if (keypadTarget.type === 'qty') {
      setQuantityExact(keypadTarget.productId, value)
    } else {
      const weight = parseFloat(value)
      if (Number.isFinite(weight) && weight > 0) {
        addToCartDirect(keypadTarget.product, weight, true)
      }
    }
    setKeypadTarget(null)
  }

  function addToCartDirect(product: Product, quantity: number, isByWeight: boolean): void {
    setCart((prev) => {
      const existing = prev.find((item) => item.productId === product.id)
      if (existing && !isByWeight) {
        // Se permite superar el stock: el producto se vende igual y al carrito
        // se le muestra un ícono de alerta. El stock se ajusta al cobrar.
        return prev.map((item) =>
          item.productId === product.id ? { ...item, quantity: item.quantity + quantity } : item
        )
      }
      return [
        ...prev,
        {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price_usd,
          quantity,
          stock: product.stock,
          isByWeight
        }
      ]
    })
  }

  function handleAddCustom(): void {
    const amount = parseFloat(customAmount)
    if (isNaN(amount) || amount <= 0 || !customNote.trim()) return
    setCart((prev) => [
      ...prev,
      {
        productId: 0,
        productName: customNote.trim(),
        unitPrice: amount,
        quantity: 1,
        stock: 9999,
        isByWeight: false,
        isCustom: true
      }
    ])
    setCustomDialogOpen(false)
    setCustomAmount('')
    setCustomNote('')
    barcodeInputRef.current?.focus()
  }

  // ---- Cliente: selección / búsqueda / creación ----
  type CustomerLite = { id: number; name: string; id_rif: string | null }

  function selectCustomer(c: CustomerLite): void {
    setSelectedCustomerId(c.id)
    setCustNameQuery(c.name)
    setCustCedulaQuery(c.id_rif ?? '')
    setCustDropdownOpen(false)
  }

  function clearCustomer(): void {
    setSelectedCustomerId(null)
    setCustNameQuery('')
    setCustCedulaQuery('')
    setCustDropdownOpen(false)
  }

  function handleCedulaChange(value: string): void {
    setCustCedulaQuery(value)
    setSelectedCustomerId(null)
    const q = value.trim().toLowerCase()
    if (!q) return
    // Si la cédula coincide exactamente con un cliente, autocompleta el nombre.
    const match = customers.find((c) => (c.id_rif ?? '').toLowerCase() === q)
    if (match) {
      setSelectedCustomerId(match.id)
      setCustNameQuery(match.name)
    }
  }

  function openCreateCustomer(): void {
    setNcName(custNameQuery.trim())
    setNcCedula(custCedulaQuery.trim())
    setNcPhone('')
    setNcSector('')
    setCustDropdownOpen(false)
    setNewCustomerDialogOpen(true)
  }

  async function handleCreateCustomer(): Promise<void> {
    const name = ncName.trim()
    if (!name) {
      showNotification('El nombre del cliente es obligatorio')
      return
    }
    const created = (await window.api.createCustomer({
      name,
      id_rif: ncCedula.trim() || undefined,
      phone: ncPhone.trim() || undefined,
      sector: ncSector.trim() || undefined
    })) as CustomerLite
    setCustomers(await window.api.getCustomers())
    setSectors((await window.api.getCustomerSectors()) as string[])
    selectCustomer(created)
    setNewCustomerDialogOpen(false)
    setNcName('')
    setNcCedula('')
    setNcPhone('')
    setNcSector('')
  }

  async function handleCreateProduct(): Promise<void> {
    const name = npName.trim()
    const price = parseFloat(npPrice)
    if (!name || !Number.isFinite(price) || price <= 0) {
      showNotification('Nombre y precio válidos son obligatorios')
      return
    }
    const stock = parseInt(npStock, 10)
    const created = (await window.api.createProduct({
      name,
      price_usd: price,
      stock: Number.isFinite(stock) ? stock : 0,
      barcode: npBarcode.trim() || undefined
    })) as Product
    addToCartDirect(created, 1, false)
    setNewProductDialogOpen(false)
    setNpName('')
    setNpPrice('')
    setNpStock('')
    setNpBarcode('')
    barcodeInputRef.current?.focus()
  }

  function handleConfirmWeight(): void {
    const weight = parseFloat(weightInput)
    if (!pendingWeightProduct || isNaN(weight) || weight <= 0) return
    addToCartDirect(pendingWeightProduct, weight, true)
    setWeightDialogOpen(false)
    setPendingWeightProduct(null)
    barcodeInputRef.current?.focus()
  }

  const { handleKeyDown } = useBarcode({
    onScan: async (barcode) => {
      const product = await window.api.getProductByBarcode(barcode)
      if (product) {
        addToCart(product)
      } else {
        showNotification(`Producto no encontrado: ${barcode}`)
      }
      if (barcodeInputRef.current) {
        barcodeInputRef.current.value = ''
        barcodeInputRef.current.focus()
      }
    },
    onManualSubmit: async (text) => {
      // Try barcode first, then search
      const product = await window.api.getProductByBarcode(text)
      if (product) {
        addToCart(product)
      } else {
        const results = await window.api.searchProducts(text)
        setSearchResults(results)
      }
      if (barcodeInputRef.current) {
        barcodeInputRef.current.value = ''
        barcodeInputRef.current.focus()
      }
    }
  })

  async function handleSearch(query: string): Promise<void> {
    setSearchQuery(query)
    if (query.length >= 2) {
      setSearchResults(await window.api.searchProducts(query))
    } else {
      setSearchResults([])
    }
  }

  function updateQuantity(productId: number, delta: number): void {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId) return item
          const newQty = item.quantity + delta
          if (newQty <= 0) return null
          // Se permite superar el stock (venta sin stock); el carrito marca la alerta.
          return { ...item, quantity: newQty }
        })
        .filter(Boolean) as CartItem[]
    )
  }

  function setQuantityExact(productId: number, value: string): void {
    const qty = parseInt(value, 10)
    if (!Number.isFinite(qty) || qty <= 0) {
      setEditingQtyId(null)
      setEditingQtyValue('')
      return
    }
    setCart((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item
        // Se permite superar el stock (venta sin stock); el carrito marca la alerta.
        return { ...item, quantity: qty }
      })
    )
    setEditingQtyId(null)
    setEditingQtyValue('')
  }

  function removeFromCart(productId: number): void {
    setCart((prev) => prev.filter((item) => item.productId !== productId))
  }

  function showNotification(msg: string): void {
    setNotification(msg)
    setTimeout(() => setNotification(''), 3000)
  }

  async function handleConfirmPause(): Promise<void> {
    try {
      await window.api.createPendingCart({
        label: pauseLabel.trim() || undefined,
        cartItems: cart
      })
      setCart([])
      setPauseLabel('')
      setSaleNote('')
      setPauseDialogOpen(false)
      const updated = await window.api.getPendingCarts()
      setPendingCarts(updated)
      showNotification('Carrito pausado')
      barcodeInputRef.current?.focus()
    } catch (err) {
      showNotification(`Error: ${(err as Error).message}`)
    }
  }

  async function handleRestoreCart(pendingCart: PendingCart): Promise<void> {
    try {
      const cartItems = JSON.parse(pendingCart.cart_data)
      setCart(cartItems)
      await window.api.deletePendingCart(pendingCart.id)
      const updated = await window.api.getPendingCarts()
      setPendingCarts(updated)
      setPendingCartsOpen(false)
      showNotification('Carrito restaurado')
      barcodeInputRef.current?.focus()
    } catch (err) {
      showNotification(`Error: ${(err as Error).message}`)
    }
  }

  async function handleDeletePendingCart(id: number): Promise<void> {
    try {
      await window.api.deletePendingCart(id)
      const updated = await window.api.getPendingCarts()
      setPendingCarts(updated)
      showNotification('Carrito eliminado')
    } catch (err) {
      showNotification(`Error: ${(err as Error).message}`)
    }
  }

  const loadCoupons = useCallback(async (customerId: number): Promise<void> => {
    const [cp, rw] = await Promise.all([
      window.api.getActiveCoupons(customerId) as Promise<CouponOpt[]>,
      window.api.getAffordableDiscountRewards(customerId) as Promise<RewardOpt[]>
    ])
    setActiveCoupons(cp)
    setAffordableRewards(rw)
  }, [])

  // Load the selected customer's coupons / affordable discount rewards; clear any
  // applied coupon whenever the customer changes.
  useEffect(() => {
    setSelectedCoupon(null)
    if (!loyalty.enabled || !selectedCustomerId) {
      setActiveCoupons([])
      setAffordableRewards([])
      return
    }
    void loadCoupons(selectedCustomerId)
  }, [loyalty.enabled, selectedCustomerId, loadCoupons])

  // Automatic discount from the customer's loyalty level (recomputed as the
  // cart changes so the shown total matches what the backend will charge).
  useEffect(() => {
    const sub = cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
    if (!loyalty.enabled || !selectedCustomerId || sub <= 0) {
      setLevelDiscount(0)
      return
    }
    let cancelled = false
    void (async () => {
      const d = (await window.api.getLevelDiscount(selectedCustomerId, sub)) as number
      if (!cancelled) setLevelDiscount(d || 0)
    })()
    return () => {
      cancelled = true
    }
  }, [loyalty.enabled, selectedCustomerId, cart])

  // Live preview of the points / raffle tickets the current cart will grant the
  // selected customer (uses the backend so it matches the real earning rules).
  useEffect(() => {
    if (!loyalty.enabled || !selectedCustomerId || cart.length === 0) {
      setSalePreview({ points: 0, tickets: 0 })
      return
    }
    let cancelled = false
    const t = cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
    const couponDisc = selectedCoupon ? discountOf(selectedCoupon.kind, selectedCoupon.value, t) : 0
    const disc = Math.min(t, couponDisc + levelDiscount)
    const currency =
      paymentMethod === 'cash' ? cashCurrency : paymentCop ? 'COP' : paymentVes ? 'VES' : 'USD'
    void (async () => {
      const p = (await window.api.previewSaleLoyalty({
        customerId: selectedCustomerId,
        invoiceId: 0,
        totalUsd: Math.max(0, t - disc),
        paymentMethod,
        currency,
        items: cart.map((i) => ({ productId: i.isCustom ? null : i.productId, quantity: i.quantity }))
      })) as { points: number; tickets: number }
      if (!cancelled) setSalePreview(p)
    })()
    return () => {
      cancelled = true
    }
  }, [loyalty.enabled, selectedCustomerId, cart, selectedCoupon, levelDiscount, paymentMethod, cashCurrency, paymentVes, paymentCop])

  const subtotal = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0)
  const couponDiscount = selectedCoupon
    ? discountOf(selectedCoupon.kind, selectedCoupon.value, subtotal)
    : 0
  // Total discount = coupon + level, capped at the subtotal (matches the backend).
  const totalDiscount = Math.min(subtotal, couponDiscount + levelDiscount)
  // `total` is the amount actually due (after discounts); the rest of the POS
  // keeps using it for payments, equivalents and the mixed-payment check.
  const total = Math.max(0, subtotal - totalDiscount)

  // Pago mixto: total asignado (en USD) y lo que falta. Se calculan aquí, después
  // de `total`, porque `mixRemainingUsd` depende de él.
  const mixAssignedUsd = mixedLines.reduce(
    (s, l) => s + mixToUsd(parseFloat(l.amount) || 0, l.currency),
    0
  )
  const mixRemainingUsd = total - mixAssignedUsd

  async function handleConfirmPayment(): Promise<void> {
    if (paymentMethod === 'credit' && !selectedCustomerId) {
      showNotification('Debe seleccionar un cliente para pago a credito')
      return
    }
    // Líneas de pago mixto con monto válido (monto en su propia moneda).
    const mixLines = mixedLines
      .map((l) => ({ method: l.method, currency: l.currency, amount: parseFloat(l.amount) || 0 }))
      .filter((l) => l.amount > 0)
    const mixHasCredit = mixLines.some((l) => l.method === 'credit')
    // Un deudor crítico (2+ meses de atraso) no puede sumar más deuda a crédito.
    if (
      selectedIsCritical &&
      (paymentMethod === 'credit' || (paymentMethod === 'mixed' && mixHasCredit))
    ) {
      showNotification('Cliente con deuda crítica: no puede comprar a crédito')
      return
    }
    if (paymentMethod === 'mixed') {
      if (mixLines.length === 0) {
        showNotification('Agregue al menos una línea de pago')
        return
      }
      const assignedUsd = mixLines.reduce((s, l) => s + mixToUsd(l.amount, l.currency), 0)
      const diff = Math.abs(assignedUsd - total)
      if (diff > 0.01) {
        showNotification(`El monto asignado (${formatUSD(assignedUsd)}) no coincide con el total (${formatUSD(total)})`)
        return
      }
      if (mixHasCredit && !selectedCustomerId) {
        showNotification('Debe seleccionar un cliente para incluir pago a credito')
        return
      }
    }
    try {
      const invoiceData: Record<string, unknown> = {
        customerId: selectedCustomerId || undefined,
        items: cart.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          isCustom: item.isCustom || false
        })),
        paymentMethod,
        cashCurrency: paymentMethod === 'cash' ? cashCurrency : undefined,
        paymentAmountVes: (paymentMethod === 'card' || (paymentMethod === 'transfer' && transferCurrency === 'VES')) && paymentVes ? parseFloat(paymentVes) || undefined : undefined,
        paymentAmountCop: paymentMethod === 'transfer' && transferCurrency === 'COP' && paymentCop ? parseFloat(paymentCop) || undefined : undefined,
        couponId: selectedCoupon?.id,
        notes: saleNote.trim() || undefined
      }
      if (paymentMethod === 'mixed') {
        // amount va en la moneda de la línea; el backend calcula el USD.
        invoiceData.payments = mixLines
      }
      const invoice = await window.api.createInvoice(invoiceData)

      // Fetch full invoice with items for printing
      const fullInvoice = await window.api.getInvoiceById(invoice.id)
      setCompletedInvoice(fullInvoice)

      // Phone notification for large sales (Android only; no-op on PC).
      void notifyLargeSale(fullInvoice.total_usd, fullInvoice.invoice_number)

      setCart([])
      setSelectedCustomerId(null)
      setCustNameQuery('')
      setCustCedulaQuery('')
      setSelectedCoupon(null)
      setSaleNote('')
      setPaymentDialogOpen(false)
      setPaymentMethod('cash')
      setCashCurrency('USD')
      setPaymentVes('')
      setPaymentCop('')
      setMixedLines([])

      setSuccessDialogOpen(true)

      if (printBehavior === 'always') {
        handlePrintInvoice(fullInvoice)
      }

      // Loyalty earned on this sale: shown in the success dialog, plus the ticket
      // print offer when physical tickets are enabled.
      setPendingTickets({ count: 0, printed: false, points: 0 })
      if (loyalty.enabled) {
        const s = (await window.api.getInvoiceLoyaltySummary(fullInvoice.id)) as {
          points: number
          tickets: number
        }
        setPendingTickets({
          count: loyalty.tickets_enabled ? s.tickets : 0,
          printed: false,
          points: s.points
        })
      }

      // Reload rates in case they changed
      const newRates = await window.api.getExchangeRates()
      setRates(newRates)
    } catch (err) {
      showNotification(`Error: ${(err as Error).message}`)
    }
  }

  function applyExistingCoupon(c: CouponOpt): void {
    setSelectedCoupon(c)
    setCouponDialogOpen(false)
  }

  async function redeemAndApply(r: RewardOpt): Promise<void> {
    if (!selectedCustomerId) return
    try {
      const res = (await window.api.redeemLoyaltyReward(selectedCustomerId, r.id)) as {
        coupon: CouponOpt | null
      }
      if (res.coupon) {
        setSelectedCoupon({
          id: res.coupon.id,
          name: res.coupon.name,
          kind: res.coupon.kind,
          value: res.coupon.value
        })
      }
      await loadCoupons(selectedCustomerId)
      setCouponDialogOpen(false)
      showNotification(`Cupón activado: ${r.name}`)
    } catch (e) {
      showNotification((e as Error).message || 'No se pudo canjear')
    }
  }

  async function handlePrintTickets(): Promise<void> {
    if (!completedInvoice) return
    const res = await printRaffleTickets(completedInvoice.id)
    if (res.ok) {
      setPendingTickets((p) => ({ ...p, printed: true }))
      showNotification(`${res.count} ticket(s) de rifa impresos`)
    } else if (res.error) {
      showNotification(res.error)
    }
  }

  // Builds the loyalty footer lines for a sale receipt (points/tickets earned +
  // active raffle name), gated by the loyalty config toggles. Empty → omitted.
  async function buildLoyaltyLines(invId: number): Promise<string[] | undefined> {
    if (!loyalty.enabled || (!loyalty.show_reward_on_receipt && !loyalty.show_raffle_on_receipt)) {
      return undefined
    }
    const lines: string[] = []
    let tickets = 0
    let raffleName: string | null = null
    if (loyalty.raffle_enabled) {
      try {
        const t = (await window.api.getInvoiceTickets(invId)) as {
          count: number
          raffleName: string | null
        }
        tickets = t?.count ?? 0
        raffleName = t?.raffleName ?? null
      } catch {
        // ignore; just omit the ticket info
      }
    }
    if (loyalty.show_reward_on_receipt) {
      let points = 0
      if (pointsActive(loyalty.mode)) {
        try {
          const map = (await window.api.getLoyaltyPointsByInvoice()) as Record<number, number>
          points = map[invId] ?? 0
        } catch {
          points = 0
        }
      }
      const parts: string[] = []
      if (points > 0) parts.push(`${points} pts`)
      if (tickets > 0) parts.push(`${tickets} ticket(s) de rifa`)
      if (parts.length) lines.push(`Ganaste ${parts.join(' + ')}`)
    }
    if (loyalty.show_raffle_on_receipt && raffleName) {
      lines.push(`Participas en la rifa: ${raffleName}`)
    }
    return lines.length ? lines : undefined
  }

  async function handlePrintInvoice(invoiceArg?: typeof completedInvoice): Promise<void> {
    const inv = invoiceArg ?? completedInvoice
    if (!inv) return

    const paid = getPaidCurrency(inv)
    const fmt = (usd: number): string => plainAmountIn(usd, paid, inv.rate_ves, inv.rate_cop)
    const itemsHtml = inv.items
      .map(
        (item) => `
      <tr>
        <td style="padding:2px 0">${item.product_name}</td>
        <td style="text-align:center">${item.quantity}</td>
        <td style="text-align:right">${fmt(item.unit_price)}</td>
        <td style="text-align:right">${fmt(item.subtotal)}</td>
      </tr>`
      )
      .join('')

    const summary = getPaymentSummary(inv)
    const paymentLinesHtml = summary.lines
      .map((line) => {
        if (summary.lines.length > 1) {
          return `<div class="center">${line.label}: ${line.amount}</div>`
        }
        return `<div class="center bold">${line.amount}</div>`
      })
      .join('')

    const settings = await window.api.getAllSettings()
    const fs = parseInt(settings.receipt_font_size) || 14
    const fw = settings.receipt_font_weight || '700'
    const rTitle = (settings.receipt_title || '').trim()
    const rm = parseInt(settings.receipt_margin) || 4

    const loyaltyLines = await buildLoyaltyLines(inv.id)
    const loyaltyHtml = loyaltyLines
      ? `<div class="divider"></div>${loyaltyLines
          .map((l) => `<div class="center">${l}</div>`)
          .join('')}`
      : ''

    const html = `
      <html><head><title>${inv.invoice_number}</title>
      <style>
        @page { size: 58mm auto; margin: 0; }
        * { box-sizing: border-box; }
        body { font-family: 'Courier New', Courier, monospace; font-size: ${fs}px; font-weight: ${fw}; color: #000; width: 58mm; margin: 0; padding: 3mm ${rm}mm; }
        table { width: 100%; border-collapse: collapse; }
        td, th { font-size: ${fs - 1}px; font-weight: ${fw}; padding: 2px 0; }
        .divider { border-top: 1.5px solid #000; margin: 5px 0; }
        .center { text-align: center; }
        .right { text-align: right; }
        .bold { font-weight: 900; }
        .label { font-size: ${fs - 1}px; font-weight: ${fw}; text-transform: uppercase; }
      </style></head><body>
        ${rTitle ? `<div class="center bold" style="font-size:${fs + 3}px">${rTitle}</div>` : ''}
        <div class="center bold" style="font-size:${fs + 2}px">${inv.invoice_number}</div>
        <div class="center">${format(new Date(inv.created_at), 'dd/MM/yyyy HH:mm')}</div>
        ${inv.customer_name ? `<div class="center">${inv.customer_name}</div>` : ''}
        <div class="divider"></div>
        <table>
          <tr><th style="text-align:left">Producto</th><th>Cant</th><th style="text-align:right">P.U.</th><th style="text-align:right">Total</th></tr>
          ${itemsHtml}
        </table>
        <div class="divider"></div>
        ${
          inv.discount_usd && inv.discount_usd > 0
            ? `<div class="right">Subtotal: ${fmt(inv.subtotal_usd)}</div>
               <div class="right">Descuento: -${fmt(inv.discount_usd)}</div>`
            : ''
        }
        <div class="right bold" style="font-size:${fs + 1}px">TOTAL: ${fmt(inv.total_usd)}</div>
        <div class="divider"></div>
        <div class="center label">Compra en ${summary.title}</div>
        ${paymentLinesHtml}
        ${loyaltyHtml}
        <div class="center" style="margin-top:8px">Gracias por su compra!</div>
      </body></html>
    `

    const receipt: ReceiptData = {
      title: rTitle || undefined,
      invoiceNumber: inv.invoice_number,
      dateText: format(new Date(inv.created_at), 'dd/MM/yyyy HH:mm'),
      customerName: inv.customer_name || undefined,
      items: inv.items.map((item) => ({
        name: item.product_name,
        qty: String(item.quantity),
        unitPrice: fmt(item.unit_price),
        total: fmt(item.subtotal)
      })),
      totalText: fmt(inv.total_usd),
      footerTitle: summary.title ? `Compra en ${summary.title}` : undefined,
      paymentLines: summary.lines.map((line) => ({
        label: summary.lines.length > 1 ? line.label : '',
        amount: line.amount
      })),
      loyaltyLines,
      thanks: 'Gracias por su compra!'
    }

    await printReceiptJob(html, receipt)
  }

  // Sends exactly one receipt to the printer. Guarded so rapid taps (common on a
  // laggy LAN) can't stack jobs into the printer's queue, which is what caused
  // blank paper feeds and duplicate copies. No automatic retry: if it doesn't
  // print, we cancel the job and open a resolve dialog for a manual retry.
  async function printReceiptJob(html: string, receipt: ReceiptData): Promise<boolean> {
    if (printingRef.current) return false
    printingRef.current = true
    setIsPrinting(true)
    lastReceiptRef.current = { html, receipt }
    try {
      const result = await window.api.printReceipt(html, receipt)
      if (result.success) {
        setPrintErrorOpen(false)
        return true
      }
      setPrintErrorMsg(result.error || 'No se pudo imprimir la factura.')
      setPrintErrorOpen(true)
      return false
    } catch (err) {
      setPrintErrorMsg((err as Error).message)
      setPrintErrorOpen(true)
      return false
    } finally {
      printingRef.current = false
      setIsPrinting(false)
    }
  }

  function retryPrint(): void {
    const last = lastReceiptRef.current
    if (last) void printReceiptJob(last.html, last.receipt)
  }

  // Structured receipt for the WhatsApp PDF (same content as the printed one).
  async function buildReceiptData(inv: NonNullable<typeof completedInvoice>): Promise<ReceiptData> {
    const paid = getPaidCurrency(inv)
    const fmt = (usd: number): string => plainAmountIn(usd, paid, inv.rate_ves, inv.rate_cop)
    const summary = getPaymentSummary(inv)
    const settings = await window.api.getAllSettings()
    const rTitle = (settings.receipt_title || '').trim()
    return {
      title: rTitle || undefined,
      invoiceNumber: inv.invoice_number,
      dateText: format(new Date(inv.created_at), 'dd/MM/yyyy HH:mm'),
      customerName: inv.customer_name || undefined,
      items: inv.items.map((item) => ({
        name: item.product_name,
        qty: String(item.quantity),
        unitPrice: fmt(item.unit_price),
        total: fmt(item.subtotal)
      })),
      totalText: fmt(inv.total_usd),
      footerTitle: summary.title ? `Compra en ${summary.title}` : undefined,
      paymentLines: summary.lines.map((line) => ({
        label: summary.lines.length > 1 ? line.label : '',
        amount: line.amount
      })),
      loyaltyLines: await buildLoyaltyLines(inv.id),
      thanks: 'Gracias por su compra!'
    }
  }

  async function handleShareWhatsApp(): Promise<void> {
    if (!completedInvoice) return
    const receipt = await buildReceiptData(completedInvoice)
    const res = await shareReceiptToWhatsApp(receipt, `Factura ${completedInvoice.invoice_number}`)
    if (!res.ok && res.error) showNotification(`Error al compartir: ${res.error}`)
  }

  function handleCloseSuccess(): void {
    setSuccessDialogOpen(false)
    setCompletedInvoice(null)
    if (isStandaloneWindow) {
      window.close()
      return
    }
    // On the phone the POS view hides the sidebar; once the sale is done send the
    // user to the invoice history, which restores the normal layout + sidebar.
    if (isMobileApp()) {
      navigate('/invoices')
      return
    }
    barcodeInputRef.current?.focus()
  }

  // Botón de cerrar de la ventana de venta: si hay carrito, pide confirmación.
  function requestCloseWindow(): void {
    if (cart.length > 0) setCancelConfirmOpen(true)
    else void window.api.closeWindow()
  }

  return (
    <div className={`flex flex-col landscape:flex-row ${isStandaloneWindow ? 'h-screen' : 'h-full'}`}>
      {isStandaloneWindow && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={requestCloseWindow}
          title="Cerrar venta"
          className="fixed right-3 top-3 z-50 h-9 w-9 rounded-full bg-background/90 shadow-md"
        >
          <X className="h-5 w-5" />
        </Button>
      )}

      <Dialog open={cancelConfirmOpen} onOpenChange={setCancelConfirmOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>¿Cancelar esta venta?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            El carrito tiene {cart.reduce((s, i) => s + i.quantity, 0)} artículo(s). Si cierras la
            ventana se perderá esta venta.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelConfirmOpen(false)}>
              Volver
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setCart([])
                void window.api.closeWindow()
              }}
            >
              Cancelar venta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Left panel - Cart */}
      <div className="flex-1 min-h-0 flex flex-col p-4 landscape:border-r order-last landscape:order-none">
        {/* Customer selector: nombre (incremental) · cédula (autocompleta) · agregar */}
        <div className="mb-4 space-y-1">
          <div className="flex items-start gap-2">
          <div className="relative flex-1 min-w-0">
            <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            {selectedIsCritical && (
              <AlertTriangle className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-red-500" />
            )}
            <Input
              className={selectedIsCritical ? 'pl-9 pr-8' : 'pl-9'}
              placeholder="Cliente (nombre)..."
              value={custNameQuery}
              onFocus={() => setCustDropdownOpen(true)}
              onBlur={() => setTimeout(() => setCustDropdownOpen(false), 150)}
              onChange={(e) => {
                setCustNameQuery(e.target.value)
                setSelectedCustomerId(null)
                setCustDropdownOpen(true)
              }}
            />
            {custDropdownOpen &&
              custNameQuery.trim().length > 0 &&
              (() => {
                const q = custNameQuery.trim().toLowerCase()
                const matches = customers
                  .filter((c) => c.name.toLowerCase().includes(q))
                  .slice(0, 8)
                if (matches.length === 0) return null
                return (
                  <div className="absolute z-30 top-full left-0 right-0 mt-1 max-h-60 overflow-auto rounded-md border bg-popover shadow-md">
                    {matches.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="w-full text-left px-3 py-2 text-sm hover:bg-accent flex items-center justify-between gap-2"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => selectCustomer(c)}
                      >
                        <span className="truncate flex items-center gap-1">
                          {isCriticalCustomer(c.id) && (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                          )}
                          {c.name}
                        </span>
                        {c.id_rif && (
                          <span className="text-xs text-muted-foreground shrink-0">{c.id_rif}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )
              })()}
          </div>
          <Input
            className="w-28 shrink-0"
            placeholder="Cédula..."
            value={custCedulaQuery}
            onChange={(e) => handleCedulaChange(e.target.value)}
          />
          <Button
            variant="outline"
            size="icon"
            className="shrink-0"
            title="Agregar cliente"
            onClick={openCreateCustomer}
          >
            <UserPlus className="h-4 w-4" />
          </Button>
          {(selectedCustomerId !== null || custNameQuery || custCedulaQuery) && (
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              title="Consumidor Final"
              onClick={clearCustomer}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
          </div>
          {selectedIsCritical && (
            <p className="flex items-center gap-1 text-xs font-medium text-red-600">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Deuda crítica ({overdueMonths[selectedCustomerId as number]} meses de atraso) — no puede comprar a crédito.
            </p>
          )}
        </div>

        {/* Cart items */}
        <div className="flex-1 overflow-auto">
          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
              <ShoppingCart className="h-12 w-12 mb-2 opacity-30" />
              <p>Carrito vacio</p>
              <p className="text-xs">
                {mobile ? 'Toca "Buscar producto" para comenzar' : 'Escanea un producto para comenzar'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {cart.map((item, idx) =>
                mobile ? (
                <div
                  key={item.isCustom || item.isByWeight ? `custom-${idx}` : item.productId}
                  className="p-3 border rounded-lg space-y-2"
                >
                  {/* Row 1: name (up to 20 chars) + unit price + delete */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug flex items-center gap-1">
                        {!item.isCustom && item.quantity > item.stock && (
                          <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                        )}
                        <span className="truncate">{capName(item.productName)}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {item.isCustom ? 'Ingreso personalizado' : `${formatUSD(item.unitPrice)}${item.isByWeight ? '/kg' : ' c/u'}`}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      onClick={() => (item.isByWeight || item.isCustom) ? setCart(prev => prev.filter((_, i) => i !== idx)) : removeFromCart(item.productId)}
                    >
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </div>
                  {/* Row 2: quantity control + line total (own row, prices never covered) */}
                  <div className="flex items-center justify-between gap-2">
                    {item.isCustom ? (
                      <span className="text-sm font-medium text-blue-500 flex items-center">
                        <PlusCircle className="h-4 w-4 mr-1" />
                        1
                      </span>
                    ) : item.isByWeight ? (
                      <span className="text-sm font-medium">{item.quantity.toFixed(3)} kg</span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-9 w-9"
                          onClick={() => updateQuantity(item.productId, -1)}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <button
                          className="h-9 min-w-[3rem] px-3 rounded-md border font-medium text-center"
                          onClick={() =>
                            setKeypadTarget({
                              type: 'qty',
                              productId: item.productId,
                              current: item.quantity
                            })
                          }
                        >
                          {item.quantity}
                        </button>
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-9 w-9"
                          onClick={() => updateQuantity(item.productId, 1)}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                    <div className="text-right shrink-0">
                      <p className="font-semibold">{formatUSD(item.unitPrice * item.quantity)}</p>
                      {(getRate('VES') > 0 || getRate('COP') > 0) && (
                        <p className="text-xs text-muted-foreground/80 leading-tight">
                          {getRate('VES') > 0 && (
                            <span className="block">
                              {formatVES(convertCurrency(item.unitPrice * item.quantity, getRate('VES')))}
                            </span>
                          )}
                          {getRate('COP') > 0 && (
                            <span className="block">
                              {formatCOP(convertCurrency(item.unitPrice * item.quantity, getRate('COP')))}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                ) : (
                <div
                  key={item.isCustom || item.isByWeight ? `custom-${idx}` : item.productId}
                  className="flex items-center gap-3 p-3 border rounded-lg"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate flex items-center gap-1">
                      {!item.isCustom && item.quantity > item.stock && (
                        <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                      )}
                      <span className="truncate">{item.productName}</span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {item.isCustom ? 'Ingreso personalizado' : `${formatUSD(item.unitPrice)}${item.isByWeight ? '/kg' : ' c/u'}`}
                    </p>
                    {!item.isCustom && (getRate('VES') > 0 || getRate('COP') > 0) && (
                      <p className="text-xs text-muted-foreground/80">
                        {getRate('VES') > 0 && (
                          <span>{formatVES(convertCurrency(item.unitPrice, getRate('VES')))}</span>
                        )}
                        {getRate('VES') > 0 && getRate('COP') > 0 && <span> · </span>}
                        {getRate('COP') > 0 && (
                          <span>{formatCOP(convertCurrency(item.unitPrice, getRate('COP')))}</span>
                        )}
                        {item.isByWeight ? '/kg' : ' c/u'}
                      </p>
                    )}
                  </div>
                  {item.isCustom ? (
                    <span className="text-sm font-medium text-blue-500">
                      <PlusCircle className="h-4 w-4 inline mr-1" />
                      1
                    </span>
                  ) : item.isByWeight ? (
                    <span className="text-sm font-medium">{item.quantity.toFixed(3)} kg</span>
                  ) : (
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => updateQuantity(item.productId, -1)}
                      >
                        <Minus className="h-3 w-3" />
                      </Button>
                      <div className="flex flex-col items-center gap-1">
                        {editingQtyId === item.productId ? (
                          <Input
                            autoFocus
                            type="text"
                            inputMode="numeric"
                            value={editingQtyValue}
                            onChange={(e) =>
                              setEditingQtyValue(e.target.value.replace(/[^0-9]/g, ''))
                            }
                            onBlur={() => setQuantityExact(item.productId, editingQtyValue)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') setQuantityExact(item.productId, editingQtyValue)
                              if (e.key === 'Escape') {
                                setEditingQtyId(null)
                                setEditingQtyValue('')
                              }
                            }}
                            className="h-7 w-12 text-center px-1"
                          />
                        ) : (
                          <span className="w-12 text-center font-medium">{item.quantity}</span>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5"
                          onClick={() => {
                            setEditingQtyId(item.productId)
                            setEditingQtyValue(String(item.quantity))
                          }}
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>
                      </div>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => updateQuantity(item.productId, 1)}
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                    </div>
                  )}
                  <div className="w-28 text-right">
                    <p className="font-semibold">
                      {formatUSD(item.unitPrice * item.quantity)}
                    </p>
                    {(getRate('VES') > 0 || getRate('COP') > 0) && (
                      <p className="text-xs text-muted-foreground/80 leading-tight">
                        {getRate('VES') > 0 && (
                          <span className="block">
                            {formatVES(convertCurrency(item.unitPrice * item.quantity, getRate('VES')))}
                          </span>
                        )}
                        {getRate('COP') > 0 && (
                          <span className="block">
                            {formatCOP(convertCurrency(item.unitPrice * item.quantity, getRate('COP')))}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => (item.isByWeight || item.isCustom) ? setCart(prev => prev.filter((_, i) => i !== idx)) : removeFromCart(item.productId)}
                  >
                    <Trash2 className="h-3 w-3 text-red-500" />
                  </Button>
                </div>
                )
              )}
            </div>
          )}
        </div>

        {/* Totals */}
        <div className="border-t pt-4 mt-4 space-y-2">
          {totalDiscount > 0 && (
            <>
              <div className="flex justify-between text-sm text-muted-foreground">
                <span>Subtotal</span>
                <span>{formatUSD(subtotal)}</span>
              </div>
              {couponDiscount > 0 && (
                <div className="flex justify-between text-sm text-green-600">
                  <span>Descuento{selectedCoupon ? ` (${selectedCoupon.name})` : ''}</span>
                  <span>-{formatUSD(couponDiscount)}</span>
                </div>
              )}
              {levelDiscount > 0 && (
                <div className="flex justify-between text-sm text-green-600">
                  <span>Descuento por nivel</span>
                  <span>-{formatUSD(levelDiscount)}</span>
                </div>
              )}
            </>
          )}
          <div className="flex justify-between text-lg font-bold">
            <span>Total USD</span>
            <span>{formatUSD(total)}</span>
          </div>
          {getRate('VES') > 0 && (
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Total VES</span>
              <span>{formatVES(convertCurrency(total, getRate('VES')))}</span>
            </div>
          )}
          {getRate('COP') > 0 && (
            <div className="flex justify-between text-sm text-muted-foreground">
              <span>Total COP</span>
              <span>{formatCOP(convertCurrency(total, getRate('COP')))}</span>
            </div>
          )}
          {loyalty.enabled && selectedCustomerId && (salePreview.points > 0 || salePreview.tickets > 0) && (
            <div className="mt-2 flex items-center justify-center gap-3 rounded-md bg-muted/40 py-1.5 text-sm">
              <span className="inline-flex items-center gap-1 font-medium">
                <Star className="h-4 w-4 text-amber-500" />
                {salePreview.points} pts
              </span>
              {loyalty.raffle_enabled && salePreview.tickets > 0 && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Ticket className="h-4 w-4" />
                  {salePreview.tickets} {salePreview.tickets === 1 ? 'cupo' : 'cupos'}
                </span>
              )}
              <span className="text-xs text-muted-foreground">que ganará</span>
            </div>
          )}
          {loyalty.enabled && selectedCustomerId && (
            selectedCoupon ? (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-green-600/40 bg-green-600/10 p-2 text-sm">
                <span className="inline-flex items-center gap-1 font-medium text-green-700">
                  <Tag className="h-4 w-4" />
                  {selectedCoupon.name}
                </span>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setSelectedCoupon(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              (activeCoupons.length > 0 || affordableRewards.length > 0) && (
                <Button
                  variant="outline"
                  className="mt-3 w-full"
                  onClick={() => setCouponDialogOpen(true)}
                >
                  <Tag className="mr-2 h-4 w-4" />
                  Aplicar cupón de descuento
                </Button>
              )
            )
          )}
          {pendingCarts.length > 0 && (
            <Button
              variant="outline"
              className="w-full mt-3"
              onClick={() => setPendingCartsOpen(true)}
            >
              <Layers className="mr-2 h-4 w-4" />
              Carritos Pendientes
              <Badge variant="secondary" className="ml-auto">
                {pendingCarts.length}
              </Badge>
            </Button>
          )}
          <div className="flex gap-2 mt-3">
            <Button
              variant="outline"
              disabled={cart.length === 0}
              onClick={() => setPauseDialogOpen(true)}
            >
              <Pause className="mr-2 h-4 w-4" />
              Pausar
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={cart.length === 0}
              title={saleNote.trim() ? 'Editar nota de la venta' : 'Agregar nota a la venta'}
              onClick={() => setNoteDialogOpen(true)}
            >
              <StickyNote className={saleNote.trim() ? 'h-4 w-4 text-primary' : 'h-4 w-4'} />
            </Button>
            <Button
              className="flex-1"
              size="lg"
              disabled={cart.length === 0}
              onClick={() => setPaymentDialogOpen(true)}
            >
              <DollarSign className="mr-2 h-5 w-5" />
              Cobrar {formatUSD(total)}
            </Button>
          </div>
        </div>
      </div>

      {/* Mobile action bar - opens dedicated search/scan views (keeps the sale view clean) */}
      {mobile && (
        <div className="w-full shrink-0 flex flex-col gap-2 p-4 border-b order-first">
          <Button
            size="lg"
            className="h-12"
            onClick={() => {
              setSearchQuery('')
              setSearchResults([])
              setMobileScreen('search')
            }}
          >
            <Search className="mr-2 h-5 w-5" />
            Buscar producto
          </Button>
          <Button
            variant="outline"
            className="h-11"
            onClick={() => setNewProductDialogOpen(true)}
          >
            <Package className="mr-2 h-4 w-4" />
            Agregar producto
          </Button>
          {(showScannerBtn || showCustomBtn) && (
            <div className="flex gap-2">
              {showScannerBtn && (
                <Button variant="outline" className="flex-1 h-11" onClick={handleScanCamera}>
                  <Camera className="mr-2 h-4 w-4" />
                  Escanear
                </Button>
              )}
              {showCustomBtn && (
                <Button
                  variant="outline"
                  className="flex-1 h-11"
                  onClick={() => setCustomDialogOpen(true)}
                >
                  <PlusCircle className="mr-2 h-4 w-4" />
                  Personalizado
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Right panel - Barcode + Search (desktop) */}
      {!mobile && (
      <div className="w-full landscape:w-80 shrink-0 flex flex-col p-4 border-b landscape:border-b-0 order-first landscape:order-none">
        {/* Barcode input */}
        <Card className="mb-4">
          <CardHeader className="py-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <Barcode className="h-4 w-4" />
              Escaner de Codigo
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3">
            <Input
              ref={barcodeInputRef}
              onKeyDown={handleKeyDown}
              placeholder="Escanear codigo de barras..."
              autoFocus
              className="font-mono"
            />
          </CardContent>
        </Card>

        {/* Product search */}
        <div className="mb-4">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Buscar producto..."
              value={searchQuery}
              onChange={(e) => handleSearch(e.target.value)}
            />
          </div>
        </div>

        {/* Add product + custom income buttons */}
        <Button
          variant="outline"
          className="mb-2 w-full"
          onClick={() => setNewProductDialogOpen(true)}
        >
          <Package className="mr-2 h-4 w-4" />
          Agregar producto
        </Button>
        <Button
          variant="outline"
          className="mb-4 w-full"
          onClick={() => setCustomDialogOpen(true)}
        >
          <PlusCircle className="mr-2 h-4 w-4" />
          Ingreso Personalizado
        </Button>

        {/* Search results / product list */}
        <div className="overflow-auto space-y-1 max-h-56 landscape:max-h-none landscape:flex-1">
          {searchResults.map((p) => (
            <button
              key={p.id}
              className="w-full text-left p-2 rounded-md hover:bg-accent transition-colors flex items-center gap-2"
              onClick={() => {
                addToCart(p)
                setSearchQuery('')
                setSearchResults([])
                barcodeInputRef.current?.focus()
              }}
            >
              <ProductThumb
                productId={p.id}
                hasImage={!!p.has_image}
                name={p.name}
                className="shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{p.name}</p>
                <p className="text-xs text-muted-foreground">
                  Stock: {p.stock}
                  {p.barcode && ` | ${p.barcode}`}
                </p>
              </div>
              <Badge variant="secondary" className="ml-2 shrink-0">
                {formatUSD(p.price_usd)}{p.is_by_weight ? '/kg' : ''}
              </Badge>
            </button>
          ))}
          {searchQuery.length >= 2 && searchResults.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">
              No se encontraron productos
            </p>
          )}
        </div>
      </div>
      )}

      {/* Payment Dialog */}
      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirmar Pago</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="text-center space-y-1">
              <p className="text-3xl font-bold">{formatUSD(total)}</p>
              <p className="text-sm text-muted-foreground">
                {formatVES(convertCurrency(total, getRate('VES')))} |{' '}
                {formatCOP(convertCurrency(total, getRate('COP')))}
              </p>
            </div>
            <Separator />
            <div className="space-y-2">
              <p className="text-sm font-medium">Metodo de Pago</p>
              <div className="grid grid-cols-5 gap-2">
                {[
                  { value: 'cash', label: 'Efectivo', icon: DollarSign },
                  { value: 'card', label: 'Tarjeta', icon: CreditCard },
                  { value: 'transfer', label: 'Transfer', icon: ArrowRightLeft },
                  { value: 'credit', label: 'Credito', icon: UserCheck },
                  { value: 'mixed', label: 'Mixto', icon: Layers }
                ].map((method) => (
                  <Button
                    key={method.value}
                    variant={paymentMethod === method.value ? 'default' : 'outline'}
                    disabled={selectedIsCritical && method.value === 'credit'}
                    title={
                      selectedIsCritical && method.value === 'credit'
                        ? 'Cliente con deuda crítica: no puede comprar a crédito'
                        : undefined
                    }
                    onClick={() => {
                      setPaymentMethod(method.value)
                      setCashCurrency('USD')
                      if (method.value !== 'mixed') {
                        setMixedLines([])
                      }
                      if (method.value === 'card') {
                        setPaymentVes(String(convertCurrency(total, getRate('VES')).toFixed(2)))
                        setPaymentCop('')
                      } else if (method.value === 'transfer') {
                        setTransferCurrency('VES')
                        setPaymentVes(String(convertCurrency(total, getRate('VES')).toFixed(2)))
                        setPaymentCop('')
                      } else {
                        setPaymentVes('')
                        setPaymentCop('')
                      }
                    }}
                    className="flex flex-col h-auto py-3"
                  >
                    <method.icon className="h-5 w-5 mb-1" />
                    <span className="text-xs">{method.label}</span>
                  </Button>
                ))}
              </div>
              {selectedIsCritical && (
                <p className="flex items-center gap-1 pt-1 text-xs font-medium text-red-600">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Cliente con deuda crítica: el pago a crédito está deshabilitado.
                </p>
              )}
              {paymentMethod === 'cash' && (
                <div className="space-y-2 pt-2">
                  <label className="text-xs text-muted-foreground">Moneda del efectivo</label>
                  <div className="flex gap-2">
                    {(['USD', 'VES', 'COP'] as const).map((cur) => (
                      <Button
                        key={cur}
                        type="button"
                        variant={cashCurrency === cur ? 'default' : 'outline'}
                        size="sm"
                        className="flex-1"
                        onClick={() => setCashCurrency(cur)}
                      >
                        {cur === 'USD' ? 'Dolares' : cur === 'VES' ? 'Bolivares' : 'Pesos'}
                      </Button>
                    ))}
                  </div>
                  {cashCurrency === 'VES' && (
                    <p className="text-xs text-muted-foreground">
                      Equivalente: {formatVES(convertCurrency(total, getRate('VES')))}
                    </p>
                  )}
                  {cashCurrency === 'COP' && (
                    <p className="text-xs text-muted-foreground">
                      Equivalente: {formatCOP(convertCurrency(total, getRate('COP')))}
                    </p>
                  )}
                </div>
              )}
              {paymentMethod === 'card' && (
                <div className="space-y-2 pt-2">
                  <div className="space-y-1">
                    <label className="text-xs text-muted-foreground">Monto en Bs</label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={paymentVes}
                      onChange={(e) => setPaymentVes(e.target.value)}
                    />
                  </div>
                </div>
              )}
              {paymentMethod === 'transfer' && (
                <div className="space-y-2 pt-2">
                  <label className="text-xs text-muted-foreground">Moneda de la transferencia</label>
                  <div className="flex gap-2">
                    {(['VES', 'COP'] as const).map((cur) => (
                      <Button
                        key={cur}
                        type="button"
                        variant={transferCurrency === cur ? 'default' : 'outline'}
                        size="sm"
                        className="flex-1 gap-2"
                        onClick={() => {
                          setTransferCurrency(cur)
                          if (cur === 'VES') {
                            setPaymentVes(String(convertCurrency(total, getRate('VES')).toFixed(2)))
                            setPaymentCop('')
                          } else {
                            setPaymentCop(String(convertCurrency(total, getRate('COP')).toFixed(0)))
                            setPaymentVes('')
                          }
                        }}
                      >
                        {transferCurrency === cur && <Check className="h-4 w-4" />}
                        {cur === 'VES' ? 'Bolivares' : 'Pesos'}
                      </Button>
                    ))}
                  </div>
                  {transferCurrency === 'VES' && (
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">Monto en Bs</label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={paymentVes}
                        onChange={(e) => setPaymentVes(e.target.value)}
                      />
                    </div>
                  )}
                  {transferCurrency === 'COP' && (
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">Monto en Pesos (COP)</label>
                      <Input
                        type="number"
                        step="1"
                        min="0"
                        placeholder="0"
                        value={paymentCop}
                        onChange={(e) => setPaymentCop(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}
              {paymentMethod === 'mixed' && (
                <div className="space-y-3 pt-2">
                  <p className="text-xs text-muted-foreground">
                    Distribuya el total entre los metodos de pago. Puede agregar varias tarjetas y
                    elegir la moneda de cada linea; el recuadro muestra cuanto falta en esa moneda.
                  </p>
                  <div className="space-y-2">
                    {mixedLines.map((line) => {
                      // Cuánto falta, en la moneda de esta línea (placeholder vivo).
                      const remNative = mixFromUsd(Math.max(0, mixRemainingUsd), line.currency)
                      const placeholder =
                        line.currency === 'COP' ? String(Math.round(remNative)) : remNative.toFixed(2)
                      return (
                        <div key={line.id} className="flex items-center gap-2">
                          <select
                            value={line.method}
                            onChange={(e) => updateMixLine(line.id, { method: e.target.value as MixMethod })}
                            className="h-9 rounded-md border bg-background px-2 text-sm"
                          >
                            {MIX_METHOD_OPTS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <select
                            value={line.currency}
                            disabled={line.method === 'credit'}
                            onChange={(e) => updateMixLine(line.id, { currency: e.target.value as MixCurrency })}
                            className="h-9 rounded-md border bg-background px-2 text-sm disabled:opacity-50"
                            title={line.method === 'credit' ? 'El crédito siempre es en USD' : 'Moneda'}
                          >
                            <option value="USD">{MIX_CURRENCY_LABEL.USD}</option>
                            <option value="VES">{MIX_CURRENCY_LABEL.VES}</option>
                            <option value="COP">{MIX_CURRENCY_LABEL.COP}</option>
                          </select>
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder={placeholder}
                            value={line.amount}
                            onChange={(e) => updateMixLine(line.id, { amount: e.target.value })}
                            className="flex-1"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 shrink-0"
                            onClick={() => removeMixLine(line.id)}
                            disabled={mixedLines.length <= 1}
                            title="Quitar linea"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                  <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => addMixLine()}>
                    <Plus className="mr-2 h-4 w-4" /> Agregar linea
                  </Button>
                  <div className="flex justify-between text-sm font-medium">
                    <span>Asignado: {formatUSD(mixAssignedUsd)}</span>
                    <span className={Math.abs(mixRemainingUsd) < 0.01 ? 'text-green-500' : 'text-red-500'}>
                      {Math.abs(mixRemainingUsd) < 0.01 ? 'Completo' : `Faltan: ${formatUSD(mixRemainingUsd)}`}
                    </span>
                  </div>
                </div>
              )}
            </div>
            <div className="text-sm space-y-1">
              <p>
                <span className="text-muted-foreground">Items:</span> {cart.length}
              </p>
              <p>
                <span className="text-muted-foreground">Unidades:</span>{' '}
                {cart.reduce((s, i) => s + i.quantity, 0)}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaymentDialogOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleConfirmPayment} size="lg">
              Confirmar Venta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Coupon selection dialog */}
      <Dialog open={couponDialogOpen} onOpenChange={setCouponDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cupón de descuento</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Solo se puede aplicar 1 cupón por venta. Cada cupón es de un solo uso.
          </p>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto">
            {activeCoupons.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">Cupones del cliente</p>
                {activeCoupons.map((c) => (
                  <div key={c.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                    <span className="flex-1">
                      <span className="font-medium">{c.name}</span>
                      <span className="block text-xs text-green-600">
                        -{formatUSD(discountOf(c.kind, c.value, subtotal))}
                      </span>
                    </span>
                    <Button size="sm" onClick={() => applyExistingCoupon(c)}>
                      Aplicar
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {affordableRewards.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">Canjear con puntos</p>
                {affordableRewards.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                    <span className="flex-1">
                      <span className="font-medium">{r.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.cost_points} pts · -{formatUSD(discountOf(r.kind, r.value, subtotal))}
                      </span>
                    </span>
                    <Button size="sm" variant="outline" onClick={() => redeemAndApply(r)}>
                      Canjear y aplicar
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {activeCoupons.length === 0 && affordableRewards.length === 0 && (
              <p className="py-6 text-center text-muted-foreground">
                El cliente no tiene cupones ni puntos suficientes.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCouponDialogOpen(false)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Success Dialog - Print or Continue */}
      <Dialog open={successDialogOpen} onOpenChange={(open) => { if (!open) handleCloseSuccess() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-green-600" />
              Venta Registrada
            </DialogTitle>
          </DialogHeader>
          {completedInvoice && (() => {
            const summary = getPaymentSummary(completedInvoice)
            return (
              <div className="space-y-4">
                <div className="text-center space-y-1">
                  <p className="text-sm text-muted-foreground">
                    {completedInvoice.invoice_number}
                  </p>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Total
                  </p>
                  <p className="text-4xl font-bold text-green-600">
                    {formatUSD(completedInvoice.total_usd)}
                  </p>
                </div>

                <div className="rounded-lg border bg-muted/40 p-3 text-center space-y-1">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Compra realizada en {summary.title}
                  </p>
                  {summary.lines.map((line, idx) => (
                    <p key={idx} className="text-lg font-semibold">
                      {line.amount}
                      {summary.lines.length > 1 && (
                        <span className="text-xs text-muted-foreground font-normal ml-2">
                          ({line.label})
                        </span>
                      )}
                    </p>
                  ))}
                  {(completedInvoice.total_ves || completedInvoice.total_cop) && (
                    <p className="text-xs text-muted-foreground pt-1">
                      Equivalencias:{' '}
                      {completedInvoice.total_ves
                        ? formatVES(completedInvoice.total_ves)
                        : ''}
                      {completedInvoice.total_ves && completedInvoice.total_cop ? ' · ' : ''}
                      {completedInvoice.total_cop
                        ? formatCOP(completedInvoice.total_cop)
                        : ''}
                    </p>
                  )}
                </div>

                <Separator />
                <div className="text-sm space-y-1">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cliente</span>
                    <span>{completedInvoice.customer_name || 'Consumidor Final'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Items</span>
                    <span>{completedInvoice.items.length} productos</span>
                  </div>
                </div>
              </div>
            )
          })()}
          {loyalty.enabled && pendingTickets.points > 0 && (
            <div className="flex items-center justify-center gap-3 rounded-lg bg-muted/40 p-2 text-sm">
              <span className="inline-flex items-center gap-1 font-medium">
                <Star className="h-4 w-4 text-amber-500" />
                Ganó {pendingTickets.points} puntos
              </span>
              {loyalty.raffle_enabled && pendingTickets.count > 0 && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Ticket className="h-4 w-4" />
                  {pendingTickets.count} cupo(s)
                </span>
              )}
            </div>
          )}
          {pendingTickets.count > 0 && (
            <div className="rounded-lg border border-dashed p-3">
              {pendingTickets.printed ? (
                <p className="flex items-center justify-center gap-2 text-sm text-green-600">
                  <CheckCircle2 className="h-4 w-4" />
                  {pendingTickets.count} ticket(s) de rifa impresos
                </p>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">
                    Esta venta genera {pendingTickets.count} ticket(s) de rifa.
                  </span>
                  <Button size="sm" variant="secondary" onClick={handlePrintTickets}>
                    <Ticket className="mr-2 h-4 w-4" />
                    Imprimir tickets
                  </Button>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="flex gap-2 sm:gap-2">
            {mobile ? (
              <div className="flex w-full flex-col gap-2">
                <Button
                  onClick={handleShareWhatsApp}
                  className="w-full bg-green-600 text-white hover:bg-green-700"
                >
                  <MessageCircle className="mr-2 h-4 w-4" />
                  Compartir por WhatsApp
                </Button>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    disabled={isPrinting}
                    onClick={() => handlePrintInvoice()}
                  >
                    <Printer className="mr-2 h-4 w-4" />
                    {isPrinting ? 'Imprimiendo...' : 'Imprimir'}
                  </Button>
                  <Button variant="outline" className="flex-1" onClick={handleCloseSuccess}>
                    Continuar
                  </Button>
                </div>
              </div>
            ) : printBehavior === 'ask' ? (
              <>
                <Button variant="outline" onClick={handleCloseSuccess} className="flex-1">
                  Continuar sin imprimir
                </Button>
                <Button
                  onClick={() => {
                    handlePrintInvoice()
                    handleCloseSuccess()
                  }}
                  className="flex-1"
                >
                  <Printer className="mr-2 h-4 w-4" />
                  Imprimir Factura
                </Button>
              </>
            ) : (
              <Button onClick={handleCloseSuccess} className="flex-1">
                {printBehavior === 'always' ? (
                  <><Printer className="mr-2 h-4 w-4" />Imprimiendo... Continuar</>
                ) : (
                  'Continuar'
                )}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Print Resolve Dialog: shown when a print job fails so the cashier can
          fix the issue and retry a single fresh job (no queue, no auto-retry). */}
      <Dialog open={printErrorOpen} onOpenChange={(open) => { if (!open) setPrintErrorOpen(false) }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              No se imprimió la factura
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p className="text-muted-foreground">{printErrorMsg}</p>
            <p className="text-muted-foreground">
              El trabajo se canceló (no quedó en cola). Revisa la impresora (papel,
              encendido, conexión) y vuelve a intentar.
            </p>
          </div>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setPrintErrorOpen(false)}>
              Cancelar
            </Button>
            <Button className="flex-1" disabled={isPrinting} onClick={retryPrint}>
              <Printer className="mr-2 h-4 w-4" />
              {isPrinting ? 'Imprimiendo...' : 'Reintentar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Weight Dialog */}
      <Dialog open={weightDialogOpen} onOpenChange={setWeightDialogOpen}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Peso del Producto</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {pendingWeightProduct?.name} - {pendingWeightProduct ? formatUSD(pendingWeightProduct.price_usd) : ''}/kg
            </p>
            <div className="space-y-2">
              <Input
                type="number"
                step="0.001"
                min="0.001"
                placeholder="Peso en kg (ej: 0.500)"
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmWeight() }}
                autoFocus
              />
              {weightInput && !isNaN(parseFloat(weightInput)) && parseFloat(weightInput) > 0 && (
                <p className="text-sm text-right font-medium">
                  Total: {formatUSD(parseFloat(weightInput) * (pendingWeightProduct?.price_usd ?? 0))}
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWeightDialogOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleConfirmWeight} disabled={!weightInput || isNaN(parseFloat(weightInput)) || parseFloat(weightInput) <= 0}>
              Agregar al Carrito
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Custom Income Dialog */}
      <Dialog open={customDialogOpen} onOpenChange={setCustomDialogOpen}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Ingreso Personalizado</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Descripcion</label>
              <Input
                placeholder="Ej: Servicio de reparacion"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Monto (USD)</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleAddCustom() }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomDialogOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleAddCustom}
              disabled={!customNote.trim() || !customAmount || isNaN(parseFloat(customAmount)) || parseFloat(customAmount) <= 0}
            >
              Agregar al Carrito
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New Customer Dialog (crear cliente desde el punto de venta) */}
      <Dialog open={newCustomerDialogOpen} onOpenChange={setNewCustomerDialogOpen}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Nuevo cliente</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleCreateCustomer()
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <label className="text-sm font-medium">Nombre</label>
              <Input
                placeholder="Nombre del cliente"
                value={ncName}
                onChange={(e) => setNcName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Cédula / RIF</label>
              <Input
                placeholder="Ej: V-12345678"
                value={ncCedula}
                onChange={(e) => setNcCedula(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Teléfono</label>
              <Input
                placeholder="Ej: 0412-1234567"
                value={ncPhone}
                onChange={(e) => setNcPhone(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Sector / zona</label>
              <Input
                list="pos-customer-sectors"
                placeholder="Elige uno existente o escribe uno nuevo"
                value={ncSector}
                onChange={(e) => setNcSector(e.target.value)}
              />
              <datalist id="pos-customer-sectors">
                {sectors.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewCustomerDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!ncName.trim()}>
                Crear
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New Product Dialog (crear producto y agregarlo al carrito) */}
      <Dialog open={newProductDialogOpen} onOpenChange={setNewProductDialogOpen}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Agregar producto</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleCreateProduct()
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              <label className="text-sm font-medium">Nombre</label>
              <Input
                placeholder="Nombre del producto"
                value={npName}
                onChange={(e) => setNpName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Precio (USD)</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="0.00"
                value={npPrice}
                onChange={(e) => setNpPrice(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Stock inicial</label>
              <Input
                type="number"
                step="1"
                min="0"
                placeholder="0"
                value={npStock}
                onChange={(e) => setNpStock(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Código de barras (opcional)</label>
              <Input
                placeholder="Opcional"
                value={npBarcode}
                onChange={(e) => setNpBarcode(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewProductDialogOpen(false)}>
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={!npName.trim() || !npPrice || isNaN(parseFloat(npPrice)) || parseFloat(npPrice) <= 0}
              >
                Crear y agregar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Nota de la venta (solo visible luego en la lista de facturas) */}
      <Dialog open={noteDialogOpen} onOpenChange={setNoteDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <StickyNote className="h-5 w-5" />
              Nota de la venta
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              setNoteDialogOpen(false)
            }}
            className="space-y-4"
          >
            <p className="text-sm text-muted-foreground">
              Se guarda con la factura y solo se ve en la lista de facturas. No se imprime.
            </p>
            <textarea
              className="flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Escribe una nota para esta venta..."
              value={saleNote}
              onChange={(e) => setSaleNote(e.target.value)}
              autoFocus
            />
            <DialogFooter className="gap-2">
              {saleNote.trim() && (
                <Button type="button" variant="ghost" onClick={() => setSaleNote('')}>
                  Borrar nota
                </Button>
              )}
              <Button type="submit">Guardar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Pause Cart Dialog */}
      <Dialog open={pauseDialogOpen} onOpenChange={setPauseDialogOpen}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle>Pausar Carrito</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleConfirmPause() }} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Guarda este carrito para continuarlo mas tarde
            </p>
            <div className="space-y-2">
              <Label>Etiqueta (opcional)</Label>
              <Input
                placeholder="Ej: Cliente Juan, Mesa 5..."
                value={pauseLabel}
                onChange={(e) => setPauseLabel(e.target.value)}
                autoFocus
              />
            </div>
            <div className="text-xs text-muted-foreground">
              Items en carrito: {cart.length} | Total: {formatUSD(total)}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPauseDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit">
                Pausar Carrito
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Pending Carts List Dialog */}
      <Dialog open={pendingCartsOpen} onOpenChange={setPendingCartsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5" />
              Carritos Pendientes ({pendingCarts.length})
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {pendingCarts.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                No hay carritos pendientes
              </p>
            ) : (
              pendingCarts.map((pc) => {
                const items = JSON.parse(pc.cart_data) as CartItem[]
                const pcTotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0)
                return (
                  <div
                    key={pc.id}
                    className="flex items-center gap-3 p-3 border rounded-lg hover:bg-accent transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-medium">
                        {pc.label || 'Sin etiqueta'}
                      </p>
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {format(new Date(pc.created_at), 'dd/MM/yyyy HH:mm')}
                      </p>
                      <p className="text-sm mt-1">
                        {items.length} items · {formatUSD(pcTotal)}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        onClick={() => handleRestoreCart(pc)}
                      >
                        Restaurar
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleDeletePendingCart(pc.id)}
                      >
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingCartsOpen(false)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mobile: dedicated product search view (searches by name AND barcode) */}
      {mobile && mobileScreen === 'search' && (
        <div className="fixed inset-0 z-50 bg-background flex flex-col">
          <div className="flex items-center gap-2 p-3 border-b">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              onClick={() => setMobileScreen(null)}
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="relative flex-1">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                autoFocus
                className="pl-9 h-11"
                placeholder="Buscar por nombre o codigo..."
                value={searchQuery}
                onChange={(e) => handleSearch(e.target.value)}
              />
            </div>
          </div>
          <div className="flex-1 overflow-auto p-3 space-y-1">
            {searchQuery.length < 2 && (
              <p className="text-sm text-muted-foreground text-center py-8">
                Escribe el nombre o el codigo del producto
              </p>
            )}
            {searchResults.map((p) => (
              <button
                key={p.id}
                className="w-full text-left p-3 rounded-md border hover:bg-accent transition-colors flex items-center gap-3"
                onClick={() => {
                  addToCart(p)
                  setMobileScreen(null)
                  setSearchQuery('')
                  setSearchResults([])
                }}
              >
                <ProductThumb
                  productId={p.id}
                  hasImage={!!p.has_image}
                  name={p.name}
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Stock: {p.stock}
                    {p.barcode && ` | ${p.barcode}`}
                  </p>
                </div>
                <Badge variant="secondary" className="ml-2 shrink-0">
                  {formatUSD(p.price_usd)}
                  {p.is_by_weight ? '/kg' : ''}
                </Badge>
              </button>
            ))}
            {searchQuery.length >= 2 && searchResults.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-8">
                No se encontraron productos
              </p>
            )}
          </div>
        </div>
      )}

      {/* Mobile: in-app numeric keypad for quantities and weights */}
      <NumericKeypad
        open={mobile && !!keypadTarget}
        title={keypadTarget?.type === 'weight' ? 'Peso (kg)' : 'Cantidad'}
        subtitle={keypadTarget?.type === 'weight' ? keypadTarget.product.name : undefined}
        initialValue={keypadTarget?.type === 'qty' ? String(keypadTarget.current) : ''}
        allowDecimal={keypadTarget?.type === 'weight'}
        onConfirm={handleKeypadConfirm}
        onCancel={() => setKeypadTarget(null)}
      />

      {/* Notification */}
      {notification && (
        <div
          className={`fixed bottom-4 right-4 px-4 py-2 rounded-md shadow-lg text-white ${
            notification.includes('Error') || notification.includes('insuficiente') || notification.includes('Sin stock')
              ? 'bg-red-600'
              : 'bg-green-600'
          }`}
        >
          {notification}
        </div>
      )}
    </div>
  )
}
