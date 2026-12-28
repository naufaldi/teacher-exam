import { Button, Tabs, TabsList, TabsTrigger } from "@teacher-exam/ui"
import { BookOpen, ClipboardList, FileText, Key, Layers, Printer } from "lucide-react"
import { triggerPrint } from "./print-scope.js"

export type ExamSheetTab = "semua" | "soal" | "lj" | "kunci" | "pembahasan"

interface ExamSheetTabsProps {
  showPembahasan?: boolean
  tab: ExamSheetTab
  onTabChange: (tab: ExamSheetTab) => void
}

export function ExamSheetTabs({ onTabChange, showPembahasan = true, tab }: ExamSheetTabsProps) {
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => onTabChange(v as ExamSheetTab)}
      className="min-w-0 max-w-full overflow-x-auto overscroll-x-contain"
    >
      <TabsList className="w-max">
        <TabsTrigger value="semua">
          <Layers className="h-3.5 w-3.5 mr-1.5" /> Semua
        </TabsTrigger>
        <TabsTrigger value="soal">
          <FileText className="h-3.5 w-3.5 mr-1.5" /> Soal
        </TabsTrigger>
        <TabsTrigger value="lj">
          <ClipboardList className="h-3.5 w-3.5 mr-1.5" /> Lembar Jawaban
        </TabsTrigger>
        <TabsTrigger value="kunci">
          <Key className="h-3.5 w-3.5 mr-1.5" /> Kunci
        </TabsTrigger>
        {showPembahasan ?
          (
            <TabsTrigger value="pembahasan">
              <BookOpen className="h-3.5 w-3.5 mr-1.5" /> Pembahasan
            </TabsTrigger>
          ) :
          null}
      </TabsList>
    </Tabs>
  )
}

export function ExamSheetPrintButtons({ showPembahasan = true }: { showPembahasan?: boolean }) {
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => triggerPrint("soal")}>
        <Printer className="h-3.5 w-3.5 mr-1.5" /> Cetak Soal
      </Button>
      <Button variant="ghost" size="sm" onClick={() => triggerPrint("lj")}>
        <Printer className="h-3.5 w-3.5 mr-1.5" /> Cetak LJ
      </Button>
      <Button variant="ghost" size="sm" onClick={() => triggerPrint("kunci")}>
        <Printer className="h-3.5 w-3.5 mr-1.5" /> Cetak Kunci
      </Button>
      {showPembahasan ?
        (
          <Button variant="ghost" size="sm" onClick={() => triggerPrint("pembahasan")}>
            <Printer className="h-3.5 w-3.5 mr-1.5" /> Cetak Pembahasan
          </Button>
        ) :
        null}
    </>
  )
}
