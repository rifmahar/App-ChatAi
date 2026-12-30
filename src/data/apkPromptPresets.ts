/**
 * Preset prompt untuk alur Build APK.
 *
 * Setiap preset berisi prompt terstruktur (Konteks / Tugas / Aturan) sehingga AI
 * langsung memahami maksud tanpa bertanya balik — cukup pilih preset, sunting
 * seperlunya di input chat, lalu kirim.
 *
 * Tambahkan preset baru di sini; panel di ApkPromptPanel.tsx otomatis mengikuti.
 */
import {
  Bell,
  Gauge,
  Image,
  KeyRound,
  Link2,
  Package,
  Rocket,
  ShieldCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface ApkPromptPreset {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Prompt lengkap yang dimasukkan ke input chat saat preset dipilih */
  prompt: string;
}

export const APK_PROMPT_PRESETS: ApkPromptPreset[] = [
  {
    id: 'setup-android',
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
    label: 'Izin Perangkat',
    description: 'Kamera, lokasi, mikrofon, penyimpanan — manifest + runtime permission.',
    icon: ShieldCheck,
    prompt: `Atur izin perangkat Android untuk fitur berikut: kamera, lokasi, mikrofon, dan penyimpanan.

## Konteks
- Target Android 8.0 (API 26) ke atas, dengan perilaku runtime permission Android modern.

## Tugas
1. Tambahkan <uses-permission> yang tepat di AndroidManifest.xml (hanya yang diperlukan).
2. Tambahkan <uses-feature> untuk kamera agar APK tidak muncul di perangkat tanpa kamera.
3. Buat helper TS untuk meminta izin runtime (via plugin @capacitor/core) dengan pesan bahasa Indonesia.
4. Tangani kasus izin ditolak permanen dengan arahan ke halaman pengaturan aplikasi.

## Aturan
- Jangan menambahkan izin yang tidak dipakai fitur mana pun.
- Jelaskan alasan setiap izin yang ditambahkan.`,
  },
  {
    id: 'signing',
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
];