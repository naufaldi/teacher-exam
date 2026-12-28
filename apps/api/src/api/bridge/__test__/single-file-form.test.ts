import { describe, expect, it } from "vitest"
import { formBoundary, readSingleFileForm } from "../single-file-form"

const BOUNDARY = "----WebKitFormBoundaryAbC123"
const CONTENT_TYPE = `multipart/form-data; boundary=${BOUNDARY}`

type Shape = {
  readonly filename?: string
  readonly type?: string
  readonly content?: string | Buffer
  readonly ending?: string
}

function browserBody(
  { content = "%PDF-1.4 isi", ending = "--\r\n", filename = "materi.pdf", type = "application/pdf" }: Shape = {}
): Buffer {
  return Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`
    ),
    Buffer.from(content as string),
    Buffer.from(`\r\n--${BOUNDARY}${ending}`)
  ])
}

function nativeFile(body: Buffer): Promise<File> {
  return new Response(new Uint8Array(body), { headers: { "content-type": CONTENT_TYPE } })
    .formData()
    .then((form) => form.get("file") as File)
}

describe("formBoundary", () => {
  it("reads the boundary browsers send", () => {
    expect(formBoundary(CONTENT_TYPE)).toBe(BOUNDARY)
  })

  it.each([
    null,
    "",
    "application/pdf",
    "multipart/form-data",
    "multipart/form-data; boundary=",
    "multipart/form-data; boundary=\"quoted\"",
    "multipart/form-data; boundary=a; charset=utf-8",
    `multipart/form-data; boundary=${"a".repeat(26)}`,
    `multipart/form-data; boundary=${"a".repeat(71)}`
  ])("leaves %j to the native parser", (contentType) => {
    expect(formBoundary(contentType)).toBeNull()
  })
})

describe("readSingleFileForm", () => {
  it("returns the PDF as a view of the request buffer instead of a copy", () => {
    const body = browserBody({ content: "%PDF-1.4 isi" })
    const file = readSingleFileForm(body, BOUNDARY)

    expect(file?.name).toBe("materi.pdf")
    expect(file?.type).toBe("application/pdf")
    expect(file?.content.toString()).toBe("%PDF-1.4 isi")
    expect(file?.content.buffer).toBe(body.buffer)
  })

  it.each<[string, Shape]>([
    ["a plain name", {}],
    ["a UTF-8 name", { filename: "Materi Énergi 数学 📘.pdf" }],
    ["spaces and symbols", { filename: "Bab 1; pecahan (revisi) 'final'.pdf" }],
    ["a percent sign that is not an escape", { filename: "Nilai 100% a%20b.pdf" }],
    ["an empty file", { content: "" }],
    ["no line break after the closing boundary", { ending: "--" }],
    ["content with line breaks and dashes", { content: "\r\n--\r\n----WebKit\r\n\r\n" }],
    ["binary content", { content: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x0d, 0x0a, 0x80]) }],
    ["another media type", { filename: "catatan.txt", type: "text/plain" }]
  ])("agrees with the native parser on %s", async (_label, shape) => {
    const body = browserBody(shape)
    const file = readSingleFileForm(body, BOUNDARY)
    const native = await nativeFile(body)

    expect(file).not.toBeNull()
    expect({ name: file?.name, type: file?.type }).toEqual({ name: native.name, type: native.type })
    expect(file?.content.equals(Buffer.from(await native.arrayBuffer()))).toBe(true)
  })

  it.each<[string, Buffer]>([
    ["percent escapes in the name", browserBody({ filename: "a%22b.pdf" })],
    ["a byte order mark in the name", browserBody({ filename: "\uFEFFa.pdf" })],
    ["an empty name", browserBody({ filename: "" })],
    ["a backslash in the name", browserBody({ filename: "a\\b.pdf" })],
    ["media type parameters", browserBody({ type: "application/pdf; x=1" })],
    ["a truncated body", browserBody().subarray(0, 180)],
    ["no closing marker", browserBody({ ending: "" })],
    ["bytes after the closing boundary", browserBody({ ending: "--\r\nlebih" })],
    [
      "a second part",
      browserBody({ ending: "\r\nContent-Disposition: form-data; name=\"x\"\r\n\r\n1\r\n--" + BOUNDARY + "--\r\n" })
    ],
    ["the boundary after a bare line feed in the content", browserBody({ content: `%PDF-1.4\n--${BOUNDARY}--\r\n` })],
    ["the boundary in the middle of a content line", browserBody({ content: `%PDF-1.4 a--${BOUNDARY}lanjut` })],
    ["the boundary without its dashes in the content", browserBody({ content: `%PDF-1.4 a${BOUNDARY}b` })],
    ["the boundary in the filename", browserBody({ filename: `--${BOUNDARY}.pdf` })],
    ["a different field name", Buffer.from(browserBody().toString().replace("name=\"file\"", "name=\"lain\""))],
    ["a preamble", Buffer.concat([Buffer.from("halo\r\n"), browserBody()])],
    ["an empty body", Buffer.alloc(0)]
  ])("leaves %s to the native parser", (_label, body) => {
    expect(readSingleFileForm(body, BOUNDARY)).toBeNull()
  })

  it("leaves a name that is not valid UTF-8 to the native parser", () => {
    const body = browserBody({ filename: "a?.pdf" })
    body[body.indexOf("?")] = 0xff
    expect(readSingleFileForm(body, BOUNDARY)).toBeNull()
  })
})
