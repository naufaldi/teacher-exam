import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router"
import type { SourceMode, TemplateConfig } from "@teacher-exam/shared"
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Progress,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Textarea
} from "@teacher-exam/ui"
import { AlertTriangle, ArrowLeft, FileText, Lock, Sparkles, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { AnswerKeyCheckSelect } from "../components/generate/answer-key-check-select.js"
import { FokusGuruChips } from "../components/generate/fokus-guru-chips.js"
import { GenerateErrorDialog } from "../components/generate/generate-error-dialog.js"
import { ChoiceCards, FieldNote, FormSection, stagger, SummaryRow } from "../components/generate/generate-fields.js"
import { GeneratePrefillGate } from "../components/generate/generate-prefill-gate.js"
import { GeneratePrefillNotice } from "../components/generate/generate-prefill-notice.js"
import { GenerateProgressDialog } from "../components/generate/generate-progress-dialog.js"
import { PdfSourceField } from "../components/generate/pdf-source-field.js"
import { SaveTemplateAction } from "../components/generate/save-template-action.js"
import { TopicMultiSelect } from "../components/generate/topic-multi-select.js"
import { useApiData } from "../hooks/use-api-data.js"
import { useGenerateJob } from "../hooks/use-generate-job.js"
import { usePdfLibrary } from "../hooks/use-pdf-library.js"
import { api } from "../lib/api.js"
import {
  babTopicLabelsFromResponse,
  catalogGrades,
  formatSubjectGradeOptionLabel,
  subjectOptionsForGrade
} from "../lib/curriculum-catalog.js"
import type { GenerateTeacher } from "../lib/generate-defaults.js"
import {
  type Composition,
  DEFAULT_COMPOSITION_BY_JENIS,
  DEFAULT_TOTAL_SOAL,
  EXAM_TYPE_LABEL_MAP,
  EXAM_TYPE_OPTIONS,
  FOKUS_GURU_MAX,
  FREE_TOPIC_REQUIRED_MESSAGE,
  KESULITAN_LABELS,
  PDF_REQUIRED_MESSAGE,
  REVIEW_MODE_LABELS,
  SOURCE_MODE_LABELS
} from "../lib/generate-exam-config.js"
import {
  compositionFor,
  type GenerateForm,
  generateInputFromForm,
  type GeneratePrefill,
  type GenerateReuseSearch,
  initialGenerateForm,
  NO_TOPICS,
  parseGenerateReuseSearch,
  totalSoalError
} from "../lib/generate-prefill.js"
import { parseGrade, phaseCopyForGrade, phaseLabelForGrade } from "../lib/phase-copy.js"
import { subjectMetaFor } from "../lib/subjects.js"

export const Route = createFileRoute("/_auth/generate")({
  component: GenerateRoute,
  validateSearch: (search): { examId?: string } & GenerateReuseSearch => {
    const result: { examId?: string } & GenerateReuseSearch = parseGenerateReuseSearch(search)
    if (typeof search["examId"] === "string") result.examId = search["examId"]
    return result
  }
})

const SOURCE_IDS: Record<SourceMode, string> = {
  default: "source-default",
  pdf_guru: "source-pdf-guru",
  combine: "source-combine"
}

const COMPOSITION_FIELDS: ReadonlyArray<[keyof Composition, string, string]> = [
  ["mcqSingle", "comp-mcq-single", "PG Pilihan Tunggal"],
  ["mcqMulti", "comp-mcq-multi", "PG Pilihan Jamak"],
  ["trueFalse", "comp-true-false", "Benar/Salah"]
]

type FieldErrors = { pdf?: string | undefined; freeTopic?: string | undefined }

function GenerateRoute() {
  const teacher = (Route.useRouteContext() as { user?: GenerateTeacher }).user
  return (
    <GeneratePrefillGate search={Route.useSearch()} teacher={teacher}>
      {(prefill) => <GeneratePage prefill={prefill} teacher={teacher} />}
    </GeneratePrefillGate>
  )
}

function GeneratePage({ prefill, teacher }: { prefill: GeneratePrefill; teacher: GenerateTeacher | undefined }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [form, setForm] = useState(() =>
    initialGenerateForm(
      prefill,
      prefill.config ?? (location.state as { templateApply?: TemplateConfig } | null)?.templateApply
    )
  )
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [compExpanded, setCompExpanded] = useState(false)
  const fokusGuruRef = useRef<HTMLTextAreaElement | null>(null)
  const update = (change: Partial<GenerateForm>) => setForm((prev) => ({ ...prev, ...change }))
  const clearFieldError = (field: keyof FieldErrors) => setFieldErrors((prev) => ({ ...prev, [field]: undefined }))

  const { answerKeyCheck, classContext, composition, customMapel, customTopic, examType, exampleQuestions } = form
  const { freeTopic, kelas, kesulitan, mapel, reviewMode, sourceMode, totalSoal } = form
  const isPdfOnly = sourceMode === "pdf_guru"
  const usesPdf = sourceMode !== "default"
  const job = useGenerateJob(teacher)
  const pdf = usePdfLibrary(usesPdf, prefill.pdf)

  const selectedGrade = parseGrade(kelas)
  const phaseLabel = phaseLabelForGrade(selectedGrade)
  const catalog = useApiData(() => api.curriculum.catalog())
  const subjectOptions = subjectOptionsForGrade(catalog.data ?? [], selectedGrade)
  const firstReadySubject = subjectOptions.find((subject) => subject.availability === "ready")?.value
  const selectedSubject = subjectOptions.find((subject) => subject.value === mapel)
  const subjectReady = selectedSubject?.availability === "ready"
  const subjectMeta = isPdfOnly
    ? {
      label: customMapel.trim() || "Mata Pelajaran",
      short: customMapel.trim() || "—",
      badgeVariant: "secondary" as const
    }
    : subjectMetaFor(subjectReady ? mapel : firstReadySubject ?? mapel)

  useEffect(() => {
    if (firstReadySubject !== undefined && !subjectReady) {
      setForm((prev) => ({ ...prev, ...NO_TOPICS, mapel: firstReadySubject }))
    }
  }, [firstReadySubject, subjectReady])

  const babTopics = useApiData(
    selectedGrade !== undefined && subjectReady ? () => api.curriculum.babTopics(mapel, selectedGrade) : null,
    { key: `${mapel}-${selectedGrade}` }
  )
  const topicOptions = babTopicLabelsFromResponse(babTopics.data ?? [])

  const topics = customTopic?.trim() ? [...form.topics, customTopic.trim()] : form.topics
  const topicsSatisfied = isPdfOnly ? freeTopic.trim().length >= 10 : topics.length > 0
  const filledCount = 3 + (kelas ? 1 : 0) + (topicsSatisfied ? 1 : 0)
  const totalError = totalSoalError(totalSoal)
  const compositionValid = composition.mcqSingle + composition.mcqMulti + composition.trueFalse === totalSoal
  const isGenerateDisabled =
    !(kelas && (isPdfOnly ? customMapel.trim().length >= 2 : subjectReady && topicsSatisfied) &&
      !job.running && totalError === null && compositionValid)

  const changeSourceMode = (next: SourceMode) => {
    setFieldErrors({})
    if (next === "default") {
      pdf.reset()
      update({ sourceMode: next, freeTopic: "", customMapel: "" })
    } else {
      update(next === "pdf_guru" ? { sourceMode: next, ...NO_TOPICS } : { sourceMode: next, customMapel: "" })
    }
  }

  const changeTotal = (total: number) =>
    update({
      totalSoal: total,
      ...(totalSoalError(total) === null ? { composition: compositionFor(examType, total) } : {})
    })

  const appendFocus = (snippet: string) => {
    const separator = classContext.length === 0 || classContext.endsWith("\n") ? "" : "\n"
    const next = (classContext + separator + snippet).slice(0, FOKUS_GURU_MAX)
    update({ classContext: next })
    queueMicrotask(() => {
      fokusGuruRef.current?.focus()
      fokusGuruRef.current?.setSelectionRange(next.length, next.length)
    })
  }

  const runGenerate = () => job.start(generateInputFromForm({ ...form, topics }), usesPdf ? pdf.prepare : undefined)

  const handleGenerate = () => {
    const errors: FieldErrors = {}
    if (usesPdf && !pdf.chosen) errors.pdf = PDF_REQUIRED_MESSAGE
    if (isPdfOnly && !topicsSatisfied) errors.freeTopic = FREE_TOPIC_REQUIRED_MESSAGE
    setFieldErrors(errors)
    if (Object.keys(errors).length === 0) runGenerate()
  }

  const materiSummary = topics.join(", ") || (isPdfOnly && freeTopic.trim()) || "—"
  const choiceSummary = [
    kelas !== "" ? `Kelas ${kelas}` : "Kelas",
    isPdfOnly ? (customMapel.trim() || "Mata pelajaran") : subjectMeta.label,
    isPdfOnly ? (freeTopic.trim() || "Topik") : (topics[0] ?? "Bab")
  ].join(" · ")

  return (
    <div className="grid md:grid-cols-[1fr_340px] gap-8">
      <div className="space-y-6">
        <section className="animate-fade-up-stagger" style={stagger(0)}>
          <div className="relative overflow-hidden rounded-lg border border-border-default bg-white p-4 md:p-7">
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: "radial-gradient(ellipse 1200px 360px at -10% -40%, rgba(180,35,24,0.07), transparent 60%)"
              }}
            />
            <div className="relative">
              <button
                onClick={() => void navigate({ to: "/dashboard" })}
                className="flex items-center gap-1.5 mb-4 text-body-sm text-text-tertiary hover:text-text-primary transition-colors duration-[120ms]"
              >
                <ArrowLeft size={15} />
                Kembali ke Dashboard
              </button>
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 shrink-0 rounded-[12px] bg-primary-600 text-white flex items-center justify-center shadow-md">
                  <Sparkles size={22} />
                </div>
                <div>
                  <h1 className="text-h1 font-bold text-text-primary leading-tight">Generate Lembar (AI)</h1>
                  <p className="text-body text-text-tertiary mt-0.5">1 lembar = {totalSoal} soal pilihan ganda</p>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Badge variant="pill">
                  <Lock size={11} />
                  Kurikulum Merdeka · {phaseLabel}
                </Badge>
                <Badge variant={subjectMeta.badgeVariant}>{subjectMeta.label}</Badge>
                <Badge variant="secondary">{EXAM_TYPE_LABEL_MAP[examType]}</Badge>
              </div>
            </div>
          </div>
        </section>

        <GeneratePrefillNotice
          prefill={prefill}
          onRestoreTopics={!isPdfOnly && selectedGrade === prefill.grade && mapel === prefill.subject
            ? (restored) => update({ topics: Array.from(new Set([...form.topics, ...restored])).slice(0, 8) })
            : undefined}
        />

        <div className="relative space-y-8 pb-28 md:pb-0">
          <FormSection index={1} label="Materi Ujian">
            <div className="space-y-1.5">
              <Label htmlFor="kelas">Kelas</Label>
              <Select value={kelas} onValueChange={(next) => update({ kelas: next, ...NO_TOPICS })}>
                <SelectTrigger id="kelas">
                  <SelectValue placeholder="Pilih kelas" />
                </SelectTrigger>
                <SelectContent>
                  {catalogGrades(catalog.data ?? []).map((grade) => (
                    <SelectItem key={grade} value={String(grade)}>Kelas {grade} SD</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mapel">Mata Pelajaran</Label>
              {isPdfOnly ?
                (
                  <>
                    <Input
                      id="mapel"
                      value={customMapel}
                      onChange={(event) => update({ customMapel: event.target.value })}
                      placeholder="Contoh: Seni Budaya, PJOK, Matematika"
                    />
                    <FieldNote>Nama bebas sesuai materi PDF Anda — tidak terikat daftar mapel Buku Siswa.</FieldNote>
                  </>
                ) :
                (
                  <>
                    <Select
                      value={mapel}
                      disabled={subjectOptions.length === 0}
                      onValueChange={(next) => {
                        const option = subjectOptions.find((subject) => subject.value === next)
                        if (option?.availability === "ready") update({ mapel: option.value, ...NO_TOPICS })
                      }}
                    >
                      <SelectTrigger id="mapel">
                        <SelectValue placeholder={kelas === "" ? "Pilih kelas dulu" : "Pilih mata pelajaran"} />
                      </SelectTrigger>
                      <SelectContent>
                        {subjectOptions.map((subject) => (
                          <SelectItem
                            key={subject.value}
                            value={subject.value}
                            disabled={subject.availability !== "ready"}
                          >
                            {formatSubjectGradeOptionLabel(subject)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {kelas === "" ?
                      <FieldNote>Pilih kelas dulu untuk melihat mata pelajaran siap generate.</FieldNote> :
                      catalog.loading ?
                      <FieldNote>Memuat daftar materi siap generate...</FieldNote> :
                      catalog.error !== null ?
                      <FieldNote tone="text-danger-600">Daftar materi siap generate gagal dimuat.</FieldNote> :
                      firstReadySubject === undefined ?
                      (
                        <FieldNote tone="text-warning-fg">
                          Belum ada mata pelajaran siap generate untuk kelas ini. Pilihan di atas menunjukkan status
                          ketersediaan.
                        </FieldNote>
                      ) :
                      null}
                    {selectedSubject?.optional === true && subjectReady ?
                      (
                        <FieldNote>
                          Mata pelajaran opsional — kebijakan sekolah dapat mempengaruhi penggunaan di kelas ini.
                        </FieldNote>
                      ) :
                      null}
                  </>
                )}
            </div>

            {isPdfOnly ? null : (
              <div className="space-y-2">
                <Label>Materi</Label>
                <div className={kelas === "" ? "pointer-events-none opacity-60" : undefined}>
                  <TopicMultiSelect
                    options={topicOptions}
                    selected={form.topics}
                    onChange={(next) => update({ topics: next })}
                    onCustom={() => update({ customTopic: customTopic ?? "" })}
                    maxItems={8}
                    placeholder={kelas === "" ?
                      "Pilih kelas dulu" :
                      babTopics.loading ?
                      "Memuat daftar Bab..." :
                      "Pilih 1–8 materi Bab..."}
                  />
                </div>
                {kelas === "" ?
                  <FieldNote>Pilih kelas dulu untuk melihat materi Bab.</FieldNote> :
                  babTopics.loading ?
                  <FieldNote>Memuat daftar Bab...</FieldNote> :
                  babTopics.error !== null ?
                  <FieldNote tone="text-danger-600">Daftar materi Bab gagal dimuat.</FieldNote> :
                  babTopics.data?.length === 0 ?
                  <FieldNote tone="text-warning-fg">Materi belum tersedia untuk kelas ini.</FieldNote> :
                  null}
                {customTopic !== null ?
                  (
                    <div className="flex gap-2 mt-2 items-center">
                      <Input
                        placeholder="Ketik topik kustom..."
                        value={customTopic}
                        onChange={(e) => update({ customTopic: e.target.value })}
                        className="flex-1"
                      />
                      <button
                        type="button"
                        className="text-text-tertiary hover:text-danger-600 p-1"
                        onClick={() => update({ customTopic: null })}
                        aria-label="Batalkan topik kustom"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) :
                  null}
                {topics.length === 0 ? <FieldNote>Pilih bab dulu.</FieldNote> : null}
              </div>
            )}

            <div className="space-y-2">
              <Label>Sumber materi</Label>
              <RadioGroup
                value={sourceMode}
                onValueChange={(value) => changeSourceMode(value as SourceMode)}
                className="grid gap-2"
              >
                {(Object.keys(SOURCE_IDS) as Array<SourceMode>).map((mode) => (
                  <label
                    key={mode}
                    className="flex items-center gap-2 rounded-md border border-border-default px-3 py-2 cursor-pointer"
                  >
                    <RadioGroupItem value={mode} id={SOURCE_IDS[mode]} />
                    <span className="text-body-sm">{SOURCE_MODE_LABELS[mode]}</span>
                  </label>
                ))}
              </RadioGroup>
            </div>

            {isPdfOnly ?
              (
                <div className="flex items-start gap-2 rounded-md border border-warning-200 bg-warning-50 px-3 py-2 text-body-sm text-warning-800">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <p>Soal mungkin di luar Capaian Pembelajaran resmi. Gunakan Periksa kurikulum setelah generate.</p>
                </div>
              ) :
              null}

            {usesPdf
              ? <PdfSourceField pdf={pdf} error={fieldErrors.pdf} onChoose={() => clearFieldError("pdf")} />
              : null}

            {isPdfOnly ?
              (
                <div className="space-y-1.5">
                  <Label htmlFor="free-topic">Topik bebas</Label>
                  <Textarea
                    id="free-topic"
                    value={freeTopic}
                    onChange={(e) => {
                      update({ freeTopic: e.target.value })
                      clearFieldError("freeTopic")
                    }}
                    placeholder="Contoh: Ekosistem dan pencemaran lingkungan di sekitar sekolah"
                    rows={3}
                  />
                  <FieldNote>Wajib diisi, minimal 10 karakter.</FieldNote>
                  {fieldErrors.freeTopic !== undefined ?
                    <FieldNote alert tone="text-danger-fg">{fieldErrors.freeTopic}</FieldNote> :
                    null}
                </div>
              ) :
              null}

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="kurikulum">Kurikulum</Label>
                <Lock className="h-3.5 w-3.5 text-text-tertiary" />
              </div>
              <Select disabled defaultValue="merdeka">
                <SelectTrigger id="kurikulum">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="merdeka">Kurikulum Merdeka</SelectItem>
                </SelectContent>
              </Select>
              <FieldNote tone="text-text-tertiary mt-1">{phaseCopyForGrade(selectedGrade)}</FieldNote>
            </div>

            <FormSection index={2} label="Pengaturan Soal">
              <ChoiceCards
                idPrefix="jenis"
                label="Jenis Lembar"
                value={examType}
                options={EXAM_TYPE_OPTIONS}
                onChange={(next) =>
                  update({
                    examType: next,
                    totalSoal: DEFAULT_TOTAL_SOAL[next],
                    composition: DEFAULT_COMPOSITION_BY_JENIS[next]
                  })}
                padding="p-3"
                hintClass="text-caption"
                titled
              />

              <div className="space-y-1.5">
                <Label htmlFor="kesulitan">Tingkat Kesulitan</Label>
                <Select
                  value={kesulitan}
                  onValueChange={(next) => update({ kesulitan: next as GenerateForm["kesulitan"] })}
                >
                  <SelectTrigger id="kesulitan">
                    <SelectValue placeholder="Pilih kesulitan" />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(KESULITAN_LABELS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldNote tone="text-text-tertiary mt-1">
                  {kesulitan === "campuran"
                    ? "Distribusi kesulitan mengikuti Jenis Lembar terpilih."
                    : "Pilihan eksplisit ini akan menggantikan distribusi default Jenis Lembar."}
                </FieldNote>
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="totalSoal">Jumlah Soal</Label>
                <Input
                  id="totalSoal"
                  type="number"
                  min={5}
                  max={50}
                  value={totalSoal}
                  onChange={(e) => changeTotal(Number(e.target.value))}
                  aria-invalid={totalError !== null}
                  aria-describedby={totalError !== null ? "totalSoal-error" : undefined}
                />
                {totalError !== null
                  ? <p id="totalSoal-error" className="text-danger-600 text-sm">{totalError}</p>
                  : null}
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  aria-expanded={compExpanded}
                  onClick={() => setCompExpanded((prev) => !prev)}
                  className="flex items-center gap-2 text-body-sm font-medium text-text-secondary hover:text-text-primary transition-colors duration-[120ms] self-start"
                >
                  Atur komposisi
                  <span className="text-caption text-text-tertiary">{compExpanded ? "▲" : "▼"}</span>
                </button>
                {compExpanded ?
                  (
                    <div className="flex flex-col gap-3 pl-2 border-l-2 border-border-default">
                      {COMPOSITION_FIELDS.map(([key, id, label]) => (
                        <div key={key} className="flex flex-col gap-1">
                          <Label htmlFor={id}>{label}</Label>
                          <Input
                            id={id}
                            type="number"
                            min={0}
                            value={composition[key]}
                            onChange={(e) =>
                              update({ composition: { ...composition, [key]: Number(e.target.value) || 0 } })}
                          />
                        </div>
                      ))}
                      {compositionValid ?
                        null :
                        <p className="text-danger-600 text-sm">Total harus sama dengan {totalSoal}</p>}
                    </div>
                  ) :
                  null}
              </div>

              <ChoiceCards
                idPrefix="mode"
                label="Mode Review"
                value={reviewMode}
                options={[
                  { value: "fast", label: "Cepat", sublabel: `Auto-terima ${totalSoal} soal` },
                  { value: "slow", label: "Detail", sublabel: "Review satu per satu" }
                ]}
                onChange={(next) => update({ reviewMode: next })}
                padding="p-4"
                hintClass="text-body-sm"
              />

              <AnswerKeyCheckSelect value={answerKeyCheck} onChange={(next) => update({ answerKeyCheck: next })} />
            </FormSection>

            <FormSection index={3} label="Konteks & Referensi">
              <div className="space-y-1.5">
                <Label htmlFor="fokus-guru">
                  Fokus / Tujuan Guru <span className="text-text-tertiary font-normal">(opsional)</span>
                </Label>
                <Textarea
                  ref={fokusGuruRef}
                  id="fokus-guru"
                  placeholder="Mis. Anak-anak masih bingung bedakan teks persuasi vs eksposisi. Beri lebih banyak soal yang minta identifikasi ciri kalimat ajakan."
                  rows={3}
                  value={classContext}
                  onChange={(e) => update({ classContext: e.target.value.slice(0, FOKUS_GURU_MAX) })}
                />
                <FokusGuruChips topik={topics[0] ?? ""} onAppend={appendFocus} />
                <div className="flex justify-between items-center">
                  <FieldNote>Konteks ini diberikan ke AI sebagai panduan, tidak dicetak di lembar siswa.</FieldNote>
                  <span
                    className={`text-caption tabular-nums ${
                      classContext.length >= FOKUS_GURU_MAX ? "text-warning-fg" : "text-text-tertiary"
                    }`}
                  >
                    {classContext.length}/{FOKUS_GURU_MAX}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="contoh-soal">
                  Contoh Soal <span className="text-text-tertiary font-normal">(opsional)</span>
                </Label>
                <Textarea
                  id="contoh-soal"
                  placeholder="Paste contoh soal yang diinginkan gayanya..."
                  rows={4}
                  value={exampleQuestions}
                  onChange={(e) => update({ exampleQuestions: e.target.value })}
                />
              </div>
            </FormSection>
          </FormSection>

          <section className="animate-fade-up-stagger pt-2" style={stagger(4)}>
            {job.error?.inline ?
              (
                <div className="flex items-start gap-3 p-3 rounded-sm bg-danger-bg border border-danger-border mb-4">
                  <AlertTriangle size={16} className="text-danger-fg shrink-0 mt-0.5" />
                  <p className="flex-1 text-body-sm text-danger-fg font-medium">{job.error.message}</p>
                  <button
                    onClick={job.dismissError}
                    className="shrink-0 text-danger-fg hover:text-text-primary transition-colors duration-[120ms]"
                    aria-label="Tutup pesan error"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) :
              null}

            <SaveTemplateAction
              disabled={isGenerateDisabled}
              pendingFile={pdf.file}
              onUploaded={pdf.markUploaded}
              form={{ ...form, topics, pdfUploadId: pdf.id }}
            />
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border-default bg-bg-surface px-4 py-3 md:static md:z-auto md:border-0 md:bg-transparent md:px-0 md:pt-4 md:border-t">
              <p data-testid="generate-choice-summary" className="mb-2 truncate text-caption text-text-secondary">
                {choiceSummary}
              </p>
              <Button size="lg" className="w-full" disabled={isGenerateDisabled} onClick={handleGenerate}>
                <Sparkles className="mr-2 h-4 w-4" />
                Buat {totalSoal} Soal
              </Button>
              <p data-testid="generate-trust-footer" className="text-caption text-text-tertiary text-center mt-2">
                {isPdfOnly
                  ? `AI akan membuat ${totalSoal} soal berdasarkan PDF yang dipilih`
                  : `AI akan membuat ${totalSoal} soal sesuai Capaian Pembelajaran ${phaseLabel}`}
              </p>
            </div>
          </section>
        </div>
      </div>

      <div className="hidden md:block animate-fade-up-stagger" style={stagger(5)}>
        <Card className="sticky top-[72px]" data-testid="generate-sidebar-summary">
          <CardContent className="p-6 space-y-4">
            <div className="space-y-2">
              <h3
                id="configuration-summary"
                className="text-caption font-semibold tracking-wider uppercase text-text-tertiary"
              >
                Ringkasan Konfigurasi
              </h3>
              <div className="flex items-center gap-2">
                <Progress aria-labelledby="configuration-summary" value={filledCount * 20} className="h-1.5 flex-1" />
                <span className="text-caption text-text-tertiary tabular-nums">{filledCount}/5</span>
              </div>
            </div>

            <Separator />

            <div className="space-y-2.5 text-body-sm">
              <SummaryRow label="Kelas">
                <span className="text-text-primary text-right">{kelas ? `Kelas ${kelas} SD` : "—"}</span>
              </SummaryRow>
              <SummaryRow label="Mata Pelajaran">
                <span className="text-right">
                  <Badge variant={subjectMeta.badgeVariant} className="text-caption">
                    {kelas === "" && !isPdfOnly ? "—" : subjectMeta.short}
                  </Badge>
                </span>
              </SummaryRow>
              <SummaryRow label="Jenis">
                <Badge variant="secondary" className="text-caption">{EXAM_TYPE_LABEL_MAP[examType]}</Badge>
              </SummaryRow>
              <SummaryRow label="Materi" align="items-start">
                <span className="text-text-primary max-w-[160px] text-right">
                  {materiSummary.length > 50 ? materiSummary.slice(0, 50) + "…" : materiSummary}
                </span>
              </SummaryRow>
              <SummaryRow label="Kesulitan">
                <span className="text-text-primary">{KESULITAN_LABELS[kesulitan] ?? kesulitan}</span>
              </SummaryRow>
              <SummaryRow label="Sumber">
                <span className="text-text-primary text-right">{SOURCE_MODE_LABELS[sourceMode]}</span>
              </SummaryRow>
              <SummaryRow label="Mode">
                <span className="text-text-primary">{REVIEW_MODE_LABELS[reviewMode] ?? reviewMode}</span>
              </SummaryRow>
              {classContext.trim() !== "" ?
                (
                  <div className="flex flex-col gap-1 pt-1 border-t border-border-default">
                    <span className="text-text-tertiary">Fokus Guru</span>
                    <span className="text-text-primary text-caption line-clamp-3 italic">“{classContext.trim()}”</span>
                  </div>
                ) :
                null}
            </div>

            <Separator />

            <div className="flex justify-between items-center text-body-sm">
              <span className="text-text-tertiary">Jumlah soal</span>
              <Badge variant="secondary">{totalSoal} soal</Badge>
            </div>

            {pdf.label !== null ?
              (
                <div className="flex items-center gap-2 text-body-sm pt-1 border-t border-border-default">
                  <FileText size={14} className="text-text-tertiary shrink-0" />
                  <span className="text-text-secondary truncate">{pdf.label}</span>
                </div>
              ) :
              null}
          </CardContent>
        </Card>
      </div>

      <GenerateProgressDialog
        open={job.running}
        phaseLabel={phaseLabel}
        progress={job.progress}
        totalSoal={totalSoal}
        questionsCount={job.questionsCount}
        sourceMode={sourceMode}
        pdfPageGap={pdf.pageGap}
      />
      <GenerateErrorDialog
        open={job.error?.open === true}
        onRetry={runGenerate}
        onClose={job.closeError}
        message={job.error?.message}
      />
    </div>
  )
}
