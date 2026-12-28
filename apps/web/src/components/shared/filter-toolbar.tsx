import { Search, X } from "lucide-react"
import type { ReactNode } from "react"
import { FILTER_SEARCH_CLASS, SELECT_CHEVRON, SELECT_CLASS } from "./filter-select-styles.js"

interface FilterToolbarProps {
  children: ReactNode
  isFiltered: boolean
  itemLabel: string
  matchCount: number
  onReset: () => void
  totalCount: number
}

export function FilterToolbar({
  children,
  isFiltered,
  itemLabel,
  matchCount,
  onReset,
  totalCount
}: FilterToolbarProps) {
  return (
    <div className="rounded-md border border-border-default bg-bg-surface">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-border-default">
        {children}
      </div>
      <div className="flex items-center justify-between px-4 py-2 bg-kertas-50">
        <span className="text-body-sm text-text-tertiary">
          Menampilkan <span className="text-text-primary font-semibold tabular-nums">{matchCount}</span> dari{" "}
          <span className="tabular-nums">{totalCount}</span> {itemLabel}
        </span>
        {isFiltered ?
          (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 text-body-sm font-medium text-text-secondary hover:text-text-primary transition-colors duration-[120ms]"
            >
              <X size={13} />
              Reset filter
            </button>
          ) :
          null}
      </div>
    </div>
  )
}

interface FilterSegmentedTabsProps<T extends string> {
  options: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (value: T) => void
}

export function FilterSegmentedTabs<T extends string>({ onChange, options, value }: FilterSegmentedTabsProps<T>) {
  return (
    <div className="inline-flex items-center rounded-pill border border-border-default bg-kertas-50 p-1">
      {options.map((tab) => {
        const active = value === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={[
              "h-7 px-3 rounded-pill text-body-sm font-medium transition-colors duration-[120ms]",
              active
                ? "bg-bg-surface text-primary-700 shadow-xs border border-border-default"
                : "text-text-tertiary hover:text-text-primary"
            ].join(" ")}
            aria-pressed={active}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

interface FilterSelectProps<T extends string> {
  ariaLabel: string
  className?: string
  options: ReadonlyArray<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}

export function FilterSelect<T extends string>({
  ariaLabel,
  className,
  onChange,
  options,
  value
}: FilterSelectProps<T>) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={className === undefined ? SELECT_CLASS : `${SELECT_CLASS} ${className}`}
      style={{ backgroundImage: SELECT_CHEVRON }}
      aria-label={ariaLabel}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  )
}

interface FilterSearchInputProps {
  ariaLabel?: string
  className?: string
  placeholder: string
  value: string
  onChange: (value: string) => void
}

export function FilterSearchInput(
  { ariaLabel, className = "relative", onChange, placeholder, value }: FilterSearchInputProps
) {
  return (
    <div className={className}>
      <Search
        size={14}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary pointer-events-none"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={FILTER_SEARCH_CLASS}
        aria-label={ariaLabel}
      />
    </div>
  )
}
