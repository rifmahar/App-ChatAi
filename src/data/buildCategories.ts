/**
 * buildCategories — sumber kebenaran alur "Build" (APK/Web).
 *
 * Berisi:
 * - Kategori Build & metadata dua jenis build (+ pintu PRD.md mandiri).
 * - FRONTEND_STACKS: pilihan Framework + CSS Framework (web) / UI Kit (apk).
 * - DESIGN_SKILLS: library gaya desain dengan promptFragment + kelas preview CSS
 *   (kartu live-preview — tanpa aset gambar/network).
 * - Helper: buildBuildContextSummary (sisipan ke chat) & FEATURE_SUGGESTIONS
 *   (chip deteksi saran di kotak chat utama).
 */
import { createElement, type ReactElement } from 'react';
import { Globe, Smartphone } from 'lucide-react';

/** Kategori preset yang dianggap "Build". */
export const BUILD_CATEGORY_IDS = ['apk', 'web'] as const;

export type BuildCategoryId = (typeof BUILD_CATEGORY_IDS)[number];

/** Cek apakah id kategori termasuk kategori Build. */
export const isBuildCategory = (id: string): boolean =>
  (BUILD_CATEGORY_IDS as readonly string[]).includes(id);

export interface BuildTypeMeta {
  id: BuildCategoryId;
  label: string;
  description: string;
  icon: ReactElement;
}

/** Dua jenis build yang ditawarkan di modal Build. */
export const BUILD_TYPES: BuildTypeMeta[] = [
  {
    id: 'apk',
    label: 'Build APK',
    description: 'Aplikasi Android — tulis ide Anda, pilih stack & gaya desain, lalu build.',
    icon: createElement(Smartphone, { className: 'h-5 w-5' }),
  },
  {
    id: 'web',
    label: 'Build Web',
    description: 'Aplikasi web — tulis ide Anda, pilih stack & gaya desain, lalu build.',
    icon: createElement(Globe, { className: 'h-5 w-5' }),
  },
];

// ---------------------------------------------------------------------------
// Frontend Stack — satu tombol, dua seksi (Framework + CSS Framework/UI Kit)
// ---------------------------------------------------------------------------

export interface StackOption {
  id: string;
  label: string;
  note: string;
}

export interface FrontendStackMeta {
  /** Label seksi kedua: "CSS Framework" untuk web, "UI Kit" untuk apk. */
  stylingLabel: string;
  frameworks: StackOption[];
  styling: StackOption[];
}

export const FRONTEND_STACKS: Record<BuildCategoryId, FrontendStackMeta> = {
  web: {
    stylingLabel: 'CSS Framework',
    frameworks: [
      { id: 'react-vite', label: 'React + Vite', note: 'Cepat & ringan, cocok untuk SPA dan dashboard.' },
      { id: 'next', label: 'Next.js', note: 'Pilih bila butuh SEO, SSR, atau routing berbasis file.' },
      { id: 'vue', label: 'Vue 3 + Vite', note: 'Sintaks ramah pemula, dokumentasi bagus.' },
      { id: 'svelte', label: 'SvelteKit', note: 'Sangat ringan dan sederhana, ekosistem lebih kecil.' },
      { id: 'astro', label: 'Astro', note: 'Optimal untuk situs konten dengan island architecture.' },
    ],
    styling: [
      { id: 'tailwind', label: 'Tailwind CSS', note: 'Utility-first, sangat umum dipakai AI builder.' },
      { id: 'shadcn', label: 'shadcn/ui', note: 'Komponen Radix + Tailwind, rapi & aksesibel.' },
      { id: 'bootstrap', label: 'Bootstrap', note: 'Klasik, cepat jadi, komponen siap pakai.' },
      { id: 'mui', label: 'Material UI', note: 'Komponen Material Design lengkap.' },
    ],
  },
  apk: {
    stylingLabel: 'UI Kit',
    frameworks: [
      { id: 'flutter', label: 'Flutter (Dart)', note: 'UI konsisten Android & iOS, ekosistem besar.' },
      { id: 'kotlin', label: 'Kotlin Native', note: 'Performa terbaik untuk Android murni.' },
      { id: 'rn', label: 'React Native', note: 'Cocok jika sudah terbiasa JavaScript/React.' },
      { id: 'capacitor', label: 'Capacitor (Web-based)', note: 'Membungkus aplikasi web jadi APK — paling ramah pemula web.' },
    ],
    styling: [
      { id: 'material3', label: 'Material 3', note: 'Bahasa desain resmi Android, dinamis & modern.' },
      { id: 'cupertino', label: 'Cupertino', note: 'Gaya iOS — pilih bila target tampilan mirip iPhone.' },
      { id: 'tamagui', label: 'Tamagui', note: 'UI kit universal untuk React Native, performa tinggi.' },
      { id: 'nativebase', label: 'NativeBase', note: 'Komponen lintas platform berbasis utility.' },
    ],
  },
};

// ---------------------------------------------------------------------------
// Design Skill — library gaya desain dengan live-preview CSS
// ---------------------------------------------------------------------------

export interface DesignSkill {
  id: string;
  label: string;
  tagline: string;
  /** Kalimat deskriptif yang disuntikkan ke prompt/PRD. */
  promptFragment: string;
  /** Kelas Tailwind untuk kartu mini-preview (live preview gaya). */
  previewClass: string;
}

export const DESIGN_SKILLS: DesignSkill[] = [
  {
    id: 'minimal',
    label: 'Minimal / Clean',
    tagline: 'Bersih, lega, fokus konten',
    promptFragment:
      'desain minimalis modern: whitespace lega, palet netral dengan satu warna aksen, tipografi bersih (Inter/similar), kartu ber-sudut halus, hierarki jelas tanpa ornamen berlebih',
    previewClass: 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg',
  },
  {
    id: 'glass',
    label: 'Glassmorphism',
    tagline: 'Kaca blur transparan',
    promptFragment:
      'gaya glassmorphism: panel semi-transparan dengan backdrop-blur, border putih tipis, latar gradien warna-warni di belakangnya, bayangan lembut dan kesan melayang',
    previewClass: 'bg-white/40 dark:bg-white/10 backdrop-blur-md border border-white/60 dark:border-white/20 rounded-lg shadow-sm',
  },
  {
    id: 'neumorph',
    label: 'Neumorphism',
    tagline: 'Emboss lembut monokrom',
    promptFragment:
      'gaya neumorphism: permukaan monokrom dengan bayangan ganda (terang & gelap) yang memberi kesan emboss/deboss lembut, sudut membulat besar, kontras rendah',
    previewClass: 'bg-slate-200 dark:bg-slate-800 rounded-lg shadow-[inset_2px_2px_5px_rgba(0,0,0,0.18),inset_-2px_-2px_5px_rgba(255,255,255,0.65)] dark:shadow-[inset_2px_2px_5px_rgba(0,0,0,0.6),inset_-2px_-2px_5px_rgba(255,255,255,0.06)]',
  },
  {
    id: 'brutalism',
    label: 'Neo-Brutalism',
    tagline: 'Tebal, kontras, berani',
    promptFragment:
      'gaya neo-brutalism: border hitam tebal, hard-shadow offset tanpa blur, warna blok mencolok (kuning/hijau/pink), tipografi super tebal, sudut tajam, kesan playful-berani',
    previewClass: 'bg-yellow-300 dark:bg-yellow-400 border-4 border-slate-900 rounded-none shadow-[4px_4px_0_0_#0f172a]',
  },
  {
    id: 'swiss',
    label: 'Corporate / Swiss',
    tagline: 'Grid rapi, profesional',
    promptFragment:
      'gaya corporate/swiss: grid ketat, banyak whitespace, tipografi sans-serif tegas dengan ukuran kontras, aksen warna tunggal (merah/biru), garis pemisah tipis, kesan profesional dan terpercaya',
    previewClass: 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 border-l-4 border-l-rose-600 rounded-none',
  },
  {
    id: 'playful',
    label: 'Playful / Rounded',
    tagline: 'Ceria, membulat, gradien',
    promptFragment:
      'gaya playful: sudut sangat membulat, gradien pastel ceria, ilustrasi/emoji ramah, mikro-interaksi hover yang hidup, tipografi bulat, kesan fun dan mudah didekati',
    previewClass: 'bg-gradient-to-br from-blue-200 to-indigo-200 dark:from-blue-900 dark:to-indigo-900 border-2 border-white dark:border-slate-600 rounded-2xl',
  },
  {
    id: 'dark-luxury',
    label: 'Dark Luxury',
    tagline: 'Gelap, emas, eksklusif',
    promptFragment:
      'gaya dark luxury: latar gelap pekat, aksen emas/brass, tipografi serif elegan untuk judul, spacing mewah, gambar berkualitas tinggi, kesan eksklusif dan premium',
    previewClass: 'bg-slate-950 border border-amber-500/60 rounded-md',
  },
  {
    id: 'retro',
    label: 'Retro',
    tagline: 'Nostalgia 80-90an',
    promptFragment:
      'gaya retro: palet warna hangat nostalgia (oranye/krem/coklat), border dashed/dotted, tipografi monospace atau slab, tekstur grain halus, elemen dekoratif era 80-90an',
    previewClass: 'bg-orange-100 dark:bg-orange-950 border-2 border-dashed border-orange-500 rounded-md',
  },
];

/**
 * Deteksi otomatis: pasangan CSS Framework / UI Kit yang cocok untuk tiap
 * Framework. Dipakai BuildModal untuk memilih styling seketika saat user
 * memilih Framework (masih bisa diganti manual setelahnya).
 */
export const RECOMMENDED_STYLING: Record<BuildCategoryId, Record<string, string>> = {
  web: {
    'react-vite': 'tailwind',
    next: 'shadcn',
    vue: 'tailwind',
    svelte: 'tailwind',
    astro: 'tailwind',
  },
  apk: {
    flutter: 'material3',
    kotlin: 'material3',
    rn: 'tamagui',
    capacitor: 'material3',
  },
};

// ---------------------------------------------------------------------------
// Konteks build — disisipkan ke chat utama / digabung saat generate PRD
// ---------------------------------------------------------------------------

export interface BuildContext {
  type: BuildCategoryId;
  frameworkId?: string;
  stylingId?: string;
  skillId?: string;
}

/** Susun ringkasan konteks build sebagai teks "lampiran" untuk kotak chat / PRD. */
export function buildBuildContextSummary(ctx: BuildContext): string {
  const meta = BUILD_TYPES.find((t) => t.id === ctx.type);
  const stack = FRONTEND_STACKS[ctx.type];
  const fw = stack.frameworks.find((o) => o.id === ctx.frameworkId);
  const st = stack.styling.find((o) => o.id === ctx.stylingId);
  const skill = DESIGN_SKILLS.find((s) => s.id === ctx.skillId);
  return [
    '## Konteks Build (dari menu Build)',
    `- Jenis: ${meta?.label ?? ctx.type}`,
    fw ? `- Framework: ${fw.label} — ${fw.note}` : '',
    st ? `- ${stack.stylingLabel}: ${st.label} — ${st.note}` : '',
    skill ? `- Arah Desain: ${skill.label} — ${skill.promptFragment}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Deteksi saran — chip fitur di kotak chat utama selama mode build aktif
// ---------------------------------------------------------------------------

export interface FeatureSuggestion {
  id: string;
  label: string;
  /** Kalimat yang ditambahkan ke ide user saat chip diklik. */
  sentence: string;
}

export const FEATURE_SUGGESTIONS: FeatureSuggestion[] = [
  { id: 'auth', label: '+ Autentikasi', sentence: 'Sertakan autentikasi pengguna (login/daftar) dengan peran sederhana.' },
  { id: 'offline', label: '+ Offline-first', sentence: 'Aplikasi harus tetap berfungsi offline dengan penyimpanan lokal.' },
  { id: 'push', label: '+ Notifikasi', sentence: 'Sertakan notifikasi/push notification untuk pemberitahuan penting.' },
  { id: 'dark', label: '+ Dark Mode', sentence: 'Sertakan tema gelap (dark mode) selain tema terang.' },
  { id: 'report', label: '+ Laporan/Export', sentence: 'Sertakan halaman laporan dengan ekspor data.' },
  { id: 'i18n', label: '+ Multi-bahasa', sentence: 'Dukung dua bahasa (Indonesia & Inggris) yang bisa diganti pengguna.' },
  { id: 'pwa', label: '+ PWA', sentence: 'Buat dapat dipasang sebagai PWA.' },
  { id: 'payment', label: '+ Pembayaran', sentence: 'Sertakan alur pembayaran sederhana.' },
];

