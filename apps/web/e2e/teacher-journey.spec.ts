import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import type { Locator, Page } from "playwright"
import { eventually, type Spec, visible } from "./harness"

const QUESTION_COUNT = 6
const GENERATED = /kisah \d+/
const EDITED = "Siapa yang membaca buku di teras rumah?"

type Role = Parameters<Page["getByRole"]>[0]

/** Matches a control by accessible name across the roles it may be rendered with. */
function control(scope: Page | Locator, name: RegExp, roles: Array<Role> = ["button", "link", "menuitem"]): Locator {
  return roles.map((role) => scope.getByRole(role, { name })).reduce((all, next) => all.or(next))
}

async function click(scope: Page | Locator, name: RegExp, roles?: Array<Role>): Promise<void> {
  await (await visible(control(scope, name, roles))).click()
}

async function choose(page: Page, field: RegExp, option: RegExp): Promise<void> {
  const select = await visible(page.getByRole("combobox", { name: field }))
  await select.click()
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
  await click(page, /guru dev|dev login/i)
  await page.waitForURL(/\/dashboard/)
  await visible(page.getByRole("heading", { level: 1 }))
}

async function generate(page: Page): Promise<void> {
  await click(page.getByRole("navigation"), /generate|buat/i)
  await choose(page, /kelas/i, /^(kelas )?5\b/i)
  await choose(page, /mata pelajaran|mapel/i, /bahasa indonesia/i)
  await choose(page, /topik|materi|bab/i, /^bab/i)
  await (await visible(control(page, /^(uts|sumatif tengah)/i, ["radio", "button", "tab"]))).press("Space")
  await page.getByLabel(/jumlah soal/i).fill(String(QUESTION_COUNT))
  await click(page, /^(buat|generate)\b.*soal/i, ["button"])
  await page.waitForURL(/\/review/, { timeout: 60_000 })
}

async function review(page: Page): Promise<void> {
  await visible(page.getByText(GENERATED))
  await eventually(async () => assert.equal(await page.getByText(GENERATED).count(), QUESTION_COUNT))
  assert.equal(await examStatus(page), "draft")

  await click(page, /^(edit|ubah|sunting).*soal/i, ["button"])
  const dialog = await visible(page.getByRole("dialog"))
  await dialog.getByLabel(/teks soal|pertanyaan/i).fill(EDITED)
  await click(dialog, /^simpan/i, ["button"])
  await visible(page.getByText(EDITED))

  const acceptAll = control(page, /terima semua/i, ["button"]).and(page.locator(":enabled"))
  if (await acceptAll.first().isVisible()) await acceptAll.first().click()
}

async function pickExamDate(page: Page): Promise<void> {
  const picker = page.getByRole("button", { name: /tanggal/i })
  if (!(await picker.isVisible())) return
  await picker.click()
  await page.getByRole("grid").getByRole("button", { name: /\b15\b/ }).click()
}

async function finalize(page: Page): Promise<void> {
  await pickExamDate(page)
  const action = await visible(control(page, /final|preview lembar|pratinjau lembar/i, ["button"]))
  await eventually(async () => assert.ok(await action.isEnabled(), "finalize action is enabled"))
  await action.press("Enter")
  const confirm = control(page.getByRole("dialog").or(page.getByRole("alertdialog")), /final|^ya|lanjut|konfirmasi/i, [
    "button"
  ]).first()
  await eventually(async () => {
    if (await confirm.isVisible()) await confirm.click()
    assert.match(page.url(), /\/preview/)
  })
  assert.equal(await examStatus(page), "final")
  await visible(page.getByText(EDITED))
}

async function exportPdf(page: Page): Promise<void> {
  const downloading = page.waitForEvent("download", { timeout: 60_000 })
  downloading.catch(() => undefined)
  await click(page, /^(unduh|ekspor|export|download)/i, ["button"])
  const format = await visible(control(page, /^(unduh )?pdf/i, ["menuitem", "button", "radio", "tab", "option"]))
  const needsConfirm = ["radio", "tab", "option"].includes((await format.getAttribute("role")) ?? "")
  await format.click()
  if (needsConfirm) await click(page.getByRole("dialog").or(page.getByRole("menu")), /^unduh/i, ["button"])
  const download = await downloading
  assert.match(download.suggestedFilename(), /\.pdf$/i)
  const bytes = await readFile(await download.path())
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-")
}

async function share(page: Page): Promise<string> {
  await click(page.getByRole("navigation"), /riwayat/i)
  await click(page, /bagikan|share/i)
  const dialog = await visible(page.getByRole("dialog"))
  return eventually(async () => {
    const values = await dialog.locator("input").evaluateAll((inputs) =>
      inputs.map((i) => (i as HTMLInputElement).value)
    )
    const link = /https?:\/\/\S+?\/share\/[\w-]+/.exec([await dialog.innerText(), ...values].join(" "))
    assert.ok(link, "share dialog shows a public link")
    return link[0]
  })
}

async function openShared(visitor: Page, url: string): Promise<void> {
  assert.equal((await visitor.request.get("/api/me")).status(), 401)
  await visitor.goto(url)
  await visible(visitor.getByText(EDITED))
  await visible(visitor.getByText(GENERATED))
  assert.equal(await control(visitor, /^keluar$/i).count(), 0)
}

const journey: Spec = async ({ aiCalls, newPage, step }) => {
  const teacher = await newPage("teacher")
  await step("sign in with dev login", () => signIn(teacher))
  await step("generate a sheet with the fake AI", async () => {
    await generate(teacher)
    assert.ok(aiCalls.length > 0, "generation reached the fake AI")
  })
  await step("review and edit a question", () => review(teacher))
  await step("finalize the sheet", () => finalize(teacher))
  await step("download the PDF export", () => exportPdf(teacher))
  await step("open the public share page signed out", async () => {
    await openShared(await newPage("visitor"), await share(teacher))
  })
}

export default journey
