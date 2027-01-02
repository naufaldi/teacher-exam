import { readFileSync } from "node:fs"
import { parseBabBlocks } from "../../../curriculum/parse-bab"

export type QueryKind = "direct" | "paraphrase" | "reworded" | "multi" | "mixed"

/** A passage that answers a query: found when any of its anchor phrases is retrieved. */
export interface Target {
  readonly bab: number
  readonly anchors: ReadonlyArray<string>
}

export interface LabelledQuery {
  readonly doc: string
  readonly kind: QueryKind
  readonly topics: ReadonlyArray<string>
  readonly targets: ReadonlyArray<Target>
}

export interface PdfPage {
  readonly page: number
  readonly text: string
}

export const normalize = (text: string): string => text.replace(/\s+/g, " ").toLowerCase()

export const readBook = (doc: string): string =>
  readFileSync(new URL(`../../../curriculum/md/${doc}.md`, import.meta.url), "utf8")

const at = (bab: number, ...anchors: Array<string>): Target => ({ bab, anchors })

const T = {
  peristaltik: at(1, "gerakan peristaltik"),
  usus: at(1, "menyerap sari-sari makanan"),
  piring: at(1, "pedoman yang dikeluarkan oleh Kementerian Kesehatan"),
  maag: at(1, "iritasi pada dinding lambung"),
  cepatSaji: at(1, "makanan cepat saji"),
  alveoli: at(2, "kantung-kantung kecil di paru-paru", "terjadi di paru-paru bagian alveoli"),
  diafragma: at(2, "otot yang terletak di bawah paru-paru", "otot diafragma berkontraksi"),
  tbc: at(2, "Mycobacterium"),
  asma: at(2, "Penderita asma"),
  etis: at(3, "Trias Van Deventer", "Politik etis muncul"),
  hatta: at(3, "Bapak Koperasi Indonesia", "lahir di Bukittinggi"),
  djuanda: at(3, "mencetuskan Deklarasi Djuanda"),
  puskesmas: at(3, "Puskesmas adalah fasilitas kesehatan"),
  bugis: at(4, "Tradisi pindah rumah"),
  plaosan: at(4, "Candi Plaosan"),
  subak: at(4, "Subak merupakan"),
  fosil: at(5, "Energi fosil adalah"),
  surya: at(5, "Tenaga Surya (PLTS)", "panel surya"),
  angin: at(5, "memutar kincir angin"),
  panasBumi: at(5, "Tenaga Panas Bumi"),
  zona: at(6, "3 zona waktu"),
  musim: at(6, "musim panas di belahan Bumi Selatan", "kemiringan garis sumbu"),
  planet: at(6, "dikategorikan sebagai planet dalam"),
  komet: at(6, "bola salju yang kotor"),
  meteor: at(6, "disebut meteorit"),
  gps: at(6, "Satelit navigasi"),

  klorofil: at(1, "bernama klorofil"),
  lampu: at(1, "mengubah energi listrik menjadi energi cahaya"),
  gesek: at(2, "Gaya gesek adalah"),
  magnet: at(2, "Magnet memiliki dua kutub", "Ujung magnet disebut"),
  gravitasi: at(2, "disebut gaya gravitasi"),
  tematik: at(3, "Peta tematik menampilkan"),
  lempeng: at(3, "Lempeng tektonik adalah", "macam pergerakan lempeng tektonik"),
  iklim: at(4, "Pengertian iklim adalah"),
  rumahKaca: at(4, "Efek rumah kaca terjadi"),
  kutub: at(4, "mencairnya es di kutub"),
  fauna: at(5, "wilayah barat (asiatis)"),
  nonhayati: at(5, "dikenal sebagai sumber daya alam nonhayati"),
  interaksi: at(6, "syarat terjadinya interaksi sosial"),
  sasi: at(7, "Tradisi sasi merupakan"),
  bebie: at(7, "Bebie merupakan"),
  jejak: at(8, "Jejak karbon adalah"),
  daurUlang: at(8, "upaya mendaur ulang"),

  desimal: at(1, "menempati tempat persepuluhan"),
  kesamaan: at(2, "disebut kesamaan rasio"),
  satuan: at(2, "Rasio satuan adalah"),
  bagian: at(2, "Contoh dari rasio bagian terhadap keseluruhan"),
  spasial: at(3, "arsitek membuat gambar tampak"),
  petak: at(3, "terletak pada petak C2"),
  peluang: at(4, "Peluang adalah perhitungan"),
  adil: at(4, "Permainan kurang adil adalah"),
  roda: at(4, "bermain roda putar")
}

const P = {
  kelelawar: at(1, "Pendengaran sonar"),
  lidah: at(1, "Kasar dan Penuh Tonjolan Kecil"),
  keluarga: at(2, "asal-usul keluargamu"),
  bayi: at(3, "Bayi (0-2 tahun)"),
  norma: at(3, "norma itu aturan baik"),
  pupa: at(4, "Ada tahap pupa"),
  kecambah: at(4, "biji akan berkecambah"),
  primer: at(5, "kebutuhan utama atau pokok"),
  keinginan: at(5, "Keinginan adalah hal yang menyenangkan"),
  prioritas: at(5, "membuat skala prioritas, yaitu"),
  kimia: at(6, "Itu contoh energi kimia"),
  elastis: at(6, "energi elastis tersimpan"),
  nuklir: at(6, "reaksi nuklir"),
  timur: at(7, "Matahari terbit di arah timur"),
  denah: at(7, "Denah adalah gambar sederhana"),
  buatan: at(7, "disebut kenampakan buatan"),
  newton: at(8, "Zat non-Newtonian dapat berubah"),
  partikel: at(8, "Ketika benda dipanaskan, partikel"),

  hukum: at(1, "sumber dari segala sumber hukum"),
  sila: at(1, "menjiwai dari keempat nilai sila"),
  surat: at(1, "buatlah surat yang ditujukan"),
  hakAnak: at(3, "memenuhi hak anak"),
  mufakat: at(4, "Musyawarah bertujuan untuk mencapai mufakat"),
  pendapat: at(4, "mengemukakan pendapat dalam musyawarah"),
  stereo: at(5, "disebut sebagai sikap stereotipe"),
  etno: at(5, "etnosentrisme, yaitu"),
  provinsi: at(6, "NKRI terdiri atas 38 provinsi"),
  khusus: at(6, "Apa yang dimaksud dengan otonomi khusus"),
  otonomi: at(6, "Otonomi daerah merupakan"),
  gubernur: at(6, "dilantik oleh presiden"),
  dpd: at(6, "empat orang perwakilan"),
  forkopimda: at(6, "Forum Koordinasi Pimpinan di Daerah"),
  royong: at(7, "Gotong royong merupakan nilai luhur"),
  sambatan: at(7, "namanya sambatan")
}

function queries(
  doc: string,
  kind: QueryKind,
  rows: ReadonlyArray<readonly [string | Array<string>, ...Array<Target>]>
) {
  return rows.map(([topics, ...targets]): LabelledQuery => ({
    doc,
    kind,
    topics: typeof topics === "string" ? [topics] : topics,
    targets
  }))
}

export const CORPUS_QUERIES: ReadonlyArray<LabelledQuery> = [
  ...queries("ipas-kelas-6", "direct", [
    ["Gerakan peristaltik", T.peristaltik],
    ["Penyakit maag", T.maag],
    ["Fungsi alveoli", T.alveoli],
    ["Tuberkulosis", T.tbc],
    ["Politik Etis", T.etis],
    ["Deklarasi Djuanda", T.djuanda],
    ["Tradisi mappalette bola", T.bugis],
    ["Energi fosil", T.fosil],
    ["Pembagian zona waktu di Indonesia", T.zona],
    ["Planet dalam dan planet luar", T.planet],
    ["Komet", T.komet]
  ]),
  ...queries("ipas-kelas-6", "paraphrase", [
    ["Penyerapan nutrisi dalam tubuh", T.usus],
    ["Pedoman gizi seimbang dari Kemenkes", T.piring],
    ["Bahaya junk food bagi anak", T.cepatSaji],
    ["Proses menghirup dan menghembuskan udara", T.diafragma],
    ["Penyakit TBC", T.tbc],
    ["Politik balas budi Belanda", T.etis],
    ["Riwayat hidup wakil presiden pertama", T.hatta],
    ["Kebiasaan warga mengangkat rumah bersama-sama", T.bugis],
    ["Kerukunan antarumat beragama pada masa kerajaan", T.plaosan],
    ["Pengairan sawah di Bali", T.subak],
    ["Listrik dari sinar matahari", T.surya],
    ["Energi geotermal", T.panasBumi],
    ["Bintang jatuh", T.meteor],
    ["Cara kerja GPS", T.gps],
    ["Penyebab empat musim", T.musim]
  ]),
  ...queries("ipas-kelas-6", "reworded", [
    ["Imunisasi", at(2, "Vaksin melatih sistem kekebalan")],
    ["Sakit lambung", T.maag],
    ["Biografi proklamator", T.hatta],
    ["Bintang berekor", T.komet],
    ["WIB dan WIT", T.zona]
  ]),
  ...queries("ipas-kelas-6", "multi", [
    [["Energi fosil", "Komet"], T.fosil, T.komet],
    [["Asma", "Mohammad Hatta", "Satelit navigasi"], T.asma, T.hatta, T.gps],
    [["Energi terbarukan panel surya dan kincir angin", "Puskesmas"], T.surya, T.angin, T.puskesmas],
    ["Politik Etis, Subak, meteorit", T.etis, T.subak, T.meteor]
  ]),
  ...queries("ipas-kelas-6", "mixed", [
    [["Bab 1: Makanan Bergizi untuk Kesehatan Pencernaanmu", "Satelit navigasi"], T.gps],
    [["Bab 6: Mengembara di Jagat Raya", "Fungsi diafragma"], T.diafragma]
  ]),

  ...queries("ipas-kelas-4", "direct", [
    ["Klorofil", T.klorofil],
    ["Kutub magnet", T.magnet],
    ["Gaya gravitasi", T.gravitasi],
    ["Peta tematik", T.tematik],
    ["Lempeng tektonik", T.lempeng],
    ["Efek rumah kaca", T.rumahKaca],
    ["Sumber daya alam nonhayati", T.nonhayati],
    ["Tradisi Sasi", T.sasi],
    ["Jejak karbon", T.jejak]
  ]),
  ...queries("ipas-kelas-4", "paraphrase", [
    ["Zat hijau daun", T.klorofil],
    ["Perubahan energi pada lampu", T.lampu],
    ["Mengapa benda melambat di permukaan kasar", T.gesek],
    ["Mengapa apel jatuh ke tanah", T.gravitasi],
    ["Penyebab gempa bumi", T.lempeng],
    ["Perbedaan cuaca dan iklim", T.iklim],
    ["Akibat naiknya suhu bumi", T.kutub],
    ["Persebaran hewan di Indonesia", T.fauna],
    ["Larangan adat mengambil hasil alam", T.sasi],
    ["Kerja bakti menanam padi", T.bebie],
    ["Mengolah sampah menjadi barang baru", T.daurUlang]
  ]),
  ...queries("ipas-kelas-4", "reworded", [
    ["Global warming", at(4, "global warming")],
    ["Daya tarik bumi", T.gravitasi],
    ["Recycling", T.daurUlang],
    ["Carbon footprint", T.jejak]
  ]),
  ...queries("ipas-kelas-4", "multi", [
    [["Gaya gesek dan gaya magnet", "Tradisi Bebie"], T.gesek, T.magnet, T.bebie],
    [["Efek rumah kaca", "Peta tematik", "Klorofil"], T.rumahKaca, T.tematik, T.klorofil],
    [["Jejak karbon", "Syarat interaksi sosial"], T.jejak, T.interaksi]
  ]),
  ...queries("ipas-kelas-4", "mixed", [
    [["Bab 2: Gaya di Sekitar Kita", "Tradisi Sasi"], T.sasi],
    [["Bab 4: Iklim dan Perubahannya", "Kutub magnet"], T.magnet]
  ]),

  ...queries("matematika-kelas-6", "direct", [
    ["Nilai tempat bilangan desimal", T.desimal],
    ["Kesamaan rasio", T.kesamaan],
    ["Rasio satuan", T.satuan],
    ["Rasio bagian terhadap keseluruhan", T.bagian],
    ["Visualisasi spasial", T.spasial],
    ["Pengertian peluang", T.peluang],
    ["Permainan adil dan kurang adil", T.adil]
  ]),
  ...queries("matematika-kelas-6", "paraphrase", [
    ["Perbandingan senilai", T.kesamaan],
    ["Harga per buah", T.satuan],
    ["Gambar bangunan dilihat dari depan dan samping", T.spasial],
    ["Menentukan posisi pada peta berpetak", T.petak],
    ["Kemungkinan terjadinya suatu peristiwa", T.peluang],
    ["Percobaan memutar spinner", T.roda]
  ]),
  ...queries("matematika-kelas-6", "reworded", [
    ["Probabilitas", T.peluang],
    ["Proporsi", T.kesamaan],
    ["Koordinat kartesius sederhana", T.petak]
  ]),
  ...queries("matematika-kelas-6", "multi", [
    [["Rasio satuan", "Permainan kurang adil"], T.satuan, T.adil],
    [["Kesamaan rasio", "Visualisasi spasial", "Peluang"], T.kesamaan, T.spasial, T.peluang]
  ]),
  ...queries("matematika-kelas-6", "mixed", [
    [["Bab 1: Pecahan dan Desimal", "Rasio satuan"], T.satuan]
  ])
]

export const PDF_QUERIES: ReadonlyArray<LabelledQuery> = [
  ...queries("ipas-kelas-3", "direct", [
    ["Bentuk lidah manusia", P.lidah],
    ["Asal-usul keluarga", P.keluarga],
    ["Tahap pupa pada metamorfosis", P.pupa],
    ["Kebutuhan primer", P.primer],
    ["Skala prioritas belanja", P.prioritas],
    ["Energi elastis", P.elastis],
    ["Energi nuklir", P.nuklir],
    ["Pengertian denah", P.denah],
    ["Zat non-Newtonian", P.newton]
  ]),
  ...queries("ipas-kelas-3", "paraphrase", [
    ["Ekolokasi pada hewan malam", P.kelelawar],
    ["Tahapan pertumbuhan manusia sejak lahir", P.bayi],
    ["Aturan sopan santun di rumah", P.norma],
    ["Proses tumbuhnya tanaman dari biji", P.kecambah],
    ["Sandang, pangan, dan papan", P.primer],
    ["Barang yang tidak wajib dibeli", P.keinginan],
    ["Tenaga yang tersimpan dalam baterai", P.kimia],
    ["Tenaga pada ketapel", P.elastis],
    ["Menentukan arah mata angin", P.timur],
    ["Bentang alam hasil karya manusia", P.buatan],
    ["Pengaruh suhu terhadap gerak partikel", P.partikel]
  ]),
  ...queries("ipas-kelas-3", "reworded", [
    ["Kepompong serangga", P.pupa],
    ["Silsilah leluhur", P.keluarga],
    ["Tahap balita", P.bayi],
    ["Tenaga atom", P.nuklir],
    ["Peta sederhana ruangan", P.denah],
    ["Mengutamakan belanja yang mendesak", P.prioritas],
    ["Indra pengecap", P.lidah]
  ]),
  ...queries("ipas-kelas-3", "multi", [
    ["Energi nuklir, kebutuhan primer", P.nuklir, P.primer],
    ["Zat non-Newtonian; denah; metamorfosis pupa", P.newton, P.denah, P.pupa],
    [["Energi elastis dan energi kimia", "Skala prioritas"], P.elastis, P.kimia, P.prioritas],
    ["Kecambah dan kenampakan buatan", P.kecambah, P.buatan]
  ]),

  ...queries("pendidikan-pancasila-kelas-6", "direct", [
    ["Pancasila sebagai sumber hukum", P.hukum],
    ["Pemenuhan hak anak", P.hakAnak],
    ["Musyawarah untuk mufakat", P.mufakat],
    ["Sikap stereotipe", P.stereo],
    ["Etnosentrisme", P.etno],
    ["Otonomi daerah", P.otonomi],
    ["Forkopimda", P.forkopimda],
    ["Pengertian gotong royong", P.royong]
  ]),
  ...queries("pendidikan-pancasila-kelas-6", "paraphrase", [
    ["Hubungan sila Ketuhanan dengan sila lainnya", P.sila],
    ["Menulis surat untuk ayah dan ibu", P.surat],
    ["Bolehkah siswa ikut berpendapat di rapat warga", P.pendapat],
    ["Merasa suku sendiri paling unggul", P.etno],
    ["Jumlah provinsi di Indonesia", P.provinsi],
    ["Keistimewaan Yogyakarta dan Aceh", P.khusus],
    ["Pelantikan kepala daerah", P.gubernur],
    ["Anggota DPD dari setiap provinsi", P.dpd],
    ["Kerja bakti membangun rumah di Jawa", P.sambatan]
  ]),
  ...queries("pendidikan-pancasila-kelas-6", "reworded", [
    ["Prasangka terhadap kelompok lain", P.stereo],
    ["Desentralisasi pemerintahan", P.otonomi],
    ["Kesepakatan bersama lewat rembuk", P.mufakat],
    ["Kerja sama warga", P.royong],
    ["Dasar konstitusi negara", P.hukum],
    ["Kesejahteraan anak-anak", P.hakAnak]
  ]),
  ...queries("pendidikan-pancasila-kelas-6", "multi", [
    ["Otonomi daerah, etnosentrisme", P.otonomi, P.etno],
    ["Gotong royong\nMusyawarah mufakat\nForkopimda", P.royong, P.mufakat, P.forkopimda],
    [["Hak anak", "Sambatan"], P.hakAnak, P.sambatan]
  ])
]

const MODULE: ReadonlyArray<readonly [string, string]> = [
  [
    "Kata Pengantar",
    "Modul ajar ini disusun untuk membantu peserta didik kelas V memahami ekosistem, siklus air, dan cahaya. Guru dapat menyesuaikan kegiatan dengan kondisi sekolah masing-masing."
  ],
  [
    "Petunjuk Penggunaan",
    "Bacalah tujuan pembelajaran sebelum memulai. Kerjakan lembar kerja secara berurutan dan catat hasil pengamatan di jurnal belajar."
  ],
  [
    "Tujuan Pembelajaran",
    "Peserta didik mampu menganalisis hubungan antarkomponen ekosistem, menjelaskan peredaran air di bumi, dan mendeskripsikan sifat-sifat cahaya."
  ],
  [
    "Komponen Biotik",
    "Komponen biotik adalah semua makhluk hidup dalam ekosistem, seperti tumbuhan, hewan, jamur, dan bakteri. Komponen abiotik adalah benda tak hidup, misalnya tanah, air, udara, dan sinar matahari."
  ],
  [
    "Tingkatan Organisasi",
    "Satu makhluk hidup disebut individu. Kumpulan individu sejenis disebut populasi. Beberapa populasi yang hidup di tempat yang sama membentuk komunitas."
  ],
  [
    "Produsen",
    "Tumbuhan hijau berperan sebagai produsen karena mampu membuat makanan sendiri melalui fotosintesis. Di laut, peran ini dijalankan oleh fitoplankton."
  ],
  [
    "Konsumen",
    "Konsumen memperoleh energi dengan memakan makhluk lain. Herbivora memakan tumbuhan, karnivora memakan daging, dan omnivora memakan keduanya."
  ],
  [
    "Pengurai",
    "Pengurai atau dekomposer menguraikan bangkai dan daun kering menjadi unsur hara. Contohnya bakteri pembusuk dan jamur."
  ],
  [
    "Rantai Makanan",
    "Rantai makanan adalah peristiwa makan dan dimakan dalam satu urutan. Contohnya padi dimakan tikus, tikus dimakan ular, lalu ular dimakan elang."
  ],
  [
    "Jaring-Jaring Makanan",
    "Beberapa rantai makanan yang saling berhubungan membentuk jaring-jaring makanan. Satu jenis hewan dapat menjadi mangsa bagi beberapa pemangsa."
  ],
  [
    "Piramida Makanan",
    "Piramida makanan menggambarkan jumlah energi pada tiap tingkat trofik. Produsen berada di dasar piramida dengan energi terbesar."
  ],
  [
    "Simbiosis Mutualisme",
    "Simbiosis mutualisme menguntungkan kedua pihak. Lebah memperoleh nektar, sementara bunga terbantu penyerbukannya."
  ],
  [
    "Simbiosis Komensalisme",
    "Pada komensalisme satu pihak untung dan pihak lain tidak dirugikan. Ikan remora menempel pada hiu untuk mendapat sisa makanan."
  ],
  [
    "Simbiosis Parasitisme",
    "Parasitisme merugikan inangnya. Benalu menyerap air dan mineral dari pohon mangga, sedangkan kutu mengisap darah kucing."
  ],
  [
    "Keseimbangan Ekosistem",
    "Perburuan ular secara berlebihan membuat populasi tikus meledak sehingga panen padi gagal. Penebangan hutan juga merusak habitat satwa."
  ],
  [
    "Siklus Air",
    "Siklus hidrologi adalah peredaran air dari bumi ke atmosfer lalu kembali lagi ke bumi. Jumlah air di bumi relatif tetap."
  ],
  [
    "Evaporasi",
    "Evaporasi adalah penguapan air laut, sungai, dan danau akibat panas matahari. Uap air naik ke atmosfer."
  ],
  [
    "Transpirasi",
    "Transpirasi adalah pelepasan uap air dari tumbuhan melalui stomata pada daun. Hutan yang lebat menyumbang banyak uap air."
  ],
  [
    "Kondensasi",
    "Kondensasi terjadi ketika uap air mendingin di ketinggian dan berubah menjadi titik-titik air yang membentuk awan."
  ],
  [
    "Presipitasi",
    "Presipitasi adalah jatuhnya air dari awan ke permukaan bumi dalam bentuk hujan, salju, atau hujan es."
  ],
  [
    "Infiltrasi",
    "Infiltrasi adalah peresapan air hujan ke dalam tanah melalui pori-pori. Air yang meresap mengisi cadangan air tanah."
  ],
  [
    "Menjaga Air Tanah",
    "Lubang biopori dan sumur resapan membantu air hujan masuk ke tanah. Beton dan aspal menghambat peresapan sehingga memicu banjir."
  ],
  [
    "Pencemaran Air",
    "Limbah pabrik, deterjen, dan pupuk kimia mencemari sungai. Air tercemar berbau, keruh, dan dapat menyebabkan diare."
  ],
  [
    "Penjernihan Air",
    "Penyaringan sederhana memakai kerikil, pasir, ijuk, dan arang. Arang aktif menyerap bau dan zat warna."
  ],
  [
    "Hemat Air",
    "Menutup keran saat menggosok gigi, menampung air hujan, dan memakai air bekas cucian sayur untuk menyiram tanaman menghemat air bersih."
  ],
  [
    "Cahaya Merambat Lurus",
    "Cahaya merambat lurus. Buktinya berkas sinar senter hanya terlihat jika lubang pada tiga karton diletakkan segaris."
  ],
  [
    "Cahaya Menembus Benda Bening",
    "Benda bening seperti kaca meneruskan cahaya. Benda gelap seperti kayu menghalangi cahaya sehingga terbentuk bayangan."
  ],
  [
    "Pemantulan Cahaya",
    "Pemantulan atau refleksi terjadi saat cahaya mengenai permukaan licin. Cermin datar menghasilkan bayangan yang sama besar dengan bendanya."
  ],
  [
    "Cermin Cekung dan Cembung",
    "Cermin cekung mengumpulkan cahaya dan dipakai pada lampu mobil. Cermin cembung menyebarkan cahaya dan dipakai sebagai kaca spion."
  ],
  [
    "Pembiasan Cahaya",
    "Pembiasan atau refraksi adalah pembelokan cahaya saat melewati dua medium berbeda. Pensil di dalam gelas berisi air tampak patah."
  ],
  [
    "Penguraian Cahaya",
    "Dispersi menguraikan cahaya putih menjadi warna-warna. Pelangi muncul ketika sinar matahari diuraikan oleh titik air hujan."
  ],
  [
    "Bagian Mata",
    "Kornea melindungi mata, pupil mengatur banyaknya cahaya yang masuk, lensa memfokuskan cahaya, dan retina menangkap bayangan."
  ],
  [
    "Gangguan Penglihatan",
    "Miopi atau rabun jauh dibantu kacamata berlensa cekung. Hipermetropi atau rabun dekat dibantu kacamata berlensa cembung."
  ]
]

const WORKSHEET = [
  "Ayo Mengamati. Amatilah gambar dan lingkungan di sekitarmu bersama teman sebangku. Tuliskan apa yang kamu temukan pada tabel pengamatan.",
  "Ayo Berdiskusi. Diskusikan hasil pengamatanmu dalam kelompok yang terdiri atas empat orang. Setiap anggota kelompok menyampaikan pendapat secara bergantian dan menghargai pendapat teman.",
  "Ayo Mencoba. Siapkan alat dan bahan yang telah dibawa dari rumah. Ikuti langkah kerja dengan tertib dan hati-hati, lalu catat hasilnya.",
  "Refleksi. Apa hal baru yang kamu pelajari hari ini? Bagian mana yang masih sulit kamu pahami? Bagaimana perasaanmu setelah mengikuti kegiatan ini?",
  "Penilaian. Guru menilai keaktifan, kerja sama, dan ketepatan jawaban menggunakan rubrik. Peserta didik yang belum mencapai tujuan mengikuti kegiatan remedial."
]

const M = (page: number): Target => at(page, MODULE[page - 1]![1].slice(0, 40))

export const MODULE_DOC = "modul-ajar-ipas"
export const MODULE_QUERIES: ReadonlyArray<LabelledQuery> = [
  ...queries(MODULE_DOC, "direct", [
    ["Komponen biotik dan abiotik", M(4)],
    ["Rantai makanan di sawah", M(9)],
    ["Simbiosis parasitisme", M(14)],
    ["Proses kondensasi", M(19)],
    ["Pencemaran air sungai", M(23)],
    ["Pembiasan cahaya", M(30)],
    ["Bagian-bagian mata", M(32)]
  ]),
  ...queries(MODULE_DOC, "paraphrase", [
    ["Hewan pemakan tumbuhan dan pemakan daging", M(7)],
    ["Makhluk yang membusukkan sisa organisme", M(8)],
    ["Hubungan yang saling menguntungkan", M(12)],
    ["Dampak perburuan liar", M(15)],
    ["Penguapan dari tumbuhan", M(18)],
    ["Terjadinya hujan", M(20)],
    ["Cara membuat air kotor menjadi jernih", M(24)],
    ["Mengapa muncul pelangi", M(31)],
    ["Kacamata untuk penderita rabun jauh", M(33)],
    ["Fungsi kaca spion kendaraan", M(29)]
  ]),
  ...queries(MODULE_DOC, "reworded", [
    ["Daur hidrologi", M(16)],
    ["Pengembunan", M(19)],
    ["Organisme autotrof", M(6)],
    ["Polusi perairan", M(23)],
    ["Penghematan sumber daya air", M(25)],
    ["Filter air sederhana", M(24)],
    ["Periskop dan pantulan", M(28)]
  ]),
  ...queries(MODULE_DOC, "multi", [
    ["Simbiosis mutualisme, infiltrasi", M(12), M(21)],
    ["Evaporasi, transpirasi, presipitasi, dispersi", M(17), M(18), M(20), M(31)],
    [["Piramida makanan", "Lubang biopori"], M(11), M(22)]
  ])
]

function wrap(line: string, width = 80): Array<string> {
  const lines: Array<string> = []
  let current = ""
  for (const word of line.split(/\s+/)) {
    if (current !== "" && current.length + word.length + 1 > width) {
      lines.push(current)
      current = word
    } else current = current === "" ? word : `${current} ${word}`
  }
  if (current !== "") lines.push(current)
  return lines
}

/** Lays text out like extracted PDF text: hard-wrapped lines, a running header and a page number. */
function paginate(header: string, paragraphs: ReadonlyArray<string>, linesPerPage = 30): Array<PdfPage> {
  const pages: Array<PdfPage> = []
  let lines: Array<string> = []
  const flush = () => {
    const page = pages.length + 1
    pages.push({ page, text: [header, ...lines, String(page)].join("\n") })
    lines = []
  }
  for (const paragraph of paragraphs) {
    const wrapped = wrap(paragraph)
    if (lines.length > 0 && lines.length + wrapped.length > linesPerPage) flush()
    for (const line of wrapped) lines.push(line)
  }
  if (lines.length > 0) flush()
  return pages
}

/** Turns the reading text of a curriculum book into PDF-like pages. */
export function bookAsPdf(doc: string): Array<PdfPage> {
  const paragraphs = parseBabBlocks(readBook(doc)).flatMap((block) => {
    const reading = block.body.split("**Teks bacaan:** |")[1]?.split("**Kosakata kunci:**")[0] ?? block.body
    const joined = reading.replace(/(\p{L})-\n\s*(\p{Ll})/gu, "$1$2").replace(/\*\*/g, "")
    const parts = joined.split(/\n\s*\n/).flatMap((part) => {
      const rows = part.split("\n").map((row) => row.trim()).filter((row) => row !== "")
      return rows.length > 12 ? rows : [rows.join(" ")]
    })
    return [`BAB ${block.bab} ${block.title.toUpperCase()}`, ...parts.filter((part) => part !== "")]
  })
  return paginate(`Bahan Ajar ${doc}`, paragraphs)
}

export function moduleAsPdf(): Array<PdfPage> {
  return MODULE.map(([title, body], index) => ({
    page: index + 1,
    text: [
      "Modul Ajar IPAS Kelas V - Kurikulum Merdeka",
      title,
      ...wrap(body),
      ...WORKSHEET.slice(0, index < 3 ? 1 : 5).flatMap((line) => wrap(line)),
      String(index + 1)
    ].join("\n")
  }))
}
