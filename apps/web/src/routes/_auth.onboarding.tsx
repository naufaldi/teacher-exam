import { createFileRoute, useNavigate } from "@tanstack/react-router"
import type { ExamSubject, Grade, UpdateProfileInput, UserProfile } from "@teacher-exam/shared"
import { Button, Input, Label, PaperCard } from "@teacher-exam/ui"
import { useEffect, useState } from "react"
import { ProfileAudienceFields, ProfileErrorAlert } from "../components/profile/profile-form-fields.js"
import { api, unwrapApiEither } from "../lib/api"
import { authClient } from "../lib/auth-client"

export const Route = createFileRoute("/_auth/onboarding")({
  component: OnboardingPage
})

const DEFAULT_GRADES: Array<Grade> = [5, 6]
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/

function fillUsername(raw: string, name: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, ".")
    .replaceAll(/[^a-z0-9._-]/g, "")
    .replaceAll(/\.{2,}/g, ".")
    .replaceAll(/^[._-]+|[._-]+$/g, "")
  if (USERNAME_PATTERN.test(cleaned)) return cleaned
  const fromName = name
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, ".")
    .replaceAll(/[^a-z0-9._-]/g, "")
    .replaceAll(/\.{2,}/g, ".")
    .replaceAll(/^[._-]+|[._-]+$/g, "")
  if (USERNAME_PATTERN.test(fromName)) return fromName.slice(0, 32)
  return "guru.dev"
}

function OnboardingPage() {
  const navigate = useNavigate()

  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [school, setSchool] = useState("")
  const [username, setUsername] = useState("")
  const [grades, setGrades] = useState<Array<Grade>>(DEFAULT_GRADES)
  const [subjects, setSubjects] = useState<Array<ExamSubject>>(["bahasa_indonesia"])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void api.me.get().then((result) => {
      const p = unwrapApiEither(result)
      setProfile(p)
      setSchool(p.school ?? "")
      setUsername(p.username)
      if (p.gradesTaught?.length) setGrades([...p.gradesTaught])
      if (p.subjectsTaught?.length) setSubjects([...p.subjectsTaught])
    }).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : "Gagal memuat profil")
    })
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (grades.length === 0) return setError("Pilih minimal satu kelas.")
    if (subjects.length === 0) return setError("Pilih minimal satu mata pelajaran.")

    setSubmitting(true)
    try {
      const schoolName = school.trim()
      const payload: UpdateProfileInput = {
        username: fillUsername(username, profile?.name ?? ""),
        gradesTaught: grades,
        subjectsTaught: subjects,
        ...(schoolName ? { school: schoolName } : {})
      }
      unwrapApiEither(await api.me.update(payload))
      await authClient.getSession({ query: { disableCookieCache: true } })
      await navigate({ to: "/generate" })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan profil.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-[640px] pb-24 sm:pb-0">
      <header className="mb-4 flex flex-col gap-2 sm:mb-6">
        <span className="inline-flex w-fit items-center gap-2 rounded-pill bg-primary-50 px-3 py-1 text-caption font-semibold uppercase tracking-[0.08em] text-primary-700">
          Lengkapi Profil
        </span>
        <h1 className="text-display-sm font-bold text-text-primary">
          Sebentar lagi siap pakai
        </h1>
        <p className="text-body text-text-secondary">
          Pilih kelas dan mata pelajaran, lalu lanjut membuat soal.
        </p>
      </header>

      <PaperCard as="article" tilt={0} className="p-4 sm:p-8">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 sm:gap-6">
          <div className="flex flex-col gap-2">
            <Label htmlFor="school">Nama sekolah (opsional)</Label>
            <Input
              id="school"
              autoFocus
              value={school}
              onChange={(e) => setSchool(e.target.value)}
              placeholder="SD Negeri 1 Jakarta"
            />
            <p className="text-caption text-text-tertiary">
              Teks untuk kop lembar ujian. Boleh dikosongkan.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              placeholder="nama.guru"
            />
            <p className="text-caption text-text-tertiary">
              Bisa diubah nanti di profil.
            </p>
          </div>

          <ProfileAudienceFields
            grades={grades}
            subjects={subjects}
            setGrades={setGrades}
            setSubjects={setSubjects}
          />

          <ProfileErrorAlert error={error} />

          <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-4 border-t border-border-default bg-bg-surface px-4 py-3 sm:static sm:z-auto sm:border-0 sm:bg-transparent sm:px-0 sm:py-0 sm:pt-2">
            <p className="text-caption text-text-tertiary">
              {profile ? `Masuk sebagai ${profile.email}` : " "}
            </p>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Menyimpan…" : "Simpan"}
            </Button>
          </div>
        </form>
      </PaperCard>
    </div>
  )
}
