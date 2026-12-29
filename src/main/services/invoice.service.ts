import type Database from 'better-sqlite3'
import { SettingsService } from './settings.service'
import { LoyaltyService } from './loyalty.service'

export interface InvoiceItem {
  productId?: number
  productName: string
  quantity: number
  unitPrice: number
  isCustom?: boolean
}

export interface PaymentSplit {
  method: string
  /** USD-equivalent of this line — the authoritative figure for totals. */
  amount: number
  /** Currency the money was actually received in ('USD' | 'VES' | 'COP'). */
  currency?: string
  /** Amount in `currency` (what the customer handed over in that money). */
  amount_native?: number
}

export interface CreateInvoiceDTO {
  customerId?: number
  items: InvoiceItem[]
  paymentMethod: string
  payments?: PaymentSplit[]
  cashCurrency?: string
  paymentAmountVes?: number
  paymentAmountCop?: number
  notes?: string
  /** Single-use loyalty discount coupon to apply to this sale. */
  couponId?: number
}

export interface Invoice {
  id: number
  invoice_number: string
  customer_id: number | null
  customer_name?: string
  subtotal_usd: number
  tax_percent: number
  tax_amount_usd: number
  total_usd: number
  discount_usd?: number
  coupon_id?: number | null
  rate_ves: number | null
  rate_cop: number | null
  total_ves: number | null
  total_cop: number | null
  payment_method: string
  cash_currency: string | null
  payment_amount_ves: number | null
  payment_amount_cop: number | null
  notes: string | null
  status: string
  created_at: string
  items?: InvoiceItemRow[]
  payments?: PaymentSplit[]
}

export interface InvoiceItemRow {
  id: number
  invoice_id: number
  product_id: number
  product_name: string
  quantity: number
  unit_price: number
  subtotal: number
}

export interface InvoiceFilters {
  from?: string
  to?: string
  status?: string
  customer_id?: number
  page?: number
  limit?: number
}

export class InvoiceService {
  private settingsService: SettingsService
  private loyaltyService: LoyaltyService

  constructor(private db: Database.Database) {
    this.settingsService = new SettingsService(db)
    this.loyaltyService = new LoyaltyService(db)
  }

  create(data: CreateInvoiceDTO): Invoice {
    const createTransaction = this.db.transaction(() => {
      // Get exchange rates
      const rates = this.settingsService.getExchangeRates()
      const rateVes = rates.find((r) => r.currency === 'VES')?.rate ?? 0
      const rateCop = rates.find((r) => r.currency === 'COP')?.rate ?? 0

      // Get and increment invoice number
      const nextNum = parseInt(this.settingsService.get('next_invoice_number') ?? '1')
      const invoiceNumber = `FAC-${String(nextNum).padStart(6, '0')}`
      this.settingsService.set('next_invoice_number', String(nextNum + 1))

      // Calculate totals
      const subtotal = data.items.reduce(
        (sum, item) => sum + item.quantity * item.unitPrice,
        0
      )
      // Apply a single-use discount coupon if one was selected plus any automatic
      // discount the customer's loyalty level grants. Both are recomputed here
      // (authoritative) rather than trusted from the UI.
      const couponDiscount = data.couponId
        ? this.loyaltyService.validateCouponDiscount(data.couponId, data.customerId || null, subtotal)
        : 0
      const levelDiscount = this.loyaltyService.levelDiscountFor(data.customerId || null, subtotal)
      const discount = Math.min(subtotal, couponDiscount + levelDiscount)
      const total = Math.max(0, subtotal - discount)

      // Insert invoice
      const result = this.db
        .prepare(
          `INSERT INTO invoices (invoice_number, customer_id, subtotal_usd, tax_percent,
            tax_amount_usd, total_usd, discount_usd, coupon_id, rate_ves, rate_cop, total_ves, total_cop,
            payment_method, cash_currency, payment_amount_ves, payment_amount_cop, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))`
        )
        .run(
          invoiceNumber,
          data.customerId || null,
          subtotal,
          0,
          0,
          total,
          discount,
          data.couponId || null,
          rateVes,
          rateCop,
          total * rateVes,
          total * rateCop,
          data.paymentMethod,
          data.cashCurrency || null,
          data.paymentAmountVes ?? null,
          data.paymentAmountCop ?? null,
          data.notes || null
        )
      const invoiceId = result.lastInsertRowid

      // Burn the coupon now that it's attached to a real invoice.
      if (data.couponId) this.loyaltyService.markCouponUsed(data.couponId, Number(invoiceId))

      // Insert line items and decrement stock
      const insertItem = this.db.prepare(
        `INSERT INTO invoice_items (invoice_id, product_id, product_name, quantity, unit_price, subtotal)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      // Si el producto se vendió sin stock suficiente, primero se "repone" la
      // cantidad vendida (sube el stock a lo vendido) y luego se descuenta esa
      // misma cantidad. Así la venta nunca falla y el stock nunca queda negativo.
      const topUpStock = this.db.prepare(
        `UPDATE products SET stock = ? WHERE id = ? AND stock < ?`
      )
      const decrementStock = this.db.prepare(
        `UPDATE products SET stock = stock - ?, updated_at = datetime('now')
         WHERE id = ?`
      )

      for (const item of data.items) {
        insertItem.run(
          invoiceId,
          item.isCustom ? null : item.productId,
          item.productName,
          item.quantity,
          item.unitPrice,
          item.quantity * item.unitPrice
        )
        if (!item.isCustom && item.productId) {
          topUpStock.run(item.quantity, item.productId, item.quantity)
          decrementStock.run(item.quantity, item.productId)
        }
      }

      // Insert payment splits for mixed payments. The renderer sends each line's
      // amount in its own currency (`amount` + `currency`); here we also store the
      // USD-equivalent so totals stay consistent with the rest of the app.
      if (data.paymentMethod === 'mixed' && data.payments) {
        const insertPayment = this.db.prepare(
          'INSERT INTO invoice_payments (invoice_id, method, amount, currency, amount_native) VALUES (?, ?, ?, ?, ?)'
        )
        for (const payment of data.payments) {
          const currency = payment.currency || 'USD'
          const native = payment.amount
          if (!(native > 0)) continue
          const usd =
            currency === 'VES'
              ? rateVes
                ? native / rateVes
                : 0
              : currency === 'COP'
                ? rateCop
                  ? native / rateCop
                  : 0
                : native
          insertPayment.run(invoiceId, payment.method, usd, currency, native)
        }
      }

      // Accrue loyalty points for the sale (no-op unless the add-on is active).
      // Resolve the sale currency so the "solo en una divisa" rule can filter.
      const currency =
        data.paymentMethod === 'cash'
          ? data.cashCurrency || 'USD'
          : data.paymentAmountCop
            ? 'COP'
            : data.paymentAmountVes
              ? 'VES'
              : 'USD'
      const earnCtx = {
        customerId: data.customerId || null,
        invoiceId: Number(invoiceId),
        totalUsd: total,
        paymentMethod: data.paymentMethod,
        currency,
        items: data.items.map((i) => ({ productId: i.isCustom ? null : i.productId, quantity: i.quantity }))
      }
      // Points and tickets accrue atomically with the sale (same transaction).
      this.loyaltyService.earnForInvoice(earnCtx)
      this.loyaltyService.earnTicketsForInvoice(earnCtx)

      return this.getById(Number(invoiceId))!
    })

    return createTransaction()
  }

  getAll(filters?: InvoiceFilters): Invoice[] {
    let query = `
      SELECT i.*, c.name as customer_name
      FROM invoices i
      LEFT JOIN customers c ON i.customer_id = c.id
      WHERE 1=1
    `
    const params: unknown[] = []

    if (filters?.from) {
      query += ' AND i.created_at >= ?'
      params.push(filters.from)
    }
    if (filters?.to) {
      query += ' AND i.created_at <= ?'
      params.push(filters.to + ' 23:59:59')
    }
    if (filters?.status) {
      query += ' AND i.status = ?'
      params.push(filters.status)
    }
    if (filters?.customer_id) {
      query += ' AND i.customer_id = ?'
      params.push(filters.customer_id)
    }

    query += ' ORDER BY i.created_at DESC'
    const limit = filters?.limit ?? 20
    const page = filters?.page ?? 1
    query += ' LIMIT ? OFFSET ?'
    params.push(limit, (page - 1) * limit)
    return this.db.prepare(query).all(...params) as Invoice[]
  }

  count(filters?: InvoiceFilters): number {
    let query = 'SELECT COUNT(*) as n FROM invoices i WHERE 1=1'
    const params: unknown[] = []
    if (filters?.from) { query += ' AND i.created_at >= ?'; params.push(filters.from) }
    if (filters?.to) { query += ' AND i.created_at <= ?'; params.push(filters.to + ' 23:59:59') }
    if (filters?.status) { query += ' AND i.status = ?'; params.push(filters.status) }
    if (filters?.customer_id) { query += ' AND i.customer_id = ?'; params.push(filters.customer_id) }
    return (this.db.prepare(query).get(...params) as { n: number }).n
  }

  getById(id: number): Invoice | undefined {
    const invoice = this.db
      .prepare(
        `SELECT i.*, c.name as customer_name
         FROM invoices i LEFT JOIN customers c ON i.customer_id = c.id
         WHERE i.id = ?`
      )
      .get(id) as Invoice | undefined

    if (invoice) {
      invoice.items = this.db
        .prepare('SELECT * FROM invoice_items WHERE invoice_id = ?')
        .all(id) as InvoiceItemRow[]
      if (invoice.payment_method === 'mixed') {
        invoice.payments = this.db
          .prepare('SELECT method, amount, currency, amount_native FROM invoice_payments WHERE invoice_id = ?')
          .all(id) as PaymentSplit[]
      }
    }

    return invoice
  }

  void(id: number): void {
    const voidTransaction = this.db.transaction(() => {
      // Restore stock
      const items = this.db
        .prepare('SELECT product_id, quantity FROM invoice_items WHERE invoice_id = ?')
        .all(id) as { product_id: number; quantity: number }[]

      const restoreStock = this.db.prepare(
        "UPDATE products SET stock = stock + ?, updated_at = datetime('now') WHERE id = ?"
      )

      for (const item of items) {
        if (item.product_id) {
          restoreStock.run(item.quantity, item.product_id)
        }
      }

      // Mark as voided
      this.db.prepare("UPDATE invoices SET status = 'voided' WHERE id = ?").run(id)
    })

    voidTransaction()
  }
}
