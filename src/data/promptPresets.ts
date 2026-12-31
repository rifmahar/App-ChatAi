/**
 * Preset prompt siap pakai untuk composer chat.
 *
 * Dua kategori:
 * - 'apk'      : alur Build APK (Capacitor, gradle, keystore, dsb.)
 * - 'kualitas' : audit kode, perbaikan bug, keamanan, refactor, performa, testing
 *
 * Setiap preset memakai struktur Konteks / Tugas / Aturan — plus placeholder [ ... ]
 * yang diisi pengguna sebelum dikirim — sehingga AI langsung paham maksud tanpa
 * bertanya balik.
 *
 * Tambahkan preset baru di sini; panel di PromptPresetPanel.tsx otomatis mengikuti.
 */
import {
  Bell,
  Bug,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  Image,
  KeyRound,
  LayoutDashboard,
  Link2,
  Package,
  Rocket,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  Wand2,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type PromptPresetCategory = 'apk' | 'web' | 'kualitas';

export interface PromptPreset {
  id: string;
  category: PromptPresetCategory;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Prompt lengkap yang dimasukkan ke input chat saat preset dipilih */
  prompt: string;
  /** Jika true, memilih preset ini akan menawarkan modal pembuatan/pemrosesan PRD.md */
  supportsPrd?: boolean;
}

export function isPrdPreset(preset: PromptPreset): boolean {
  return Boolean(preset.supportsPrd || preset.category === 'apk' || preset.category === 'web');
}

export const PROMPT_PRESET_CATEGORIES: Array<{
  id: PromptPresetCategory;
  label: string;
  icon: LucideIcon;
}> = [
  { id: 'apk', label: 'Build APK', icon: Rocket },
  { id: 'web', label: 'Build Web', icon: Globe },
  { id: 'kualitas', label: 'Audit & Perbaikan', icon: SearchCheck },
];

export const PROMPT_PRESETS: PromptPreset[] = [
  // ============ KATEGORI: BUILD APK ============
  {
    id: 'setup-android',
    category: 'apk',
    label: 'Setup Proyek Android',
    description: 'Inisialisasi Capacitor + platform Android, konfigurasi dasar siap build.',
    icon: Rocket,
    prompt: `Ubah proyek web ini menjadi aplikasi Android yang siap di-build menjadi APK.

## Konteks
- Proyek web: Vite + React + TypeScript
- Target: Android 8.0 (API 26) ke atas
- Tool: Capacitor (bukan Cordova)

## Tugas
1. Buat/tinjau capacitor.config.ts dengan appId unik (format com.namaapp.aplikasi) dan appName.
2. Tambahkan skrip npm: add:android, sync:android, open:android, build:apk.
3. Jelaskan langkah inisialisasi platform Android dari nol (perintah terminal secara urut).
4. Pastikan vite.config.ts memakai base path relatif agar aset termuat di WebView.

## Aturan
- Jangan mengubah logika aplikasi yang sudah ada.
- Sertakan perintah terminal yang harus saya jalankan, urut dari atas.
- Sebutkan setiap file yang dimodifikasi beserta alasannya.`,
  },
  {
    id: 'build-release',
    category: 'apk',
    label: 'Build APK Release',
    description: 'Langkah build debug & release, lokasi file APK, dan skrip satu-klik.',
    icon: Package,
    prompt: `Pandu saya mem-build APK release dari proyek Android yang sudah ter-setup.

## Konteks
- Platform Android sudah terpasang (folder android/ ada).
- Build web sudah berhasil.

## Tugas
1. Jelaskan langkah build APK debug dan release (perintah Gradle yang tepat).
2. Tunjukkan lokasi file APK hasil build di struktur folder.
3. Buat skrip npm build:apk:release yang menjalankan build web + sync + gradle assembleRelease sekaligus.
4. Jelaskan cara menginstal APK ke perangkat via ADB untuk pengujian.

## Aturan
- Jika ada langkah yang bergantung pada keystore, tandai dan arahkan ke preset "Signing & Keystore".
- Berikan output berupa checklist langkah yang bisa saya jalankan berurutan.`,
  },
  {
    id: 'splash-icon',
    category: 'apk',
    label: 'Splash Screen & Ikon',
    description: 'Ikon & splash semua resolusi, tanpa layar putih saat cold start.',
    icon: Image,
    prompt: `Tambahkan splash screen dan ikon aplikasi untuk APK Android di semua resolusi.

## Konteks
- Proyek memakai Capacitor + @capacitor/assets.
- Sumber aset: ikon persegi 1024x1024 dan splash 2732x2732.

## Tugas
1. Buat struktur folder aset yang benar (assets/icon.png, assets/splash.png).
2. Konfigurasikan @capacitor/assets untuk menghasilkan ikon & splash semua densitas (mdpi s/d xxxhdpi).
3. Pastikan splash screen menutup layar penuh dengan latar sesuai tema terang/gelap.
4. Tambahkan warna latar splash di styles.xml agar tidak ada layar putih saat cold start.

## Aturan
- Jangan mengubah file di luar folder android/ dan konfigurasi aset.
- Sertakan perintah generate yang harus saya jalankan.`,
  },
  {
    id: 'permissions',
    category: 'apk',
    label: 'Izin Perangkat',
    description: 'Kamera, lokasi, mikrofon, penyimpanan — manifest + runtime permission.',
    icon: ShieldCheck,
    prompt: `Atur izin perangkat Android untuk fitur berikut: kamera, lokasi, mikrofon, dan penyimpanan.

## Konteks
- Target Android 8.0 (API 26) ke atas, dengan perilaku runtime permission Android modern.

## Tugas
1. Tambahkan uses-permission yang tepat di AndroidManifest.xml (hanya yang diperlukan).
2. Tambahkan uses-feature untuk kamera agar APK tidak muncul di perangkat tanpa kamera.
3. Buat helper TS untuk meminta izin runtime (via plugin @capacitor/core) dengan pesan bahasa Indonesia.
4. Tangani kasus izin ditolak permanen dengan arahan ke halaman pengaturan aplikasi.

## Aturan
- Jangan menambahkan izin yang tidak dipakai fitur mana pun.
- Jelaskan alasan setiap izin yang ditambahkan.`,
  },
  {
    id: 'signing',
    category: 'apk',
    label: 'Signing & Keystore',
    description: 'Keystore release aman via keystore.properties, siap unggah ke Play Store.',
    icon: KeyRound,
    prompt: `Konfigurasikan signing release APK agar bisa diunggah ke Play Store / dibagikan.

## Konteks
- Belum ada keystore release; build release masih unsigned.

## Tugas
1. Buat panduan generate keystore dengan keytool (nama alias, masa berlaku, penyimpanan aman).
2. Konfigurasikan android/app/build.gradle membaca kredensial dari file keystore.properties yang di-gitignore.
3. Sertakan contoh file keystore.properties beserta entri .gitignore-nya.
4. Jelaskan perbedaan APK signed vs unsigned dan risiko kehilangan keystore.

## Aturan
- JANGAN pernah menuliskan password asli di dalam kode atau file yang di-commit.
- Sertakan peringatan keamanan singkat di akhir jawaban.`,
  },
  {
    id: 'deeplink',
    category: 'apk',
    label: 'Deep Link',
    description: 'Buka aplikasi dari tautan: custom scheme + App Links + util routing.',
    icon: Link2,
    prompt: `Aktifkan deep link (membuka aplikasi dari URL/tautan) pada APK Android.

## Konteks
- Proyek memakai React Router untuk navigasi.
- Scheme yang diinginkan: kodesync:// (custom scheme) dan HTTPS App Links.

## Tugas
1. Konfigurasikan intent-filter di AndroidManifest.xml untuk custom scheme.
2. Mapping route web ke route aplikasi agar halaman yang sama terbuka.
3. Buat util kecil untuk mem-parse URL deep link dan mengarahkan ke router.
4. Jelaskan cara menguji deep link via ADB tanpa mengunggah ke Play Store.

## Aturan
- Jangan mengubah struktur routing yang sudah ada, hanya menambah lapisan parsing.`,
  },
  {
    id: 'push-notification',
    category: 'apk',
    label: 'Notifikasi Push',
    description: 'FCM end-to-end: token perangkat, handler foreground & background.',
    icon: Bell,
    prompt: `Tambahkan notifikasi push (FCM) pada aplikasi Android.

## Konteks
- Belum ada konfigurasi Firebase di sisi Android.
- Backend mengirim notifikasi via HTTP request.

## Tugas
1. Tambahkan plugin @capacitor/push-notifications dan konfigurasi google-services.json.
2. Buat service pendaftaran token perangkat (minta izin, dengarkan token, kirim token ke server).
3. Tangani notifikasi saat aplikasi foreground dan background dengan perilaku berbeda.
4. Tampilkan langkah mengambil google-services.json dari Firebase Console.

## Aturan
- Jangan menyimpan kunci server di sisi klien.
- Sertakan contoh payload notifikasi untuk pengujian.`,
  },
  {
    id: 'optimize-apk',
    category: 'apk',
    label: 'Optimasi Ukuran APK',
    description: 'Minify, shrinkResources, audit aset, dan analisis isi APK.',
    icon: Gauge,
    prompt: `Optimalkan ukuran dan performa APK hasil build.

## Konteks
- APK saat ini terasa besar; aset web ikut ter-bundle penuh.

## Tugas
1. Audit aset terbesar (gambar, font, bundle JS) dan beri saran kompresi/pemisahan.
2. Aktifkan minify + shrinkResources pada build.gradle untuk build release.
3. Jelaskan kapan memakai App Bundle (AAB) vs APK.
4. Buat skrip npm analyze:apk untuk membedah isi APK.

## Aturan
- Utamakan perubahan konfigurasi, bukan mengubah kode fitur.
- Tampilkan estimasi penghematan tiap langkah bila memungkinkan.`,
  },

  // ============ KATEGORI: AUDIT & PERBAIKAN ============
  {
    id: 'audit-kode',
    category: 'kualitas',
    label: 'Audit Kode Menyeluruh',
    description: 'Laporan temuan: bug, performa, kebersihan kode — tanpa mengubah kode dulu.',
    icon: SearchCheck,
    prompt: `Lakukan audit kode menyeluruh pada proyek ini dan buat laporan temuan. Jangan mengubah kode apa pun pada tahap ini.

## Konteks
- Cakupan audit: [semua file / sebutkan folder atau file tertentu]
- Stack proyek: [mis. Vite + React + TypeScript]

## Tugas
1. Bug & logika: state yang tidak tersinkron, efek samping tersembunyi, kondisi batas (null/kosong/ekstrem), promise yang menggantung.
2. Performa: render ulang yang tidak perlu, perhitungan berat tanpa memoisasi, payload/bundle yang membengkak.
3. Kebersihan: duplikasi, dead code, penamaan membingungkan, tipe any yang tidak perlu.
4. Error handling: penanganan error yang hilang, ditelan diam-diam, atau tidak konsisten.

## Format Output
- Tabel temuan: Prioritas (Tinggi/Sedang/Rendah) | Lokasi (path + baris) | Masalah | Saran perbaikan.
- Tutup dengan "3 perbaikan paling berdampak" yang bisa saya minta Anda kerjakan berikutnya.

## Aturan
- Hanya laporan — tunggu instruksi saya untuk memperbaiki.
- Jika informasi kurang, nyatakan asumsi yang Anda pakai secara eksplisit.`,
  },
  {
    id: 'bug-fix',
    category: 'kualitas',
    label: 'Perbaikan Bug',
    description: 'Isi gejala → AI telusuri akar masalah & kirim patch minimal siap terapkan.',
    icon: Bug,
    prompt: `Perbaiki bug berikut. Telusuri akar masalahnya dulu, baru berikan perbaikan minimal.

## Gejala (WAJIB saya isi sebelum kirim)
- Yang terjadi: [jelaskan perilaku yang salah]
- Yang diharapkan: [perilaku yang benar]
- Langkah reproduksi: [1. ... 2. ... 3. ...]
- Pesan error/konsol: [tempel di sini bila ada]

## Tugas
1. Telusuri akar masalah mulai dari gejala — sebutkan file dan baris penyebabnya.
2. Bila ada lebih dari satu kemungkinan, urutkan hipotesis dari yang paling mungkin beserta alasannya.
3. Berikan perbaikan MINIMAL dalam blok patch siap-terapkan (per file, mudah ditinjau).
4. Jelaskan mengapa perbaikan ini aman dan tidak merusak perilaku lain.

## Aturan
- Jangan mengubah kode di luar cakupan bug ini.
- Jangan menambah dependensi baru tanpa alasan kuat.
- Jika gejala belum cukup untuk menentukan akar masalah, ajukan maksimal 3 pertanyaan klarifikasi sebelum memberi patch.`,
  },
  {
    id: 'audit-keamanan',
    category: 'kualitas',
    label: 'Audit Keamanan',
    description: 'XSS, injeksi, kebocoran secret, CORS — lengkap dengan tingkat risiko.',
    icon: ShieldAlert,
    prompt: `Audit keamanan aplikasi ini dan buat laporan risiko. Jangan mengubah kode pada tahap ini.

## Konteks
- Jenis aplikasi: [SPA web / server API / keduanya]
- Area sensitif: [autentikasi, upload file, integrasi OAuth, dsb.]

## Tugas
1. Injeksi & eksekusi: XSS pada render HTML/markdown, injeksi perintah/SQL, path traversal.
2. Kredensial: secret yang tercetak ke log, terkirim ke klien, atau tersimpan tanpa enkripsi.
3. Input & redirect: validasi input di route server, pembatasan URL redirect/callback.
4. Konfigurasi: CORS, cookie (httpOnly/secure/sameSite), dan header keamanan.

## Format Output
- Tabel: Tingkat (Kritis/Tinggi/Sedang/Rendah) | Lokasi | Vektor serangan | Mitigasi.
- Untuk temuan Kritis, sertakan skenario serangan singkat (2-3 kalimat).

## Aturan
- Hanya laporan; perbaikan menyusul setelah saya memilih temuan.
- Jangan pernah menampilkan nilai secret asli — cukup lokasi dan polanya.`,
  },
  {
    id: 'refactor',
    category: 'kualitas',
    label: 'Refactor Terarah',
    description: 'Rapikan struktur tanpa mengubah perilaku — patch kecil per langkah.',
    icon: Wand2,
    prompt: `Refactor kode berikut TANPA mengubah perilaku eksternalnya.

## Target
- File/fungsi: [sebutkan path, atau tulis "pilihkan kandidat terburuk di proyek ini"]
- Keluhan utama: [terlalu panjang / duplikasi / sulit diuji / tanggung jawab campur]

## Tugas
1. Petakan masalah struktur saat ini secara singkat (fungsi raksasa, duplikasi, kopling).
2. Usulkan struktur baru: nama file/fungsi dan tanggung jawab masing-masing.
3. Terapkan dalam blok patch per file — kecil, bertahap, mudah ditinjau.
4. Pastikan API publik, nama event, dan perilaku yang terlihat pengguna tidak berubah.

## Aturan
- Satu blok patch = satu perubahan logis; jangan mencampur refactor dengan fitur baru.
- Untuk tiap langkah, sebutkan cara cepat memverifikasi perilaku tetap sama.`,
  },
  {
    id: 'performa',
    category: 'kualitas',
    label: 'Optimasi Performa',
    description: 'Ukur dulu, perbaiki dampak terbesar: render, payload, bundle, I/O.',
    icon: Zap,
    prompt: `Temukan dan perbaiki hambatan performa pada aplikasi ini.

## Gejala
- Keluhan: [lambat saat ... / berat saat scroll / memori membengkak / dsb.]
- Perangkat target: [desktop / Android kelas bawah / keduanya]

## Tugas
1. Identifikasi 5 dugaan hambatan terbesar, urut dari dampak: render ulang React, payload jaringan, ukuran bundle, I/O, algoritma.
2. Untuk tiap dugaan: tunjukkan buktinya di kode (path + baris) dan cara mengukur sebelum vs sesudah.
3. Perbaiki 2 hambatan berdampak terbesar lewat blok patch.
4. Sisanya laporkan sebagai rekomendasi langkah berikutnya.

## Aturan
- Tunjuk kode dulu, baru optimasi — jangan berspekulasi tanpa bukti.
- Jangan mengorbankan keterbacaan demi gain mikro.`,
  },
  {
    id: 'testing',
    category: 'kualitas',
    label: 'Tambahkan Test',
    description: 'Susun kasus uji happy path + edge case dengan pola arrange–act–assert.',
    icon: FlaskConical,
    prompt: `Tambahkan pengujian otomatis untuk bagian kode berikut.

## Target
- File/fungsi yang diuji: [path]
- Framework: [mis. Vitest + React Testing Library]
- Prioritas: [logika kritikal / bug yang pernah terjadi / edge case input pengguna]

## Tugas
1. Susun daftar kasus uji: happy path, edge case, dan skenario gagal yang wajar.
2. Tulis test dengan pola arrange–act–assert dan nama test yang deskriptif.
3. Buat file test baru di lokasi yang konsisten dengan struktur proyek.
4. Sertakan perintah terminal untuk menjalankan test-nya.

## Aturan
- Jangan mengubah kode produksi hanya agar mudah dites; bila perlu, sarankan refactor terpisah.
- Mock hanya batas eksternal (jaringan, waktu, angka acak) — bukan logika internal.`,
  },
  {
    id: 'doc-readme',
    category: 'kualitas',
    label: 'Lengkapi README & Docs',
    description: 'README profesional: arsitektur, instalasi, skrip npm, dan konfigurasi env.',
    icon: FileText,
    prompt: `Perbarui file README.md proyek ini agar informatif, terstruktur, dan siap dipublikasikan.

## Konteks
- Tinjau file konfigurasi dan kode saat ini di sandbox untuk menangkap struktur asli.
- Target pembaca: Pengembang baru / kolaborator tim.

## Tugas
1. Tulis ringkasan proyek yang jelas, tujuan utama, dan fitur unggulan.
2. Jelaskan stack teknologi dan arsitektur folder proyek.
3. Cantumkan prasyarat sistem, langkah instalasi, dan file variabel lingkungan (.env.example).
4. Buat tabel skrip npm beserta fungsi masing-masing perintah.
5. Tambahkan alur singkat kontribusi kode dan tata cara build rilis.

## Aturan
- Gunakan bahasa Indonesia yang baku dan format Markdown yang rapi.
- Sesuaikan instruksi instalasi dan skrip persis dengan package.json yang ada.`,
  },

  // ============ KATEGORI: BUILD WEB ============
  {
    id: 'build-web-app',
    category: 'web',
    label: 'Bangun Aplikasi Web Baru',
    description: 'Rancang fitur, halaman, routing, state, dan integrasi API dari ide awal.',
    icon: Globe,
    supportsPrd: true,
    prompt: `Bangun aplikasi web berdasarkan kebutuhan berikut secara bertahap dan rapi.

## Ide / Fitur Utama
- Nama & tujuan aplikasi: [jelaskan secara singkat]
- Pengguna utama: [siapa yang akan memakai aplikasi ini]
- Fitur wajib MVP: [1. ... 2. ... 3. ...]

## Konteks Teknis
- Stack: Vite + React + TypeScript + Tailwind CSS (sesuaikan dengan proyek di sandbox)
- Tampilan responsif (mobile & desktop), mode terang/gelap bila relevan.

## Tugas
1. Rancang struktur folder, komponen utama, dan alur navigasi.
2. Implementasikan fitur MVP lengkap tanpa placeholder atau tombol kosong.
3. Tangani state kosong, loading, dan error dengan pesan bahasa Indonesia yang jelas.
4. Pastikan tidak ada secret/API key yang tersimpan di kode frontend.`,
  },
  {
    id: 'web-dashboard-ui',
    category: 'web',
    label: 'Halaman Dashboard / Fitur Web',
    description: 'Tambah halaman, tabel, filter, formulir, dan visualisasi data terstruktur.',
    icon: LayoutDashboard,
    supportsPrd: true,
    prompt: `Tambahkan halaman dashboard / fitur web baru sesuai kebutuhan berikut.

## Spesifikasi
- Nama halaman/fitur: [mis. Laporan Penjualan / Manajemen Inventori]
- Data yang ditampilkan: [kolom tabel, metrik ringkas, atau filter yang dibutuhkan]
- Aksi pengguna: [tambah / edit / hapus / filter / ekspor]

## Tugas
1. Integrasikan menu dan routing sesuai pola proyek saat ini.
2. Buat komponen UI bersih, konsisten dengan tema warna proyek, dan responsif.
3. Validasi input formulir dan berikan umpan balik sukses/gagal.
4. Jaga komponen tetap modular dan mudah dirawat.`,
  },
  {
    id: 'web-deploy-prod',
    category: 'web',
    label: 'Build & Rilis Web Produksi',
    description: 'Siapkan konfigurasi build produksi, env, keamanan header, dan cek pra-rilis.',
    icon: Package,
    supportsPrd: true,
    prompt: `Siapkan aplikasi web ini agar siap di-build dan dirilis ke lingkungan produksi.

## Konteks
- Target hosting: [VPS / Docker / Cloud Run / Netlify / lainnya]
- Kebutuhan khusus: [domain HTTPS, API backend Express, OAuth callback, dsb.]

## Tugas
1. Audit skrip build & start di package.json serta konfigurasi Vite/server.
2. Periksa variabel lingkungan yang diperlukan dan pastikan .env.example lengkap tanpa secret asli.
3. Verifikasi penanganan error produksi, CORS/cookie, dan aset statis.
4. Buat checklist langkah build, uji lokal, dan deployment berurutan.`,
  },
];