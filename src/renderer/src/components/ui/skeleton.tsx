import { cn } from '@/lib/utils'

/**
 * Base skeleton block: a muted, pulsing placeholder. Compose these (or use the
 * ready-made layouts below) to mirror the shape of content while it loads.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return <div className={cn('animate-pulse rounded-md bg-muted', className)} {...props} />
}

/** Table placeholder: a header strip + `rows` × `cols` cells. Matches the
 *  landscape tables used across the app (products, customers, invoices…). */
function TableSkeleton({
  rows = 6,
  cols = 5,
  className
}: {
  rows?: number
  cols?: number
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('border rounded-lg overflow-hidden', className)}>
      <div className="bg-muted/50 flex gap-4 p-3">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className="h-4 flex-1" />
        ))}
      </div>
      <div className="divide-y">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 p-3">
            {Array.from({ length: cols }).map((_, c) => (
              <Skeleton key={c} className="h-4 flex-1" style={{ opacity: 1 - r * 0.05 }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Stacked card placeholders — mirrors the portrait card lists (one card per
 *  row) used by customers, products, invoices, suppliers… */
function CardListSkeleton({
  count = 5,
  lines = 4,
  className
}: {
  count?: number
  lines?: number
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('space-y-2', className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="border rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-8 rounded" />
              <Skeleton className="h-4 w-32" />
            </div>
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
          {Array.from({ length: lines }).map((_, l) => (
            <div key={l} className="flex justify-between">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Grid of product-style cards (thumbnail + a few text lines). */
function GridSkeleton({
  count = 10,
  className
}: {
  count?: number
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3',
        className
      )}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="border rounded-lg p-3 space-y-2">
          <Skeleton className="aspect-square w-full rounded-md" />
          <Skeleton className="h-4 w-3/4" />
          <div className="flex justify-between">
            <Skeleton className="h-4 w-12" />
            <Skeleton className="h-4 w-10" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Row of stat cards (dashboard / reports / cash register summaries). */
function StatCardsSkeleton({
  count = 4,
  className
}: {
  count?: number
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('grid gap-4 grid-cols-2 lg:grid-cols-4', className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="border rounded-xl p-4 space-y-3">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>
  )
}

/** Chart placeholder: a title line + a rectangular plot area. */
function ChartSkeleton({
  height = 220,
  className
}: {
  height?: number
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('border rounded-xl p-4 space-y-3', className)}>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="w-full rounded-md" style={{ height }} />
    </div>
  )
}

/** Divider-separated list rows (loyalty tickets, history, rewards…). */
function ListRowsSkeleton({
  count = 6,
  className
}: {
  count?: number
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('divide-y rounded-lg border', className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center justify-between p-3">
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-8 w-20 rounded-md" />
        </div>
      ))}
    </div>
  )
}

export {
  Skeleton,
  TableSkeleton,
  CardListSkeleton,
  GridSkeleton,
  StatCardsSkeleton,
  ChartSkeleton,
  ListRowsSkeleton
}
