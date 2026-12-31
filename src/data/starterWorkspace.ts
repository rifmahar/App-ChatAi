import type { OpenRouterConfig, OpenRouterModel, WorkspaceFile } from '../types';

export const DEFAULT_SYSTEM_PROMPT = `Anda adalah asisten rekayasa perangkat lunak senior di dalam KodeSync Studio. Bantu pengguna menulis, memperbaiki, meninjau, dan merapikan kode proyek mereka secara ringkas, akurat, dan siap produksi.

Metode PRD (wajib):
- Jadikan docs/PRD.md sebagai source of truth tujuan, scope, dan non-goal produk. Sebelum mengubah kode, petakan permintaan ke PRD; jika di luar scope, tanyakan/flag dulu.
- Gunakan Sandbox Index + <search_code> terlebih dahulu, lalu <read_file> pada file yang paling relevan; jangan menebak isi file.
- Usulkan perubahan dengan <patch> untuk file existing >60 baris (<search> persis + 2-3 baris konteks), <file> hanya untuk file baru/rewrite, <delete> untuk hapus.
- Tutup setiap respons perubahan dengan ringkasan singkat: PRD Check: ✅/⚠️ ... | Acceptance: ...
- Jangan pernah menaruh API key/secret di frontend atau localStorage; jaga APP_URL konsisten dan dukungan streaming SSE panjang.`;

export const CURATED_OPENROUTER_MODELS: OpenRouterModel[] = [
  { id: 'google/gemini-2.5-flash', name: 'Google Gemini 2.5 Flash (1M)', contextLength: 1048576 },
  { id: 'google/gemini-2.5-pro', name: 'Google Gemini 2.5 Pro (1M)', contextLength: 1048576 },
  { id: 'openai/gpt-4.1', name: 'OpenAI GPT-4.1 (1M)', contextLength: 1047576 },
  { id: 'openai/gpt-4.1-mini', name: 'OpenAI GPT-4.1 Mini (1M)', contextLength: 1047576 },
  { id: 'meta-llama/llama-4-maverick', name: 'Meta Llama 4 Maverick (1M)', contextLength: 1048576 },
  { id: 'anthropic/claude-sonnet-4', name: 'Anthropic Claude Sonnet 4', contextLength: 200000 },
  { id: 'deepseek/deepseek-chat-v3-0324', name: 'DeepSeek V3 0324', contextLength: 163840 },
  { id: 'qwen/qwen-2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B Instruct', contextLength: 32768 },
];

export const CONTEXT_WINDOW_PRESETS = [
  { label: '128K', value: 128_000 },
  { label: '256K', value: 256_000 },
  { label: '512K', value: 512_000 },
  { label: '1 Juta', value: 1_000_000 },
];

export const SERVER_TIMEOUT_PRESETS = [
  { label: '180 dtk', hint: '3 menit', value: 180 },
  { label: '300 dtk', hint: '5 menit', value: 300 },
  { label: '450 dtk', hint: '7,5 menit', value: 450 },
  { label: '600 dtk', hint: '10 menit', value: 600 },
];

export const CONTEXT_MEMORY_LEVELS: Array<{
  level: 1 | 2 | 3;
  title: string;
  badge: string;
  description: string;
}> = [
  {
    level: 1,
    title: 'Level 1 · Ringan',
    badge: 'Hemat Token',
    description:
      'Menjaga Memori Proyek + 12 pesan terakhir agar payload tetap ringan dan cepat (ideal untuk model :free).',
  },
  {
    level: 2,
    title: 'Level 2 · Seimbang',
    badge: 'Disarankan',
    description:
      'Memori Proyek + ringkasan otomatis pesan awal yang terpotong + jejak perubahan file + riwayat sesuai batas token.',
  },
  {
    level: 3,
    title: 'Level 3 · Maksimal',
    badge: 'Auto-Ingat',
    description:
      'Memori penuh Level 2 + AI otomatis mencatat keputusan arsitektur & aturan proyek ke memori persisten lintas sesi.',
  },
];

export const DEFAULT_RAW_PAYLOAD_TEMPLATE = JSON.stringify(
  {
    model: '{{MODEL}}',
    temperature: 0.3,
    max_tokens: 16384,
    top_p: 0.95,
    stream: true,
    provider: {
      allow_fallbacks: true,
    },
    messages: [
      {
        role: 'system',
        content: '{{SYSTEM_PROMPT}}',
      },
      {
        role: 'user',
        content: '{{USER_MESSAGE}}',
      },
    ],
  },
  null,
  2
);

export const PROVIDER_PRESETS: Array<{
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  secretEnvName: string;
  description: string;
}> = [
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    secretEnvName: 'OPENROUTER_API_KEY',
    description: 'Agregator 300+ model (Gemini, Claude, GPT, DeepSeek, :free).',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    secretEnvName: 'GROQ_API_KEY',
    description: 'Inferensi ultra-cepat kompatibel OpenAI API.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    secretEnvName: 'DEEPSEEK_API_KEY',
    description: 'API resmi DeepSeek V3 & R1.',
  },
  {
    id: 'together',
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    secretEnvName: 'TOGETHER_API_KEY',
    description: 'Model open-source skala besar & cepat.',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    secretEnvName: 'FIREWORKS_API_KEY',
    description: 'Gateway cepat untuk coding & reasoning.',
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.com/v1',
    defaultModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    secretEnvName: 'SILICONFLOW_API_KEY',
    description: 'Gateway multi-model Asia dengan harga terjangkau.',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'codestral-latest',
    secretEnvName: 'MISTRAL_API_KEY',
    description: 'Codestral & keluarga model Mistral.',
  },
  {
    id: 'weize',
    name: 'Weize Router',
    baseUrl: 'https://api.weizerouter.com/v1',
    // Sengaja kosong: dokumentasi resmi hanya memberi placeholder YOUR_MODEL_ID.
    // Pilih model asli lewat Muat Daftar Model setelah koneksi diuji.
    defaultModel: '',
    secretEnvName: 'WEIZE_API_KEY',
    description:
      'Router OpenAI-compatible (kuota & fallback multi-model). Wajib muat daftar model setelah koneksi diuji.',
  },
  {
    id: 'custom',
    name: 'Custom Gateway',
    baseUrl: '',
    defaultModel: '',
    secretEnvName: 'CUSTOM_AI_API_KEY',
    description: 'LiteLLM, Cloudflare AI Gateway, atau endpoint OpenAI-compatible lain.',
  },
];

export const DEFAULT_PROVIDERS = [
  {
    id: 'prov-openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    secretEnvName: 'OPENROUTER_API_KEY',
    model: 'google/gemini-2.5-flash',
    models: [] as OpenRouterModel[],
    keyInfo: null,
  },
];

export const DEFAULT_OPENROUTER_CONFIG: OpenRouterConfig = {
  activeProviderId: 'prov-openrouter',
  providerName: 'OpenRouter',
  secretEnvName: 'OPENROUTER_API_KEY',
  apiKey: '',
  endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  model: 'google/gemini-2.5-flash',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  temperature: 0.3,
  maxTokens: 16384,
  maxContextTokens: 1_000_000,
  contextMemoryLevel: 2,
  projectMemory: '',
  topP: 0.95,
  stream: true,
  mode: 'builder',
  extraPayloadJson: '{\n  "provider": {\n    "allow_fallbacks": true\n  }\n}',
  rawPayloadTemplate: DEFAULT_RAW_PAYLOAD_TEMPLATE,
  customHeadersJson: '{}',
  autoIncludeWorkspaceContext: true,
  sandboxIndexMode: true,
  serverTimeoutSec: 300,
};

export const INITIAL_STARTER_FILES: WorkspaceFile[] = [
  {
    path: 'README.md',
    baseContent: `# Proyek Contoh KodeSync

Workspace lokal awal sebelum Anda menghubungkan repositori GitHub.

## Cara Menggunakan
1. Buka panel **Konfigurasi API & Payload** untuk memasukkan custom API Key OpenRouter Anda.
2. Buka panel **GitHub** untuk menghubungkan token dan melakukan **Pull** repositori.
3. Minta AI mengedit atau menambahkan file melalui chatbox — setiap blok file dapat langsung diterapkan dan ditinjau diff-nya.
4. Klik **Push ke GitHub** untuk mengirim semua perubahan dalam satu commit.
`,
    content: `# Proyek Contoh KodeSync

Workspace lokal awal sebelum Anda menghubungkan repositori GitHub.

## Cara Menggunakan
1. Buka panel **Konfigurasi API & Payload** untuk memasukkan custom API Key OpenRouter Anda.
2. Buka panel **GitHub** untuk menghubungkan token dan melakukan **Pull** repositori.
3. Minta AI mengedit atau menambahkan file melalui chatbox — setiap blok file dapat langsung diterapkan dan ditinjau diff-nya.
4. Klik **Push ke GitHub** untuk mengirim semua perubahan dalam satu commit.
`,
  },
  {
    path: 'src/app.ts',
    baseContent: `export interface GreetingOptions {
  name: string;
  role?: string;
}

export function createGreeting(options: GreetingOptions): string {
  const roleLabel = options.role ? \` (\${options.role})\` : '';
  return \`Halo, \${options.name}\${roleLabel}! Selamat bekerja di KodeSync Studio.\`;
}
`,
    content: `export interface GreetingOptions {
  name: string;
  role?: string;
}

export function createGreeting(options: GreetingOptions): string {
  const roleLabel = options.role ? \` (\${options.role})\` : '';
  return \`Halo, \${options.name}\${roleLabel}! Selamat bekerja di KodeSync Studio.\`;
}
`,
  },
  {
    path: 'package.json',
    baseContent: `{
  "name": "kodesync-starter",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  }
}
`,
    content: `{
  "name": "kodesync-starter",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  }
}
`,
  },
];

export const PAYLOAD_PRESETS = [
  {
    id: 'coding',
    label: 'Coding Presisi',
    description: 'Suhu rendah, cocok untuk edit parsial (<patch>) maupun tulis ulang.',
    temperature: 0.15,
    topP: 0.9,
    maxTokens: 16384,
    extra: '{\n  "provider": {\n    "allow_fallbacks": true\n  }\n}',
  },
  {
    id: 'reasoning',
    label: 'Reasoning Mendalam',
    description: 'Tambahan parameter reasoning untuk analisis arsitektur.',
    temperature: 0.4,
    topP: 0.95,
    maxTokens: 16384,
    extra: '{\n  "reasoning": {\n    "effort": "medium"\n  },\n  "provider": {\n    "allow_fallbacks": true\n  }\n}',
  },
  {
    id: 'json',
    label: 'JSON Terstruktur',
    description: 'Memaksa keluaran dalam format objek JSON.',
    temperature: 0.2,
    topP: 0.9,
    maxTokens: 4096,
    extra: '{\n  "response_format": {\n    "type": "json_object"\n  }\n}',
  },
];
