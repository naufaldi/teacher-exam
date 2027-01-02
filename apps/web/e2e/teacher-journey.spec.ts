import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import type { Locator, Page } from "playwright"
import { eventually, type Spec, visible } from "./harness"

const QUESTION_COUNT = 6
const GENERATED = /kisah \d+/
const EDITED = "Siapa yang membaca buku di teras rumah?"

const button = (scope: Page | Locator, name: RegExp) => scope.getByRole("button", { name })
const click = async (scope: Page | Locator, name: RegExp) => (await visible(button(scope, name))).click()
const navigate = (page: Page, name: RegExp) => page.getByRole("navigation").getByRole("link", { name }).click()

async function choose(page: Page, field: RegExp, option: RegExp): Promise<void> {
  await (await visible(page.getByRole("combobox", { name: field }))).click()
  const choice = await visible(page.getByRole("option", { name: option }))
  if ((await choice.getAttribute("aria-selected")) !== "true") await choice.click()
  await page.keyboard.press("Escape")
}

async function examStatus(page: Page): Promise<string | undefined> {
  const exams = (await (await page.request.get("/api/exams")).json()) as Array<{ status: string }>
  return exams[0]?.status
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/")
  await click(page, /guru dev/i)
  await page.waitForURL(/\/dashboard/)
  await visible(page.getByRole("navigation"))
  await visible(page.getByRole("heading", { level: 1 }))
}

async function generate(page: Page): Promise<void> {
  await navigate(page, /generate/i)
  await choose(page, /^kelas/i, /^(kelas )?5\b/i)
  await choose(page, /mata pelajaran/i, /bahasa indonesia/i)
  await choose(page, /topik/i, /^bab/i)
  await (await visible(page.getByRole("radio", { name: /^uts/i }))).press("Space")
  await page.getByLabel(/jumlah soal/i).fill(String(QUESTION_COUNT))
  await click(page, /^buat\b.*soal/i)
  await page.waitForURL(/\/review/, { timeout: 60_000 })
}

async function review(page: Page): Promise<void> {
  await eventually(async () => assert.equal(await page.getByText(GENERATED).count(), QUESTION_COUNT))
  assert.equal(await examStatus(page), "draft")

  await click(page, /^edit.*soal/i)
  const dialog = await visible(page.getByRole("dialog"))
  await dialog.getByLabel(/teks soal/i).fill(EDITED)
  await click(dialog, /^simpan/i)
  await dialog.waitFor({ state: "hidden" })
  await visible(page.getByText(EDITED))
}

async function finalize(page: Page): Promise<void> {
  await click(page, /tanggal ujian/i)
  await page.getByRole("grid").getByRole("button", { name: /\b15\b/ }).click()
  await button(page, /^finalisasi/i).press("Enter")
  await page.waitForURL(/\/preview/)
  assert.equal(await examStatus(page), "final")
  await visible(page.getByText(EDITED))
}

async function exportPdf(page: Page): Promise<void> {
  await click(page, /^unduh/i)
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    click(page.getByRole("dialog"), /^unduh pdf/i)
  ])
  assert.match(download.suggestedFilename(), /\.pdf$/i)
  const bytes = await readFile(await download.path())
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-")
}

async function discuss(page: Page): Promise<void> {
  await page.getByRole("tab", { name: /pembahasan/i }).click()
  await click(page, /(generate|buat) pembahasan/i)
  await visible(button(page, /edit pembahasan/i))
  for (const n of [1, QUESTION_COUNT]) await visible(page.getByRole("heading", { name: `Pembahasan soal ${n}` }))
}

async function share(page: Page): Promise<string> {
  await navigate(page, /riwayat/i)
  await click(page, /bagikan/i)
  const link = await visible(page.getByRole("dialog").getByText(/https?:\/\/\S+\/share\/[\w-]+/))
  return (await link.innerText()).trim()
}

async function openShared(visitor: Page, url: string): Promise<void> {
  assert.equal((await visitor.request.get("/api/me")).status(), 401)
  await visitor.goto(url)
  await visible(visitor.getByText(EDITED))
  await visible(visitor.getByText(GENERATED))
  assert.equal(await button(visitor, /^keluar$/i).count(), 0)
}

const journey: Spec = async ({ aiCalls, newPage, step }) => {
  const teacher = await newPage("teacher")
  await step("sign in with dev login", () => signIn(teacher))
  await step("generate a sheet with the fake AI", async () => {
    await generate(teacher)
    assert.deepEqual(aiCalls, [{ kind: "questions", stream: false, count: QUESTION_COUNT }])
  })
  await step("review and edit a question", () => review(teacher))
  await step("finalize the sheet", () => finalize(teacher))
  await step("download the PDF export", () => exportPdf(teacher))
  await step("generate streamed pembahasan", async () => {
    await discuss(teacher)
    assert.deepEqual(aiCalls.at(-1), { kind: "discussion", stream: true, count: QUESTION_COUNT })
  })
  await step("open the public share page signed out", async () => {
    await openShared(await newPage("visitor"), await share(teacher))
  })
}

export default journey
