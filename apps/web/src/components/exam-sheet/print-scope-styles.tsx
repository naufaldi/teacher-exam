import type { PrintScope } from "./print-scope.js"

const PRINT_SECTIONS = ["soal", "lj", "kunci", "pembahasan", "kisi", "kartu"] as const
type PrintSection = typeof PRINT_SECTIONS[number]

const SCOPE_SECTIONS: Record<PrintScope, ReadonlyArray<PrintSection>> = {
  soal: ["soal"],
  lj: ["lj"],
  siswa: ["soal", "lj"],
  kunci: ["kunci"],
  pembahasan: ["pembahasan"],
  kisi: ["kisi"],
  kartu: ["kartu"]
}

const HIDDEN_PRINT_SECTIONS = Object.entries(SCOPE_SECTIONS).flatMap(([scope, visible]) =>
  PRINT_SECTIONS.filter((section) => !visible.includes(section)).map((section) =>
    `body[data-print-scope="${scope}"] [data-print-section="${section}"]`
  )
).join(",\n")

function ExamSheetPrintStyles() {
  return (
    <style>
      {`
        @media screen {
          [data-print-section="kisi"],
          [data-print-section="kartu"],
          [data-print-content][data-screen-tab="soal"] [data-print-section="lj"],
          [data-print-content][data-screen-tab="soal"] [data-print-section="kunci"],
          [data-print-content][data-screen-tab="soal"] [data-print-section="pembahasan"],
          [data-print-content][data-screen-tab="lj"] [data-print-section="soal"],
          [data-print-content][data-screen-tab="lj"] [data-print-section="kunci"],
          [data-print-content][data-screen-tab="lj"] [data-print-section="pembahasan"],
          [data-print-content][data-screen-tab="kunci"] [data-print-section="soal"],
          [data-print-content][data-screen-tab="kunci"] [data-print-section="lj"],
          [data-print-content][data-screen-tab="kunci"] [data-print-section="pembahasan"],
          [data-print-content][data-screen-tab="pembahasan"] [data-print-section="soal"],
          [data-print-content][data-screen-tab="pembahasan"] [data-print-section="lj"],
          [data-print-content][data-screen-tab="pembahasan"] [data-print-section="kunci"] {
            display: none !important;
          }
        }
        @media print {
          body:not([data-print-scope]) [data-print-section="kisi"],
          body:not([data-print-scope]) [data-print-section="kartu"],
          ${HIDDEN_PRINT_SECTIONS} {
            display: none !important;
          }
          [data-preview-frame] {
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            background: white !important;
          }
        }
      `}
    </style>
  )
}

export { ExamSheetPrintStyles }
