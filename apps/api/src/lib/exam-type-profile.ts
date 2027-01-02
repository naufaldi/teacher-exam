import {
  type CognitiveLevel,
  type Composition,
  DEFAULT_COMPOSITION,
  DEFAULT_TOTAL_SOAL,
  EXAM_TYPE_KOP_LABELS,
  type ExamDifficulty,
  type ExamType,
  type QuestionDifficulty,
  rescaleComposition
} from "@teacher-exam/shared"

export type { Composition }

type DifficultyDist = Record<QuestionDifficulty, number>

/**
 * Per-exam-type steering profile injected into the AI prompt so generated
 * sheets are consistent and auditable. See PRD §8.6 and RFC §9.
 *
 * Tuning: changes here affect every generation. The `difficultyDist` values
 * are a baseline distribution that sums to each type's `defaultTotalSoal`.
 * Use `resolveDifficultyDist()` to scale to any other total.
 */

/** Sheet defaults shared with the Generate page. */
const sheetDefaults = (type: ExamType) => ({
  defaultTotalSoal: DEFAULT_TOTAL_SOAL[type],
  kopLabel: EXAM_TYPE_KOP_LABELS[type],
  composition: DEFAULT_COMPOSITION[type]
})

export interface ExamTypeProfile {
  /** Baseline distribution across difficulty buckets; sums to defaultTotalSoal. Use resolveDifficultyDist() to scale to other totals. */
  difficultyDist: DifficultyDist
  /** Default total number of questions for this exam type. */
  defaultTotalSoal: number
  /** Bloom levels the model is allowed to emit for this jenis. */
  cognitiveLevels: ReadonlyArray<CognitiveLevel>
  /** One-line stem/style hint appended to the prompt. */
  stemHint: string
  /** 1-2 sentence framing that opens the prompt. */
  promptPreamble: string
  /** Uppercase label printed on the exam sheet header (kop). */
  kopLabel: string
  /** Default question-type composition summing to defaultTotalSoal. Use resolveComposition() to scale to other totals. */
  composition: Composition
}

export const EXAM_TYPE_PROFILE: Record<ExamType, ExamTypeProfile> = {
  latihan: {
    ...sheetDefaults("latihan"),
    difficultyDist: { mudah: 8, sedang: 8, sulit: 4 },
    cognitiveLevels: ["C1", "C2", "C3"],
    stemHint: "Gunakan konteks kehidupan sehari-hari siswa SD; soal eksploratif dan ramah.",
    promptPreamble:
      "Lembar ini untuk LATIHAN mandiri. Tone ramah, fokus membangun pemahaman dasar dan aplikasi sederhana."
  },
  formatif: {
    ...sheetDefaults("formatif"),
    difficultyDist: { mudah: 6, sedang: 10, sulit: 4 },
    cognitiveLevels: ["C1", "C2", "C3"],
    stemHint: "Soal berfokus pada satu topik; tonjolkan miskonsepsi umum siswa sebagai distractor.",
    promptPreamble:
      "Lembar ini untuk ULANGAN HARIAN (Asesmen Formatif). Ukur penguasaan satu topik dengan soal terukur dan distractor edukatif."
  },
  sts: {
    ...sheetDefaults("sts"),
    difficultyDist: { mudah: 8, sedang: 13, sulit: 4 },
    cognitiveLevels: ["C1", "C2", "C3"],
    stemHint: "Cakup variasi sub-topik dalam bab; sebagian soal berbasis stimulus singkat (1-2 kalimat).",
    promptPreamble:
      "Lembar ini untuk UTS / Sumatif Tengah Semester. Cakupan lebih luas dari ulangan harian, distribusi kesulitan terukur."
  },
  sas: {
    ...sheetDefaults("sas"),
    difficultyDist: { mudah: 5, sedang: 13, sulit: 7 },
    cognitiveLevels: ["C2", "C3", "C4"],
    stemHint:
      "Cakup seluruh topik semester; tambahkan beberapa soal dengan stimulus paragraf pendek (3-4 kalimat) untuk analisis.",
    promptPreamble:
      "Lembar ini untuk UAS / Sumatif Akhir Semester. Cakupan satu semester penuh; sertakan elemen analisis dan evaluasi."
  },
  tka: {
    ...sheetDefaults("tka"),
    difficultyDist: { mudah: 4, sedang: 11, sulit: 10 },
    cognitiveLevels: ["C2", "C3", "C4"],
    stemHint:
      "Soal kontekstual / HOTS dengan stimulus berupa paragraf 3-5 kalimat, infografik sederhana, atau dialog. Distractor menggoda.",
    promptPreamble:
      "Lembar ini untuk TKA (Tes Kemampuan Akademik). Format formal, soal HOTS, banyak konteks dan analisis."
  }
}

/** Exam-type guidance adapted to the grade's phase and the number of chosen topics. */
export function resolveExamGuidance(
  examType: ExamType,
  grade: number,
  topicCount: number
): Pick<ExamTypeProfile, "cognitiveLevels" | "stemHint" | "promptPreamble"> {
  const { cognitiveLevels, promptPreamble, stemHint } = EXAM_TYPE_PROFILE[examType]
  if (grade <= 2) {
    return {
      cognitiveLevels: ["C1", "C2"],
      promptPreamble: `Lembar ini untuk ${
        EXAM_TYPE_PROFILE[examType].kopLabel
      } bagi pembaca awal. Ukur pengenalan dan pemahaman konkret.`,
      stemHint: "Gunakan stimulus sangat singkat (1-2 kalimat sederhana) dan situasi yang akrab bagi anak."
    }
  }
  if (examType === "formatif" && topicCount > 1) {
    return {
      cognitiveLevels,
      promptPreamble: promptPreamble.replace("satu topik", "topik yang dipilih"),
      stemHint: stemHint.replace("satu topik", "topik yang dipilih")
    }
  }
  return { cognitiveLevels, promptPreamble, stemHint }
}

function scaleDifficultyDist(
  base: DifficultyDist,
  totalSoal: number
): DifficultyDist {
  const baseTotal = base.mudah + base.sedang + base.sulit
  const mudah = Math.round((base.mudah / baseTotal) * totalSoal)
  const sedang = Math.round((base.sedang / baseTotal) * totalSoal)
  const sulit = Math.max(0, totalSoal - mudah - sedang)
  return { mudah, sedang, sulit }
}

const BIASED_DIST: Record<QuestionDifficulty, DifficultyDist> = {
  mudah: { mudah: 16, sedang: 3, sulit: 1 },
  sedang: { mudah: 3, sedang: 14, sulit: 3 },
  sulit: { mudah: 1, sedang: 3, sulit: 16 }
}

/**
 * Resolve the effective difficulty distribution, scaled to `totalSoal` with `sulit` absorbing the rounding
 * remainder. A single chosen bucket biases the sheet toward it but keeps small variation (16/3/1 instead
 * of 20/0/0); `'campuran'` (default) yields the profile's natural distribution.
 */
export function resolveDifficultyDist(
  examType: ExamType,
  difficulty: ExamDifficulty,
  totalSoal: number
): DifficultyDist {
  return scaleDifficultyDist(
    difficulty === "campuran" ? EXAM_TYPE_PROFILE[examType].difficultyDist : BIASED_DIST[difficulty],
    totalSoal
  )
}

/**
 * Resolve the effective question-type composition for a given exam type and
 * total number of questions.
 *
 * When `override` is provided it is validated (sum must equal `totalSoal`) and
 * returned as-is, giving callers full control over the split.
 *
 * Without an override the profile's default composition is scaled
 * proportionally using the same rounding strategy as `resolveDifficultyDist`:
 * `mcqSingle` and `mcqMulti` are rounded independently; `trueFalse` absorbs
 * the remainder so the sum is always exactly `totalSoal`.
 */
export function resolveComposition(
  examType: ExamType,
  totalSoal: number,
  override?: Composition
): Composition {
  if (override !== undefined) {
    const sum = override.mcqSingle + override.mcqMulti + override.trueFalse
    if (sum !== totalSoal) {
      throw new Error(`Composition sum (${sum}) must equal totalSoal (${totalSoal})`)
    }
    return override
  }
  const base = EXAM_TYPE_PROFILE[examType].composition
  const baseTotal = base.mcqSingle + base.mcqMulti + base.trueFalse
  if (baseTotal === 0) return { mcqSingle: totalSoal, mcqMulti: 0, trueFalse: 0 }
  return rescaleComposition(base, baseTotal, totalSoal)
}
