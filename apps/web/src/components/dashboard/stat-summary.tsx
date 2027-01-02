import type { computeStats, computeWeeklyActivity } from "../../lib/dashboard-selectors.js"
import { ActivityBarChart } from "./activity-bar-chart.js"

interface StatSummaryProps {
  stats: ReturnType<typeof computeStats>
  weekly: ReturnType<typeof computeWeeklyActivity>
}

export function StatSummary({ stats, weekly }: StatSummaryProps) {
  const items = [
    ["Lembar tersimpan", stats.totalSheets, "text-text-primary"],
    ["Sudah final", stats.finalCount, "text-secondary-700"],
    ["Masih draft", stats.draftCount, "text-primary-700"]
  ] as const

  return (
    <div className="bg-bg-surface border border-border-default rounded-lg p-6 flex flex-col gap-3 h-full">
      <h3 className="text-caption font-semibold tracking-wider uppercase text-text-tertiary m-0">
        Ringkasan Aktivitas
      </h3>

      <div className="grid grid-cols-3 gap-2 items-end">
        {items.map(([label, value, color]) => (
          <div key={label}>
            <div className={`text-h1 font-bold leading-none tracking-tight ${color}`}>{value}</div>
            <div className="mt-1.5 text-caption text-text-tertiary font-medium">{label}</div>
          </div>
        ))}
      </div>

      <div className="border-t border-border-default pt-4 mt-auto">
        <ActivityBarChart
          data={weekly.days}
          emptyHint={stats.totalSheets > 0 && weekly.uniqueSheetCount === 0 ?
            "Tidak ada lembar disentuh minggu ini." :
            undefined}
          totalLabel={`${weekly.uniqueSheetCount} lembar`}
        />
      </div>
    </div>
  )
}
