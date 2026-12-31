# PRD — KodeSync Studio (Source of Truth)

> Dokumen ini hasil rekonstruksi dari implementasi saat ini, dan mulai sekarang menjadi acuan resmi saat membangun/memperbaiki aplikasi di Google AI Studio maupun sebelum pindah VPS.

## 1. Tujuan Produk

KodeSync Studio adalah **chatbox coding multi-provider** yang:

- Mengobrol dengan model AI sambil membaca dan memodifikasi file proyek.
- Menghemat token lewat **Sandbox Index** + `<search_code>` / `<read_file>`.
- Mengusulkan perubahan lewat `<patch>`, `<file>`, `<delete>` dengan tombol **Terapkan**.
- Menyinkronkan state & riwayat ke **GitHub**, **Google Sheets**, dan **Google Drive**.

Default UX memakai **OpenRouter**, sementara **Gemini server-side** diaktifkan oleh capability Google AI Studio (`MAJOR_CAPABILITY_SERVER_SIMILAR_GEMINI_API`).

## 2. Non-Tujuan

- **Bukan SPA statis murni**: backend Express wajib hidup untuk `/api/*`.
- **Bukan IDE penuh**: fokus pada alur `chat → review → apply → diff → sync`.
- **Tidak menyimpan API key/secret di frontend atau localStorage**.
- Belum memindahkan runtime ke VPS selama masih pengembangan di AI Studio.

## 3. Fitur Inti & Acceptance Criteria

| Fitur | Acceptance Criteria |
|---|---|
| Auth Admin/User | Login/register langsung jalan di AI Studio; Admin bisa kelola provider & melihat `configuredSecrets`. |
| Workspace | File tree, attach/clear, buat/hapus file, diff, revert, preview edit. |
| Sandbox | `autoIncludeWorkspaceContext + sandboxIndexMode` aktif; AI memakai `<search_code>` dulu, lalu `<read_file>`. |
| Proposed Edit | `<patch>` wajib punya `<search>` persis + 2–3 baris konteks; tombol Terapkan tersedia otomatis. |
| Context Memory | Level 1–3 + `projectMemory` persist; ringkasan bisa direkam; batas memori 4000 karakter. |
| Multi-Provider | CRUD provider khusus Admin, test koneksi, load model, custom payload builder/raw. |
| Google Sheets | Status, load, save dengan konfirmasi sebelum timpa; enkripsi key tetap di server. |
| GitHub | OAuth/PAT, multi-account, repo/branch, pull/push, cek remote, draf commit AI. |
| Drive Chat History | Sign-in, auto-save, load/delete per repo, konfirmasi sebelum timpa/hapus. |
| Settings | Menggantikan area kerja; TopBar tetap terlihat; tab default `openrouter`. |

## 4. Arsitektur & Constraint

```text
Browser (React + Vite + Tailwind)
  ├─ src/hooks/*     ← logika domain
  ├─ src/lib/*       ← API client, payload, parser, diff, Drive, GitHub
  └─ /api/*
Express (server.ts)
  ├─ appAuth.ts + routes/appAuthRoutes.ts
  ├─ routes/providerRoutes.ts
  ├─ routes/githubRoutes.ts + oauthHelpers.ts + urlGuard.ts
  ├─ routes/sheetsRoutes.ts + sheetsService.ts
  └─ httpUtils.ts
```

Constraint wajib:

- Streaming panjang: `server.requestTimeout = 650_000`.
- Payload request: `25mb`.
- `APP_URL` konsisten untuk cookie/OAuth (`sameSite: 'none'` → HTTPS + domain saat nanti VPS).
- `trust proxy = 1` disiapkan untuk 1 layer reverse proxy.
- Secret hanya dari AI Studio inject sekarang, atau `.env` saat VPS nanti.

## 5. Metode PRD (Wajib untuk AI saat membangun)

Sebelum mengubah kode:

1. Baca `docs/PRD.md` via `<read_file>` jika belum ada di konteks.
2. Petakan permintaan ke bagian **Tujuan** / **Fitur Inti**.
3. Jika permintaan **di luar scope**, tanyakan atau beri flag dulu — jangan langsung implementasi.

Saat mengusulkan perubahan:

4. Pakai `<search_code>` dulu untuk melacak titik terkait, lalu `<read_file>` pada file relevan.
5. **Edit Parsial** untuk file existing / >60 baris: `<search>` harus sama persis + 2–3 baris konteks.
6. `<file>` hanya untuk file baru, file sangat kecil, atau rewrite menyeluruh.
7. `<delete>` hanya jika memang dihapus dari kebutuhan PRD.
8. Jangan memotong isi dengan komentar `// ...existing code`.

Setiap respons perubahan wajib ditutup ringkasan:

```text
PRD Check: ✅ mendukung <tujuan/fitur> | ⚠️ <jika ada dampak di luar scope>
Acceptance: <criteria yang terpenuhi>
```

## 6. Definition of Done

Perubahan dianggap selesai hanya jika:

- Sesuai tujuan & tidak melanggar non-tujuan di atas.
- Tidak menambah secret ke frontend/localStorage.
- Tidak merusak streaming SSE, sandbox index, atau alur `<patch>` → Terapkan.
- Tetap berjalan di Google AI Studio tanpa setup `.env` manual.
- Siap dipindah ke VPS tanpa mengubah logika domain.