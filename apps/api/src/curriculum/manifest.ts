/**
 * Curriculum source manifest — single source of truth for subject×grade readiness.
 *
 * Entry count: 102 rows
 * - 30 current core subjects (5 mapel × Kelas 1–6)
 * - 72 future RFC catalog subjects (agama×6, PJOK, seni×4, muatan lokal × Kelas 1–6)
 */
import {
  CURRICULUM_VERSION,
  type CurriculumSourceManifestItem,
  type ExamSubject,
  phaseForGrade,
  SUBJECT_LABEL
} from "@teacher-exam/shared"

const GRADES = [1, 2, 3, 4, 5, 6] as const
type ManifestGrade = (typeof GRADES)[number]

/** SIBI source PDF per subject and grade. A listed book is `ready` unless `MISSING_BOOKS` names it. */
const CURRENT_SOURCE_FILENAMES: Record<ExamSubject, Partial<Record<ManifestGrade, string>>> = {
  bahasa_indonesia: {
    1: "Bahasa_Indonesia_BS_KLS_I_Rev.pdf",
    2: "Indonesia_BS_KLS_II_Rev.pdf",
    3: "Indonesia_BS_KLS_III_Rev+.pdf",
    5: "Indonesia_BS_KLS_V_Rev.pdf",
    6: "Indonesia_BS_KLS_VI_Rev.pdf"
  },
  pendidikan_pancasila: {
    1: "Pendidikan-Pancasila-BS-KLS-I.pdf",
    2: "Pendidikan-Pancasila-BS-KLS-II.pdf",
    3: "Pendidikan-Pancasila-BS-KLS-III.pdf",
    4: "Pendidikan-Pancasila-BS-KLS-IV.pdf",
    5: "Pendidikan-Pancasila-BS-KLS-V.pdf",
    6: "Pendidikan-Pancasila-BS-KLS-VI-Rev.pdf"
  },
  ipas: {
    3: "IPAS_BS_KLS_III.pdf",
    4: "IPAS_BS_KLS_IV_Rev.pdf",
    5: "IPAS_BS_KLS_V_Rev.pdf",
    6: "IPAS_BS_KLS_VI_Rev.pdf"
  },
  bahasa_inggris: {
    3: "Inggris_FN_BS_KLS_III.pdf",
    4: "Inggris_FN_BS_KLS_IV.pdf",
    5: "Inggris_FN_BS_KLS_V.pdf",
    6: "Inggris_FN_BS_KLS_VI.pdf"
  },
  matematika: {
    1: "Matematika-BS-KLS-I.pdf",
    2: "Matematika-BS-KLS-II.pdf",
    3: "Matematika_BS_KLS_III.pdf",
    4: "Matematika-BS-KLS-IV.pdf",
    5: "Matematika-BS-KLS-V.pdf",
    6: "Matematika_BS_KLS_VI.pdf"
  }
}

const MISSING_BOOKS = new Set(["pendidikan_pancasila:3"])

const CURRENT_SUBJECTS: ReadonlyArray<ExamSubject> = [
  "bahasa_indonesia",
  "pendidikan_pancasila",
  "ipas",
  "bahasa_inggris",
  "matematika"
]

const FUTURE_SUBJECTS: Record<string, string> = {
  pendidikan_agama_islam_budi_pekerti: "Pendidikan Agama Islam dan Budi Pekerti",
  pendidikan_agama_kristen_budi_pekerti: "Pendidikan Agama Kristen dan Budi Pekerti",
  pendidikan_agama_katolik_budi_pekerti: "Pendidikan Agama Katolik dan Budi Pekerti",
  pendidikan_agama_hindu_budi_pekerti: "Pendidikan Agama Hindu dan Budi Pekerti",
  pendidikan_agama_buddha_budi_pekerti: "Pendidikan Agama Buddha dan Budi Pekerti",
  pendidikan_agama_khonghucu_budi_pekerti: "Pendidikan Agama Khonghucu dan Budi Pekerti",
  pjok: "PJOK",
  seni_musik: "Seni Musik",
  seni_rupa: "Seni Rupa",
  seni_teater: "Seni Teater",
  seni_tari: "Seni Tari",
  muatan_lokal: "Muatan Lokal"
}

function manifestEntry(
  subjectKey: string,
  label: string,
  grade: ManifestGrade,
  status: CurriculumSourceManifestItem["status"],
  sourceFilename?: string,
  sourceType: CurriculumSourceManifestItem["sourceType"] = "sibi_pdf"
): CurriculumSourceManifestItem {
  return {
    subjectKey,
    label,
    grade,
    phase: phaseForGrade(grade),
    curriculumVersion: CURRICULUM_VERSION,
    sourceType,
    ...(sourceFilename !== undefined ? { sourceFilename } : {}),
    status
  }
}

function currentSubjectEntry(subjectKey: ExamSubject, grade: ManifestGrade): CurriculumSourceManifestItem {
  const sourceFilename = CURRENT_SOURCE_FILENAMES[subjectKey][grade]
  const status = subjectKey === "ipas" && grade <= 2
    ? "disabled"
    : sourceFilename === undefined || MISSING_BOOKS.has(`${subjectKey}:${grade}`)
    ? "missing"
    : "ready"
  return manifestEntry(subjectKey, SUBJECT_LABEL[subjectKey], grade, status, sourceFilename)
}

function futureSubjectEntry(subjectKey: string, label: string, grade: ManifestGrade): CurriculumSourceManifestItem {
  return subjectKey === "muatan_lokal"
    ? manifestEntry(subjectKey, label, grade, "disabled", undefined, "school_local")
    : manifestEntry(subjectKey, label, grade, "missing")
}

export const CURRICULUM_MANIFEST: ReadonlyArray<CurriculumSourceManifestItem> = [
  ...CURRENT_SUBJECTS.flatMap((subjectKey) => GRADES.map((grade) => currentSubjectEntry(subjectKey, grade))),
  ...Object.entries(FUTURE_SUBJECTS).flatMap(([subjectKey, label]) =>
    GRADES.map((grade) => futureSubjectEntry(subjectKey, label, grade))
  )
]
