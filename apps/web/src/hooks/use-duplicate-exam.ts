import { useNavigate, useRouter } from "@tanstack/react-router"
import type { Exam } from "@teacher-exam/shared"
import { useState } from "react"
import { api, unwrapApiEither } from "../lib/api.js"
import { serverErrorOr } from "../lib/server-error.js"
import { useToastAction } from "./use-action.js"

export function useDuplicateExam() {
  const navigate = useNavigate()
  const router = useRouter()
  const action = useToastAction()
  const [confirmingExam, setConfirmingExam] = useState<Exam | null>(null)
  const close = () => setConfirmingExam(null)

  async function confirm() {
    if (!confirmingExam) return
    await action.run(async () => {
      const copy = unwrapApiEither(await api.exams.duplicate(confirmingExam.id))
      await router.invalidate()
      return copy
    }, {
      error: serverErrorOr("Gagal menduplikat lembar"),
      onSuccess: (copy) => {
        close()
        void navigate({ to: "/review", search: { examId: copy.id, mode: copy.reviewMode } })
      }
    })
  }

  return { confirmingExam, isPending: action.pending, openFor: setConfirmingExam, close, confirm }
}
