import { useEffect, useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { formatUSD } from '@/lib/currency'
import { ProductThumb } from '@/components/ProductThumb'
import { Plus, Search, Pencil, ToggleLeft, ToggleRight, BarChart3, ChevronLeft, ChevronRight, PackagePlus, Star, List, LayoutGrid, Table2, Filter } from 'lucide-react'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { useLoyalty } from '@/hooks/useLoyalty'
import { useListKeyboardNav } from '@/hooks/use-list-keyboard-nav'
import { TableSkeleton, CardListSkeleton, GridSkeleton } from '@/components/ui/skeleton'
import { useInventoryView, setInventoryView, type InventoryView } from '@/lib/inventory-view'
import { cn } from '@/lib/utils'
import ProductIntakeDialog from '@/components/ProductIntakeDialog'
import ProductFormDialog, { type ProductForForm } from '@/components/ProductFormDialog'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer
} from 'recharts'

interface Product {
  id: number
  barcode: string | null
  name: string
  description: string | null
  price_usd: number
  cost_usd: number
  category_id: number | null
  category_name: string | null
  supplier_id: number | null
  supplier_name: string | null
  stock: number
  min_stock: number
  is_active: number
  is_by_weight: number
  has_image: number
}

interface ProductStats {
  total_quantity: number
  total_revenue: number
  total_invoices: number
  first_sale: string | null
  last_sale: string | null
  monthly_sales: { month: string; quantity: number; revenue: number }[]
}

const PRODUCT_PAGE_SIZE = 20

type SalesFilter = 'none' | 'top-2m' | 'top-year' | 'bottom-2m' | 'bottom-year'

const SALES_FILTER_OPTS: { value: SalesFilter; label: string }[] = [
  { value: 'none', label: 'Sin orden de ventas' },
  { value: 'top-2m', label: 'Más vendidos (2 meses)' },
  { value: 'top-year', label: 'Más vendidos (año)' },
  { value: 'bottom-2m', label: 'Menos vendidos (2 meses)' },
  { value: 'bottom-year', label: 'Menos vendidos (año)' }
]

// Local-time 'YYYY-MM-DD 00:00:00' for `daysAgo` days ago (matches how invoices
// store created_at, so a string >= comparison works).
function daysAgoStr(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 00:00:00`
}

function salesParamsFor(
  f: SalesFilter
): { sales_order?: 'top' | 'bottom'; sales_from?: string } {
  switch (f) {
    case 'top-2m':
      return { sales_order: 'top', sales_from: daysAgoStr(60) }
    case 'top-year':
      return { sales_order: 'top', sales_from: daysAgoStr(365) }
    case 'bottom-2m':
      return { sales_order: 'bottom', sales_from: daysAgoStr(60) }
    case 'bottom-year':
      return { sales_order: 'bottom', sales_from: daysAgoStr(365) }
    default:
      return {}
  }
}

export default function ProductsPage(): JSX.Element {
  const { status: loyalty } = useLoyalty()
  const [productPoints, setProductPoints] = useState<Record<number, number>>({})
  const [products, setProducts] = useState<Product[]>([])
  const [productTotal, setProductTotal] = useState(0)
  const [productPage, setProductPage] = useState(1)
  const [inventoryTotals, setInventoryTotals] = useState({ total_units: 0, total_invested: 0 })
  const [search, setSearch] = useState('')
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'high' | 'out'>('all')
  const [categoryFilter, setCategoryFilter] = useState<number | null>(null)
  const [salesFilter, setSalesFilter] = useState<SalesFilter>('none')
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([])
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState<ProductForForm | null>(null)
  const [statsDialogOpen, setStatsDialogOpen] = useState(false)
  const [statsProduct, setStatsProduct] = useState<Product | null>(null)
  const [stats, setStats] = useState<ProductStats | null>(null)
  const [intakeOpen, setIntakeOpen] = useState(false)
  const [notification, setNotification] = useState('')
  const [loading, setLoading] = useState(true)
  const view = useInventoryView()

  const loadProducts = useCallback(async () => {
    setLoading(true)
    try {
      const baseFilters = {
        search: search || undefined,
        active_only: false,
        category_id: categoryFilter ?? undefined,
        stock_level: stockFilter === 'all' ? undefined : stockFilter,
        ...salesParamsFor(salesFilter)
      }
      const [data, total, totals] = await Promise.all([
        window.api.getProducts({ ...baseFilters, page: productPage, limit: PRODUCT_PAGE_SIZE }),
        window.api.countProducts(baseFilters),
        window.api.getInventoryTotals(baseFilters)
      ])
      setProducts(data)
      setProductTotal(total)
      setInventoryTotals(totals)
      if (loyalty.enabled) {
        const rows = (await window.api.getLoyaltyProductPoints()) as {
          product_id: number
          points: number
        }[]
        setProductPoints(Object.fromEntries(rows.map((r) => [r.product_id, r.points])))
      }
    } finally {
      setLoading(false)
    }
  }, [search, stockFilter, categoryFilter, salesFilter, productPage, loyalty.enabled])

  useEffect(() => {
    window.api.getCategories().then((c) => setCategories((c as { id: number; name: string }[]) ?? []))
  }, [])

  useEffect(() => {
    setProductPage(1)
  }, [search, stockFilter, categoryFilter, salesFilter])

  useEffect(() => {
    loadProducts()
  }, [loadProducts])

  // Teclado: ↑/↓ resaltan una fila, Enter la edita.
  const { activeIndex, setActiveIndex } = useListKeyboardNav(products.length, (i) => {
    const p = products[i]
    if (p) openEditDialog(p)
  })
  useEffect(() => setActiveIndex(-1), [productPage, search, stockFilter, categoryFilter, salesFilter, setActiveIndex])

  function openNewDialog(): void {
    setEditingProduct(null)
    setDialogOpen(true)
  }

  function openEditDialog(p: Product): void {
    setEditingProduct(p)
    setDialogOpen(true)
  }

  async function handleToggleActive(id: number): Promise<void> {
    await window.api.toggleProductActive(id)
    loadProducts()
  }

  async function openStats(p: Product): Promise<void> {
    setStatsProduct(p)
    setStats(null)
    setStatsDialogOpen(true)
    const data = await window.api.getProductStats(p.id)
    setStats(data)
  }

  const activeFilterCount =
    (categoryFilter != null ? 1 : 0) +
    (stockFilter !== 'all' ? 1 : 0) +
    (salesFilter !== 'none' ? 1 : 0)

  return (
    <div className="p-4 landscape:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Productos</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setIntakeOpen(true)}>
            <PackagePlus className="mr-2 h-4 w-4" />
            Ingreso de productos
          </Button>
          <Button onClick={openNewDialog}>
            <Plus className="mr-2 h-4 w-4" />
            Nuevo Producto
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-4 flex-wrap">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Buscar por nombre o codigo..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm">
              <Filter className="mr-2 h-4 w-4" />
              Filtros
              {activeFilterCount > 0 && (
                <span className="ml-2 rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 space-y-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground">Categoría</label>
              <select
                value={categoryFilter ?? ''}
                onChange={(e) => setCategoryFilter(e.target.value ? Number(e.target.value) : null)}
                className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
              >
                <option value="">Todas las categorías</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Estado de stock</label>
              <div className="mt-1 grid grid-cols-2 gap-1">
                {([
                  ['all', 'Todos'],
                  ['low', 'Escasos'],
                  ['out', 'Agotados'],
                  ['high', 'Stock alto'],
                ] as ['all' | 'low' | 'high' | 'out', string][]).map(([val, label]) => (
                  <Button
                    key={val}
                    size="sm"
                    variant={stockFilter === val ? 'default' : 'outline'}
                    onClick={() => setStockFilter(val)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Ordenar por ventas</label>
              <div className="mt-1 space-y-1">
                {SALES_FILTER_OPTS.map((o) => (
                  <Button
                    key={o.value}
                    size="sm"
                    variant={salesFilter === o.value ? 'default' : 'ghost'}
                    className="w-full justify-start"
                    onClick={() => setSalesFilter(o.value)}
                  >
                    {o.label}
                  </Button>
                ))}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => {
                setCategoryFilter(null)
                setStockFilter('all')
                setSalesFilter('none')
              }}
            >
              Limpiar filtros
            </Button>
          </PopoverContent>
        </Popover>
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <span><strong className="text-foreground">{productTotal}</strong> productos</span>
          <span><strong className="text-foreground">{inventoryTotals.total_units}</strong> unidades</span>
          <span>Invertido: <strong className="text-foreground">{formatUSD(inventoryTotals.total_invested)}</strong></span>
        </div>
        <div className="ml-auto flex gap-1 rounded-lg border p-1">
          {([
            ['list', List, 'Vista de lista'],
            ['grid', LayoutGrid, 'Vista de cuadrícula'],
            ['compact', Table2, 'Vista compacta'],
          ] as [InventoryView, typeof List, string][]).map(([val, Icon, title]) => (
            <Button
              key={val}
              size="icon"
              variant={view === val ? 'default' : 'ghost'}
              onClick={() => setInventoryView(val)}
              title={title}
              className="h-8 w-8"
            >
              <Icon className="h-4 w-4" />
            </Button>
          ))}
        </div>
      </div>

      {loading && products.length === 0 ? (
        view === 'grid' ? (
          <GridSkeleton count={10} />
        ) : view === 'compact' ? (
          <TableSkeleton rows={12} cols={loyalty.enabled ? 6 : 5} />
        ) : (
          <>
            <div className="hidden landscape:block">
              <TableSkeleton rows={8} cols={loyalty.enabled ? 10 : 9} />
            </div>
            <div className="landscape:hidden">
              <CardListSkeleton count={6} />
            </div>
          </>
        )
      ) : view === 'grid' ? (
        /* ---------- Vista de cuadrícula ---------- */
        products.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground text-sm">
            No hay productos. Haz clic en "Nuevo Producto" para agregar uno.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {products.map((p, i) => (
              <div
                key={p.id}
                data-kbd-active={i === activeIndex}
                className={cn(
                  'border rounded-lg p-3 flex flex-col gap-2',
                  i === activeIndex && 'ring-2 ring-primary bg-accent'
                )}
              >
                <div className="relative">
                  <ProductThumb
                    productId={p.id}
                    hasImage={!!p.has_image}
                    name={p.name}
                    className="w-full h-auto aspect-square"
                    iconClassName="h-10 w-10"
                  />
                  {!p.is_active && (
                    <Badge variant="secondary" className="absolute top-1 right-1">Inactivo</Badge>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-sm truncate" title={p.name}>{p.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{p.category_name || 'Sin categoria'}</p>
                </div>
                <div className="flex items-center justify-between text-sm mt-auto">
                  <span className="font-semibold">${p.price_usd.toFixed(2)}{p.is_by_weight ? '/kg' : ''}</span>
                  <span className={p.stock <= p.min_stock ? 'text-red-500 font-semibold' : 'text-muted-foreground'}>
                    {p.stock} u
                  </span>
                </div>
                {loyalty.enabled && (
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Star className="h-3.5 w-3.5 text-amber-500" />
                    {productPoints[p.id] ?? 0} pts
                  </div>
                )}
                <div className="flex justify-end gap-1 border-t pt-2">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openStats(p)} title="Estadisticas">
                    <BarChart3 className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEditDialog(p)} title="Editar">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleToggleActive(p.id)} title={p.is_active ? 'Desactivar' : 'Activar'}>
                    {p.is_active ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : view === 'compact' ? (
        /* ---------- Vista compacta (matriz) ---------- */
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-left px-2 py-1.5 font-medium">Nombre</th>
                <th className="text-left px-2 py-1.5 font-medium">Codigo</th>
                <th className="text-left px-2 py-1.5 font-medium">Categoria</th>
                <th className="text-right px-2 py-1.5 font-medium">Precio</th>
                <th className="text-right px-2 py-1.5 font-medium">Stock</th>
                {loyalty.enabled && <th className="text-right px-2 py-1.5 font-medium">Pts</th>}
                <th className="text-center px-2 py-1.5 font-medium w-px">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p, i) => (
                <tr
                  key={p.id}
                  data-kbd-active={i === activeIndex}
                  className={cn(
                    'border-t hover:bg-muted/30',
                    !p.is_active && 'text-muted-foreground',
                    i === activeIndex && 'bg-accent'
                  )}
                >
                  <td className="px-2 py-1 font-medium max-w-[16rem] truncate" title={p.name}>{p.name}</td>
                  <td className="px-2 py-1 font-mono">{p.barcode || '-'}</td>
                  <td className="px-2 py-1">{p.category_name || '-'}</td>
                  <td className="px-2 py-1 text-right">${p.price_usd.toFixed(2)}{p.is_by_weight ? '/kg' : ''}</td>
                  <td className="px-2 py-1 text-right">
                    <span className={p.stock <= p.min_stock ? 'text-red-500 font-semibold' : ''}>{p.stock}</span>
                  </td>
                  {loyalty.enabled && (
                    <td className="px-2 py-1 text-right">{productPoints[p.id] ?? 0}</td>
                  )}
                  <td className="px-2 py-1 text-center whitespace-nowrap">
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => openStats(p)} title="Estadisticas">
                      <BarChart3 className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => openEditDialog(p)} title="Editar">
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => handleToggleActive(p.id)} title={p.is_active ? 'Desactivar' : 'Activar'}>
                      {p.is_active ? <ToggleRight className="h-3.5 w-3.5" /> : <ToggleLeft className="h-3.5 w-3.5" />}
                    </Button>
                  </td>
                </tr>
              ))}
              {products.length === 0 && (
                <tr>
                  <td colSpan={loyalty.enabled ? 7 : 6} className="p-8 text-center text-muted-foreground">
                    No hay productos. Haz clic en "Nuevo Producto" para agregar uno.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* ---------- Vista de lista (predeterminada, responsiva) ---------- */
        <>
          <div className="hidden landscape:block border rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left p-3 font-medium w-12">Img</th>
                  <th className="text-left p-3 font-medium">Codigo</th>
                  <th className="text-left p-3 font-medium">Nombre</th>
                  <th className="text-left p-3 font-medium">Categoria</th>
                  <th className="text-left p-3 font-medium">Proveedor</th>
                  <th className="text-right p-3 font-medium">Precio USD</th>
                  <th className="text-right p-3 font-medium">Stock</th>
                  {loyalty.enabled && <th className="text-right p-3 font-medium">Puntos</th>}
                  <th className="text-center p-3 font-medium">Estado</th>
                  <th className="text-center p-3 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p, i) => (
                  <tr
                    key={p.id}
                    data-kbd-active={i === activeIndex}
                    className={`border-t hover:bg-muted/30 ${i === activeIndex ? 'bg-accent' : ''}`}
                  >
                    <td className="p-2">
                      <ProductThumb productId={p.id} hasImage={!!p.has_image} name={p.name} />
                    </td>
                    <td className="p-3 font-mono text-xs">{p.barcode || '-'}</td>
                    <td className="p-3">{p.name}</td>
                    <td className="p-3">{p.category_name || '-'}</td>
                    <td className="p-3 text-muted-foreground text-xs">{p.supplier_name || '-'}</td>
                    <td className="p-3 text-right">${p.price_usd.toFixed(2)}{p.is_by_weight ? '/kg' : ''}</td>
                    <td className="p-3 text-right">
                      <span className={p.stock <= p.min_stock ? 'text-red-500 font-semibold' : ''}>
                        {p.stock}
                      </span>
                    </td>
                    {loyalty.enabled && (
                      <td className="p-3 text-right">
                        <span className="inline-flex items-center gap-1 justify-end">
                          <Star className="h-3.5 w-3.5 text-amber-500" />
                          {productPoints[p.id] ?? 0}
                        </span>
                      </td>
                    )}
                    <td className="p-3 text-center">
                      <Badge variant={p.is_active ? 'default' : 'secondary'}>
                        {p.is_active ? 'Activo' : 'Inactivo'}
                      </Badge>
                    </td>
                    <td className="p-3 text-center space-x-1">
                      <Button variant="ghost" size="icon" onClick={() => openStats(p)} title="Estadisticas">
                        <BarChart3 className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => openEditDialog(p)} title="Editar">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleToggleActive(p.id)} title={p.is_active ? 'Desactivar' : 'Activar'}>
                        {p.is_active ? (
                          <ToggleRight className="h-4 w-4" />
                        ) : (
                          <ToggleLeft className="h-4 w-4" />
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
                {products.length === 0 && (
                  <tr>
                    <td colSpan={loyalty.enabled ? 10 : 9} className="p-8 text-center text-muted-foreground">
                      No hay productos. Haz clic en "Nuevo Producto" para agregar uno.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="landscape:hidden space-y-2">
            {products.map((p, i) => (
              <div
                key={p.id}
                data-kbd-active={i === activeIndex}
                className={`border rounded-lg p-3 space-y-2 ${i === activeIndex ? 'bg-accent' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ProductThumb productId={p.id} hasImage={!!p.has_image} name={p.name} />
                    <span className="font-medium">{p.name}</span>
                  </div>
                  <Badge variant={p.is_active ? 'default' : 'secondary'}>
                    {p.is_active ? 'Activo' : 'Inactivo'}
                  </Badge>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Codigo</span>
                  <span className="font-medium text-foreground">{p.barcode || '-'}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Categoria</span>
                  <span className="font-medium text-foreground">{p.category_name || '-'}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Proveedor</span>
                  <span className="font-medium text-foreground">{p.supplier_name || '-'}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Precio USD</span>
                  <span className="font-medium text-foreground">${p.price_usd.toFixed(2)}{p.is_by_weight ? '/kg' : ''}</span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Stock</span>
                  <span className={p.stock <= p.min_stock ? 'text-red-500 font-semibold' : 'font-medium text-foreground'}>
                    {p.stock}
                  </span>
                </div>
                {loyalty.enabled && (
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Puntos</span>
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <Star className="h-3.5 w-3.5 text-amber-500" />
                      {productPoints[p.id] ?? 0}
                    </span>
                  </div>
                )}
                <div className="flex justify-end gap-1 pt-1 border-t">
                  <Button variant="ghost" size="icon" onClick={() => openStats(p)} title="Estadisticas">
                    <BarChart3 className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => openEditDialog(p)} title="Editar">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" onClick={() => handleToggleActive(p.id)} title={p.is_active ? 'Desactivar' : 'Activar'}>
                    {p.is_active ? (
                      <ToggleRight className="h-4 w-4" />
                    ) : (
                      <ToggleLeft className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
            ))}
            {products.length === 0 && (
              <div className="p-8 text-center text-muted-foreground text-sm">
                No hay productos. Haz clic en "Nuevo Producto" para agregar uno.
              </div>
            )}
          </div>
        </>
      )}

      {productTotal > PRODUCT_PAGE_SIZE && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Mostrando {Math.min((productPage - 1) * PRODUCT_PAGE_SIZE + 1, productTotal)}–{Math.min(productPage * PRODUCT_PAGE_SIZE, productTotal)} de {productTotal} productos
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" onClick={() => setProductPage((p) => p - 1)} disabled={productPage <= 1}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="px-2 font-medium">{productPage} / {Math.ceil(productTotal / PRODUCT_PAGE_SIZE)}</span>
            <Button variant="outline" size="icon" onClick={() => setProductPage((p) => p + 1)} disabled={productPage * PRODUCT_PAGE_SIZE >= productTotal}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <ProductFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        product={editingProduct}
        onSaved={() => loadProducts()}
      />

      {/* Stats Dialog */}
      <Dialog open={statsDialogOpen} onOpenChange={setStatsDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5" />
              Estadisticas: {statsProduct?.name}
            </DialogTitle>
          </DialogHeader>
          {statsProduct && (
            <div className="space-y-4">
              {/* Product info */}
              <div className="flex items-center gap-3">
                <ProductThumb
                  productId={statsProduct.id}
                  hasImage={!!statsProduct.has_image}
                  name={statsProduct.name}
                  className="h-12 w-12"
                  iconClassName="h-6 w-6"
                />
                <div>
                  <p className="font-medium">{statsProduct.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {statsProduct.barcode || 'Sin codigo'} | {formatUSD(statsProduct.price_usd)}
                  </p>
                </div>
              </div>

              <Separator />

              {!stats ? (
                <p className="text-center text-muted-foreground py-4">Cargando...</p>
              ) : stats.total_invoices === 0 ? (
                <p className="text-center text-muted-foreground py-4">
                  Este producto no tiene ventas registradas.
                </p>
              ) : (
                <>
                  {/* Summary cards */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="border rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold">{stats.total_quantity}</p>
                      <p className="text-xs text-muted-foreground">Unidades vendidas</p>
                    </div>
                    <div className="border rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold">{formatUSD(stats.total_revenue)}</p>
                      <p className="text-xs text-muted-foreground">Ingresos totales</p>
                    </div>
                    <div className="border rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold">{stats.total_invoices}</p>
                      <p className="text-xs text-muted-foreground">Facturas</p>
                    </div>
                  </div>

                  {/* Date range */}
                  <div className="text-sm text-muted-foreground flex justify-between">
                    <span>Primera venta: {stats.first_sale ? new Date(stats.first_sale).toLocaleDateString('es') : '-'}</span>
                    <span>Ultima venta: {stats.last_sale ? new Date(stats.last_sale).toLocaleDateString('es') : '-'}</span>
                  </div>

                  {/* Monthly chart */}
                  {stats.monthly_sales.length > 1 && (
                    <>
                      <Separator />
                      <div>
                        <p className="text-sm font-medium mb-2">Ventas mensuales (unidades)</p>
                        <ResponsiveContainer width="100%" height={180}>
                          <BarChart data={[...stats.monthly_sales].reverse()}>
                            <XAxis dataKey="month" fontSize={11} />
                            <YAxis fontSize={11} />
                            <Tooltip
                              formatter={(value: number, name: string) => [
                                name === 'quantity' ? `${value} uds` : formatUSD(value),
                                name === 'quantity' ? 'Cantidad' : 'Ingreso'
                              ]}
                            />
                            <Bar dataKey="quantity" fill="hsl(221.2, 83.2%, 53.3%)" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ProductIntakeDialog
        open={intakeOpen}
        onOpenChange={setIntakeOpen}
        onSaved={(msg) => {
          setNotification(msg)
          setTimeout(() => setNotification(''), 3000)
          loadProducts()
        }}
      />

      {notification && (
        <div className="fixed bottom-4 right-4 z-50 rounded-md bg-foreground px-4 py-2 text-sm text-background shadow-lg">
          {notification}
        </div>
      )}
    </div>
  )
}
