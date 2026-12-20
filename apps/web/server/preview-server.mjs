import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { resolvePreviewOrigin } from "./preview-origin.ts"
import { injectSharePreview, previewSubjectLabel, sharePreviewFromExam } from "./share-preview.ts"

const indexHtml = readFileSync(process.env["INDEX_HTML"] ?? "/srv/index.html", "utf8")
const apiBase = (process.env["API_INTERNAL_URL"] ?? "http://api:3001").replace(/\/$/, "")

const server = createServer((req, res) => {
  const pathOnly = (req.url ?? "/").split("?")[0] ?? "/"
  const match = pathOnly.match(/^\/share\/([A-Za-z0-9_-]+)\/?$/)
  if (!match) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
    res.end("not found")
    return
  }
  const slug = match[1] ?? ""
  const origin = resolvePreviewOrigin({
    publicOrigin: process.env["PUBLIC_WEB_ORIGIN"] ?? process.env["VITE_APP_ORIGIN"]
  })

  void fetch(`${apiBase}/api/public/exams/${slug}`).then(async (response) => {
    if (!response.ok) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      res.end(indexHtml)
      return
    }
    const exam = await response.json()
    const html = injectSharePreview(
      indexHtml,
      sharePreviewFromExam({
        title: typeof exam.title === "string" ? exam.title : "Lembar ujian",
        subjectLabel: previewSubjectLabel(
          typeof exam.subject === "string" ? exam.subject : null,
          typeof exam.subjectLabel === "string" ? exam.subjectLabel : null
        ),
        grade: typeof exam.grade === "number" ? exam.grade : 0,
        origin,
        slug
      })
    )
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(html)
  }).catch(() => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(indexHtml)
  })
})

server.listen(8080, "127.0.0.1")
