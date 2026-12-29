import type Database from 'better-sqlite3'

export interface CashRegister {
  id: number
  opening_amount: number
  opening_amount_ves: number
  opening_amount_cop: number
  opening_notes: string | null
  closing_amount: number | null
  closing_amount_ves: number | null
  closing_amount_cop: number | null
  closing_notes: string | null
  sales_cash: number
  sales_cash_ves: number
  sales_cash_cop: number
  sales_card: number
  sales_card_ves: number
  sales_transfer: number
  sales_transfer_ves: number
  sales_transfer_cop: number
  sales_credit: number
  total_invoices: number
  expected_cash: number | null
  difference: number | null
  status: string
  opened_at: string
  closed_at: string | null
}

export interface OpenAmounts {
  usd: number
  ves: number
  cop: number
}

export interface CloseAmounts {
  usd: number
  ves: number
  cop: number
}

export interface CashRegisterWithdrawal {
  id: number
  cash_register_id: number
  amount: number
  currency: string
  reason: string
  created_at: string
}

export interface CreditSaleRow {
  customer_id: number | null
  customer_name: string
  total_usd: number
  count: number
}

interface SalesByMethod {
  cash: number
  cash_ves: number
  cash_cop: number
  card: number
  card_ves: number
  transfer: number
  transfer_ves: number
  transfer_cop: number
  credit: number
  count: number
  // Portion of the figures above that came from debt (credit) payments received
  // during this session, so the register can show where that money came from.
  debt_cash: number
  debt_cash_ves: number
  debt_cash_cop: number
  debt_card_ves: number
  debt_transfer_ves: number
  debt_transfer_cop: number
  debt_total_usd: number
  debt_count: number
}

export class CashRegisterService {
  constructor(private db: Database.Database) {}

  getCurrent(): CashRegister | null {
    return (
      (this.db
        .prepare("SELECT * FROM cash_register WHERE status = 'open' ORDER BY id DESC LIMIT 1")
        .get() as CashRegister | undefined) ?? null
    )
  }

  open(amounts: OpenAmounts, notes?: string): CashRegister {
    const current = this.getCurrent()
    if (current) {
      throw new Error('Ya hay una caja abierta. Cierra la caja actual antes de abrir una nueva.')
    }

    const result = this.db
      .prepare(
        "INSERT INTO cash_register (opening_amount, opening_amount_ves, opening_amount_cop, opening_notes, opened_at) VALUES (?, ?, ?, ?, datetime('now', 'localtime'))"
      )
      .run(amounts.usd, amounts.ves, amounts.cop, notes || null)

    return this.db
      .prepare('SELECT * FROM cash_register WHERE id = ?')
      .get(result.lastInsertRowid) as CashRegister
  }

  close(countedAmounts: CloseAmounts, notes?: string): CashRegister {
    const current = this.getCurrent()
    if (!current) {
      throw new Error('No hay caja abierta.')
    }

    const sales = this.getSalesForSession(current.opened_at)
    const totalWithdrawals = this.getTotalWithdrawals(current.id)
    const expectedCash = current.opening_amount + sales.cash - totalWithdrawals
    const difference = countedAmounts.usd - expectedCash

    this.db
      .prepare(
        `UPDATE cash_register SET
          closing_amount = ?, closing_amount_ves = ?, closing_amount_cop = ?,
          closing_notes = ?,
          sales_cash = ?, sales_cash_ves = ?, sales_cash_cop = ?, sales_card = ?, sales_card_ves = ?, sales_transfer = ?, sales_transfer_ves = ?, sales_transfer_cop = ?, sales_credit = ?,
          total_invoices = ?, expected_cash = ?, difference = ?,
          status = 'closed', closed_at = datetime('now', 'localtime')
        WHERE id = ?`
      )
      .run(
        countedAmounts.usd,
        countedAmounts.ves,
        countedAmounts.cop,
        notes || null,
        sales.cash,
        sales.cash_ves,
        sales.cash_cop,
        sales.card,
        sales.card_ves,
        sales.transfer,
        sales.transfer_ves,
        sales.transfer_cop,
        sales.credit,
        sales.count,
        expectedCash,
        difference,
        current.id
      )

    return this.db
      .prepare('SELECT * FROM cash_register WHERE id = ?')
      .get(current.id) as CashRegister
  }

  getHistory(): CashRegister[] {
    return this.db
      .prepare("SELECT * FROM cash_register WHERE status = 'closed' ORDER BY closed_at DESC LIMIT 20")
      .all() as CashRegister[]
  }

  update(id: number, amounts: CloseAmounts, notes?: string): CashRegister {
    const register = this.db
      .prepare('SELECT * FROM cash_register WHERE id = ?')
      .get(id) as CashRegister | undefined

    if (!register) {
      throw new Error('Registro de caja no encontrado')
    }
    if (register.status !== 'closed') {
      throw new Error('Solo se pueden editar cajas cerradas')
    }

    const totalWithdrawals = this.getTotalWithdrawals(register.id)
    const expectedCash = register.opening_amount + register.sales_cash - totalWithdrawals
    const newDifference = amounts.usd - expectedCash

    this.db
      .prepare(
        `UPDATE cash_register SET
          closing_amount = ?, closing_amount_ves = ?, closing_amount_cop = ?,
          closing_notes = ?, difference = ?
        WHERE id = ?`
      )
      .run(amounts.usd, amounts.ves, amounts.cop, notes || null, newDifference, id)

    return this.db
      .prepare('SELECT * FROM cash_register WHERE id = ?')
      .get(id) as CashRegister
  }

  getSalesForSession(openedAt: string): SalesByMethod {
    // Regular (non-mixed) invoices — for cash, only count USD cash in total_usd (VES/COP cash handled separately)
    const rows = this.db
      .prepare(
        "SELECT payment_method, COALESCE(SUM(CASE WHEN payment_method != 'cash' OR COALESCE(cash_currency, 'USD') = 'USD' THEN total_usd ELSE 0 END), 0) as total, COALESCE(SUM(COALESCE(payment_amount_ves, total_ves, 0)), 0) as ves, COALESCE(SUM(COALESCE(payment_amount_cop, total_cop, 0)), 0) as cop, COUNT(*) as count FROM invoices WHERE created_at >= ? AND status = 'completed' AND payment_method != 'mixed' GROUP BY payment_method"
      )
      .all(openedAt) as { payment_method: string; total: number; ves: number; cop: number; count: number }[]

    const result: SalesByMethod = { cash: 0, cash_ves: 0, cash_cop: 0, card: 0, card_ves: 0, transfer: 0, transfer_ves: 0, transfer_cop: 0, credit: 0, count: 0, debt_cash: 0, debt_cash_ves: 0, debt_cash_cop: 0, debt_card_ves: 0, debt_transfer_ves: 0, debt_transfer_cop: 0, debt_total_usd: 0, debt_count: 0 }
    for (const row of rows) {
      if (row.payment_method in result) {
        result[row.payment_method as keyof Omit<SalesByMethod, 'count' | 'cash_ves' | 'cash_cop' | 'transfer_ves' | 'transfer_cop' | 'card_ves'>] = row.total
      }
      if (row.payment_method === 'transfer') {
        result.transfer_ves = row.ves
        result.transfer_cop = row.cop
      }
      if (row.payment_method === 'card') {
        result.card_ves = row.ves
      }
      result.count += row.count
    }

    // Cash payments by currency
    const cashByCurrency = this.db
      .prepare(
        "SELECT COALESCE(cash_currency, 'USD') as currency, COALESCE(SUM(total_ves), 0) as ves, COALESCE(SUM(total_cop), 0) as cop FROM invoices WHERE created_at >= ? AND status = 'completed' AND payment_method = 'cash' GROUP BY COALESCE(cash_currency, 'USD')"
      )
      .all(openedAt) as { currency: string; ves: number; cop: number }[]
    for (const row of cashByCurrency) {
      if (row.currency === 'VES') result.cash_ves = row.ves
      if (row.currency === 'COP') result.cash_cop = row.cop
    }

    // Mixed payment invoices — split amounts by method AND the currency each line
    // was received in. `amount` is the USD-equivalent; `amount_native` is the money
    // actually tendered in that currency (legacy rows default to USD).
    const mixedRows = this.db
      .prepare(
        `SELECT ip.method as payment_method, COALESCE(ip.currency, 'USD') as currency,
                SUM(ip.amount) as usd,
                SUM(COALESCE(ip.amount_native, ip.amount)) as native
         FROM invoice_payments ip JOIN invoices i ON ip.invoice_id = i.id
         WHERE i.created_at >= ? AND i.status = 'completed' AND i.payment_method = 'mixed'
         GROUP BY ip.method, COALESCE(ip.currency, 'USD')`
      )
      .all(openedAt) as { payment_method: string; currency: string; usd: number; native: number }[]

    const mixedCount = (this.db
      .prepare("SELECT COUNT(*) as count FROM invoices WHERE created_at >= ? AND status = 'completed' AND payment_method = 'mixed'")
      .get(openedAt) as { count: number }).count

    for (const row of mixedRows) {
      if (row.payment_method === 'cash') {
        // Cash in Bs/pesos goes to its currency bucket; only USD cash feeds the
        // USD cash total (which drives expected-cash at close).
        if (row.currency === 'VES') result.cash_ves += row.native
        else if (row.currency === 'COP') result.cash_cop += row.native
        else result.cash += row.usd
      } else if (row.payment_method === 'card') {
        result.card += row.usd
        if (row.currency === 'VES') result.card_ves += row.native
      } else if (row.payment_method === 'transfer') {
        result.transfer += row.usd
        if (row.currency === 'COP') result.transfer_cop += row.native
        else if (row.currency === 'VES') result.transfer_ves += row.native
      } else if (row.payment_method === 'credit') {
        result.credit += row.usd
      }
    }
    result.count += mixedCount

    // Debt (credit) payments collected during this session. They are folded into
    // the matching method/currency totals (so expected cash stays correct) and
    // also kept apart in debt_* so the UI can show the share from debts.
    const debtRows = this.db
      .prepare(
        `SELECT method, currency,
                COALESCE(SUM(amount_usd), 0) as usd,
                COALESCE(SUM(amount_ves), 0) as ves,
                COALESCE(SUM(amount_cop), 0) as cop,
                COUNT(*) as count
         FROM customer_payments
         WHERE created_at >= ?
         GROUP BY method, currency`
      )
      .all(openedAt) as { method: string; currency: string; usd: number; ves: number; cop: number; count: number }[]

    for (const row of debtRows) {
      result.debt_total_usd += row.usd
      result.debt_count += row.count
      if (row.method === 'cash') {
        if (row.currency === 'VES') {
          result.cash_ves += row.ves
          result.debt_cash_ves += row.ves
        } else if (row.currency === 'COP') {
          result.cash_cop += row.cop
          result.debt_cash_cop += row.cop
        } else {
          result.cash += row.usd
          result.debt_cash += row.usd
        }
      } else if (row.method === 'card') {
        result.card += row.usd
        result.card_ves += row.ves
        result.debt_card_ves += row.ves
      } else if (row.method === 'transfer') {
        result.transfer += row.usd
        if (row.cop > 0) {
          result.transfer_cop += row.cop
          result.debt_transfer_cop += row.cop
        } else {
          result.transfer_ves += row.ves
          result.debt_transfer_ves += row.ves
        }
      }
    }

    return result
  }

  // Who bought on credit during this session and how much (USD). Covers both pure
  // credit invoices and the credit portion of mixed payments, so the total matches
  // `sales.credit`. Ordered by amount so the biggest debtors show first.
  getCreditSalesForSession(openedAt: string): CreditSaleRow[] {
    return this.db
      .prepare(
        `SELECT customer_id, customer_name,
                COALESCE(SUM(amt), 0) as total_usd,
                SUM(cnt) as count
         FROM (
           SELECT i.customer_id as customer_id,
                  COALESCE(c.name, 'Sin cliente') as customer_name,
                  i.total_usd as amt, 1 as cnt
           FROM invoices i LEFT JOIN customers c ON i.customer_id = c.id
           WHERE i.created_at >= ? AND i.status = 'completed' AND i.payment_method = 'credit'
           UNION ALL
           SELECT i.customer_id as customer_id,
                  COALESCE(c.name, 'Sin cliente') as customer_name,
                  ip.amount as amt, 0 as cnt
           FROM invoice_payments ip
           JOIN invoices i ON ip.invoice_id = i.id
           LEFT JOIN customers c ON i.customer_id = c.id
           WHERE i.created_at >= ? AND i.status = 'completed'
             AND i.payment_method = 'mixed' AND ip.method = 'credit'
         )
         GROUP BY customer_id, customer_name
         HAVING total_usd > 0
         ORDER BY total_usd DESC`
      )
      .all(openedAt, openedAt) as CreditSaleRow[]
  }

  addWithdrawal(cashRegisterId: number, amount: number, reason: string, currency: string = 'USD'): CashRegisterWithdrawal {
    const register = this.db
      .prepare('SELECT * FROM cash_register WHERE id = ?')
      .get(cashRegisterId) as CashRegister | undefined

    if (!register) {
      throw new Error('Registro de caja no encontrado')
    }
    if (register.status !== 'open') {
      throw new Error('Solo se pueden hacer retiros con la caja abierta')
    }

    const result = this.db
      .prepare("INSERT INTO cash_register_withdrawals (cash_register_id, amount, reason, currency, created_at) VALUES (?, ?, ?, ?, datetime('now', 'localtime'))")
      .run(cashRegisterId, amount, reason, currency)

    return this.db
      .prepare('SELECT * FROM cash_register_withdrawals WHERE id = ?')
      .get(result.lastInsertRowid) as CashRegisterWithdrawal
  }

  getWithdrawals(cashRegisterId: number): CashRegisterWithdrawal[] {
    return this.db
      .prepare('SELECT * FROM cash_register_withdrawals WHERE cash_register_id = ? ORDER BY created_at ASC')
      .all(cashRegisterId) as CashRegisterWithdrawal[]
  }

  private getTotalWithdrawals(cashRegisterId: number): number {
    const result = this.db
      .prepare("SELECT COALESCE(SUM(amount), 0) as total FROM cash_register_withdrawals WHERE cash_register_id = ? AND currency = 'USD'")
      .get(cashRegisterId) as { total: number }
    return result.total
  }
}
