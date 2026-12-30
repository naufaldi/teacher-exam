// Regenerates favicon PNG/ICO variants and the 1200x630 OG image from
// public/favicon.svg using headless Chromium (override with CHROMIUM_BIN).
// Run: node scripts/generate-brand-assets.mjs (from apps/web)
import { Buffer } from "node:buffer"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const publicRoot = path.join(webRoot, "public")
const faviconUrl = pathToFileURL(path.join(publicRoot, "favicon.svg")).href
const font400 = pathToFileURL(path.join(webRoot, "src/fonts/plus-jakarta-sans-latin-400-normal.woff2")).href
const font700 = pathToFileURL(path.join(webRoot, "src/fonts/plus-jakarta-sans-latin-700-normal.woff2")).href
const chromium = process.env["CHROMIUM_BIN"] ?? "chromium"
const tmp = mkdtempSync(path.join(tmpdir(), "brand-assets-"))

function screenshot(html, out, width, height, transparent = false) {
  const page = path.join(tmp, `${path.basename(out)}.html`)
  writeFileSync(page, html)
  const args = [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--window-size=${width},${height}`,
    ...(transparent ? ["--default-background-color=00000000"] : []),
    `--screenshot=${out}`,
    pathToFileURL(page).href
  ]
  execFileSync(chromium, args, { stdio: "ignore" })
}

function iconPage(size, background) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;height:100%;${background ? `background:${background};` : ""}}
    body{display:flex;align-items:center;justify-content:center}
    img{display:block}
  </style></head><body><img src="${faviconUrl}" width="${size}" height="${size}" alt=""></body></html>`
}

// Transparent browser favicons (16/32/48 feed the .ico below).
for (const size of [16, 32, 48]) {
  screenshot(iconPage(size, null), path.join(tmp, `favicon-${size}.png`), size, size, true)
}
writeFileSync(path.join(publicRoot, "favicon-32x32.png"), readFileSync(path.join(tmp, "favicon-32.png")))

// Opaque home-screen icons on the kertas paper background.
screenshot(iconPage(132, "#FBF7F1"), path.join(publicRoot, "apple-touch-icon.png"), 180, 180)
screenshot(iconPage(130, "#FBF7F1"), path.join(publicRoot, "android-chrome-192x192.png"), 192, 192)
screenshot(iconPage(348, "#FBF7F1"), path.join(publicRoot, "android-chrome-512x512.png"), 512, 512)

// Multi-size .ico embedding the PNG renders.
function ico(sizes) {
  const payloads = sizes.map((size) => readFileSync(path.join(tmp, `favicon-${size}.png`)))
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  sizes.forEach((size, i) => {
    const at = 6 + i * 16
    header[at] = size >= 256 ? 0 : size
    header[at + 1] = size >= 256 ? 0 : size
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(payloads[i].length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += payloads[i].length
  })
  return Buffer.concat([header, ...payloads])
}
writeFileSync(path.join(publicRoot, "favicon.ico"), ico([16, 32, 48]))

const ogHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face{font-family:"Plus Jakarta Sans";font-style:normal;font-weight:400;src:url("${font400}") format("woff2")}
  @font-face{font-family:"Plus Jakarta Sans";font-style:normal;font-weight:700;src:url("${font700}") format("woff2")}
  html,body{margin:0;height:100%;overflow:hidden}
  body{font-family:"Plus Jakarta Sans",sans-serif;background:#FBF7F1;color:#1A1410}
  .share{display:flex;height:630px}
  .left{width:640px;flex:none;display:flex;flex-direction:column;padding:52px 0 44px 84px;box-sizing:border-box}
  .brand{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:700;letter-spacing:-0.01em}
  .brand .red{color:#B42318}
  .chip{align-self:flex-start;background:#FEF2F0;color:#901C13;border-radius:999px;padding:8px 16px;font-size:15px;font-weight:700;letter-spacing:0.14em;margin-top:40px}
  h1{font-size:68px;line-height:1.05;font-weight:700;letter-spacing:-0.02em;margin:22px 0 16px}
  h1 .red{color:#B42318}
  .sub{font-size:25px;line-height:1.45;color:#3D372C;width:500px;margin:0}
  .trust{margin-top:auto;font-size:17px;font-weight:700;letter-spacing:0.08em;color:#7A6E57}
  .right{flex:1;position:relative;background-image:radial-gradient(circle,rgba(122,110,87,0.20) 1.6px,transparent 1.7px);background-size:28px 28px}
  .paper{position:absolute;right:64px;top:96px;width:392px;box-sizing:border-box;transform:rotate(-1.5deg);background:#FFFFFF;border:1.5px solid #D3C8B1;border-radius:10px;box-shadow:0 24px 48px rgba(26,20,16,0.14);padding:30px 34px 26px;font-family:Georgia,"Times New Roman",serif}
  .kop{text-align:center;border-bottom:1.5px solid #D3C8B1;padding-bottom:16px}
  .kop .title{font-size:21px;font-weight:700;letter-spacing:0.06em}
  .kop .meta{font-size:16px;color:#5A5141;margin-top:5px}
  .fields{font-family:ui-monospace,Menlo,monospace;font-size:13px;color:#7A6E57;margin-top:16px}
  .fields .row{display:flex;gap:8px;margin-top:7px}
  .fields .line{flex:1;border-bottom:1.5px dotted #D3C8B1}
  .question{font-size:17px;line-height:1.45;margin:20px 0 0}
  .choices{font-size:16.5px;line-height:1.5;margin-top:10px}
  .choices div{margin-top:3px}
  .choices .marked{display:inline-block;background:#FEF7E4;border-radius:4px;padding:2px 8px;margin-left:-8px}
  .foot{display:flex;justify-content:space-between;border-top:1.5px solid #E6DECE;margin-top:20px;padding-top:12px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;color:#7A6E57}
  .stamp{position:absolute;top:58px;right:150px;transform:rotate(10deg);border:3px solid rgba(180,35,24,0.72);color:rgba(180,35,24,0.88);background:rgba(255,255,255,0.65);border-radius:999px;padding:6px 13px;font-size:14px;font-weight:700;letter-spacing:0.12em}
</style></head><body>
  <div class="share">
    <section class="left">
      <div class="brand"><img src="${faviconUrl}" width="54" height="54" alt="">Ujian <span class="red">Sekolah</span></div>
      <span class="chip">KURIKULUM MERDEKA · SD</span>
      <h1>Buat Soal Ujian<br>Sekolah<br><span class="red">dengan Mudah</span></h1>
      <p class="sub">Susun, ekspor, dan cetak lembar ujian rapi dalam hitungan menit — tanpa pusing format.</p>
      <p class="trust">LEMBAR UJIAN SIAP CETAK · A4</p>
    </section>
    <section class="right">
      <div class="stamp">LULUS KURIKULUM</div>
      <article class="paper">
        <div class="kop">
          <div class="title">ULANGAN HARIAN</div>
          <div class="meta">Bahasa Indonesia · Kelas 6 · Semester Ganjil</div>
        </div>
        <div class="fields">
          <div class="row"><span>Nama :</span><span class="line"></span><span>Kelas :</span><span class="line"></span></div>
          <div class="row"><span>Hari/Tanggal :</span><span class="line"></span></div>
        </div>
        <p class="question"><b>1.</b> Ide pokok dalam sebuah paragraf disebut juga…</p>
        <div class="choices">
          <div>a.&nbsp;&nbsp;kalimat penjelas</div>
          <div class="marked">b.&nbsp;&nbsp;gagasan utama</div>
          <div>c.&nbsp;&nbsp;kalimat tanya</div>
          <div>d.&nbsp;&nbsp;kalimat seru</div>
        </div>
        <div class="foot"><span>A4 · 1 dari 4</span><span>Kop Sekolah</span></div>
      </article>
    </section>
  </div>
</body></html>`
screenshot(ogHtml, path.join(publicRoot, "og.png"), 1200, 630)

process.stdout.write(`brand assets regenerated in ${publicRoot}\n`)
