import { LoadingSpinner } from "@teacher-exam/ui"
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react"
import { type GenerateDefaults, type GenerateTeacher, readGenerateDefaults } from "../../lib/generate-defaults.js"
import {
  defaultsPrefill,
  type GeneratePrefill,
  type GenerateReuseSearch,
  loadGeneratePrefill
} from "../../lib/generate-prefill.js"

interface GeneratePrefillGateProps {
  search: GenerateReuseSearch
  teacher: GenerateTeacher | undefined
  children: (prefill: GeneratePrefill) => ReactNode
}

function SavedPrefill({ children, defaults, search }: {
  search: GenerateReuseSearch
  defaults: GenerateDefaults
  children: GeneratePrefillGateProps["children"]
}) {
  const [prefill, setPrefill] = useState<GeneratePrefill | null>(null)
  const pending = useRef<Promise<GeneratePrefill> | null>(null)

  useEffect(() => {
    let cancelled = false
    pending.current ??= loadGeneratePrefill(search, defaults)
    void pending.current.then((loaded) => {
      if (!cancelled) setPrefill(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [defaults, search])

  return prefill === null ?
    <LoadingSpinner className="min-h-[40vh]" message="Memuat pengaturan tersimpan..." /> :
    children(prefill)
}

/** Resolves the starting values of the Generate form before it mounts. */
export function GeneratePrefillGate({ children, search, teacher }: GeneratePrefillGateProps) {
  const defaults = readGenerateDefaults(teacher)
  const key = search.from !== undefined ? `from:${search.from}` : search.template !== undefined ?
    `template:${search.template}` :
    undefined
  if (key === undefined) return <Fragment key="defaults">{children(defaultsPrefill(defaults))}</Fragment>
  return <SavedPrefill key={key} search={search} defaults={defaults}>{children}</SavedPrefill>
}
