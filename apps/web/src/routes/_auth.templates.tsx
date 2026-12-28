import { createFileRoute } from "@tanstack/react-router"
import { Sparkles } from "lucide-react"
import { ComingSoonPage } from "../components/coming-soon-page.js"

export const Route = createFileRoute("/_auth/templates")({
  component: TemplatesPage
})

function TemplatesPage() {
  return (
    <ComingSoonPage
      title="Template Generate"
      subtitle="Preset konfigurasi Generate (mapel, Bab, jumlah soal) — Coming Soon. Header sekolah ada di menu Kelas (Template Kelas)."
      icon={<Sparkles size={24} className="text-text-tertiary" />}
    />
  )
}
