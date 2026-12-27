import { importLegacyExport } from "./import-legacy-export"

const exportPath = process.argv[2]
const databaseUrl = process.env["DATABASE_URL"]
if (exportPath === undefined || databaseUrl === undefined || databaseUrl.length === 0) {
  console.error("usage: DATABASE_URL=file:/data/teacher-exam.sqlite db:import-legacy <legacy-export.jsonl>")
  process.exit(2)
}

const report = await importLegacyExport(exportPath, databaseUrl)
for (const [table, count] of Object.entries(report.counts).sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`${table}\t${count}`)
}
console.log(`legacy import ok -> ${report.target}`)
