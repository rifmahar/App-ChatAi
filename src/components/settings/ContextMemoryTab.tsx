import { Brain } from 'lucide-react';
import type { ContextUsageInfo, OpenRouterConfig } from '../../types';
import {
  CONTEXT_MEMORY_LEVELS,
  CONTEXT_WINDOW_PRESETS,
  SERVER_TIMEOUT_PRESETS,
} from '../../data/starterWorkspace';
import { formatTokenCount } from '../../lib/api';
import { PRD_COMPACT, PRD_PATH } from '../../lib/prd';
import {
  DriveChatHistorySection,
  type DriveChatHistorySectionProps,
} from './DriveChatHistorySection';

interface ContextMemoryTabProps {
  config: OpenRouterConfig;
  onUpdateConfig: (patch: Partial<OpenRouterConfig>) => void;
  contextUsage: ContextUsageInfo;
  totalWorkspaceFiles: number;
  attachedFileCount: number;
  canSnapshotMemory: boolean;
  onSnapshotMemory: () => void;
  onAttachAllFiles: () => void;
  onClearAttachedFiles: () => void;
  driveHistory: DriveChatHistorySectionProps;
}

export function ContextMemoryTab({
  config,
  onUpdateConfig,
  contextUsage: cu,
  totalWorkspaceFiles,
  attachedFileCount,
  canSnapshotMemory,
  onSnapshotMemory,
  onAttachAllFiles,
  onClearAttachedFiles,
  driveHistory,
}: ContextMemoryTabProps) {
  const maxCtx = Math.max(1, cu.maxContextTokens);
  const sysPct = ((cu.systemTokens + cu.memoryTokens + cu.indexTokens) / maxCtx) * 100;
  const filesPct = (cu.filesTokens / maxCtx) * 100;
  const histPct = (cu.historyTokens / maxCtx) * 100;
  const draftPct = (cu.draftTokens / maxCtx) * 100;

  return (
    <div className="space-y-6">
      <DriveChatHistorySection {...driveHistory} />

      {/* Context Memory Level 1 - 3 */}
      <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                Context Memory (Level 1 – 3)
              </h3>
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
              Atur seberapa kuat AI mengingat aturan proyek, jejak perubahan file, dan percakapan sebelumnya agar tidak cepat lupa.
            </p>
          </div>
          <span className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-mono text-[11.5px] font-semibold text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
            Aktif: Level {config.contextMemoryLevel || 2}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {CONTEXT_MEMORY_LEVELS.map((item) => {
            const active = (config.contextMemoryLevel || 2) === item.level;
            return (
              <button
                key={item.level}
                type="button"
                onClick={() => onUpdateConfig({ contextMemoryLevel: item.level })}
                className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                  active
                    ? 'border-indigo-600 bg-indigo-50 dark:border-indigo-500 dark:bg-indigo-950'
                    : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-indigo-500 dark:hover:bg-indigo-950'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span
                    className={`text-[13px] font-semibold ${
                      active
                        ? 'text-indigo-700 dark:text-indigo-200'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {item.title}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {item.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* Memori Proyek Persisten */}
        <div className="space-y-1.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
              Catatan Memori Proyek Persisten (selalu diingat di semua chat &amp; setelah reload)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                title={`Pin ringkasan ${PRD_PATH} ke Memori Proyek sebagai cadangan`}
                disabled={config.projectMemory.includes('[PRD TUJUAN]')}
                onClick={() => {
                  const pinned = config.projectMemory.trim();
                  if (pinned.includes('[PRD TUJUAN]')) return;
                  onUpdateConfig({
                    projectMemory: `${PRD_COMPACT}\n${pinned}`.trim().slice(-4000),
                  });
                }}
                className="rounded px-2 py-0.5 text-[11.5px] font-medium text-indigo-600 hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
              >
                Pin PRD Tujuan
              </button>
              {canSnapshotMemory && (
                <button
                  type="button"
                  onClick={onSnapshotMemory}
                  className="rounded px-2 py-0.5 text-[11.5px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                >
                  + Rekam Ringkasan Chat
                </button>
              )}
              {config.projectMemory.trim() && (
                <button
                  type="button"
                  onClick={() => onUpdateConfig({ projectMemory: '' })}
                  className="rounded px-2 py-0.5 text-[11.5px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950 dark:hover:text-rose-200"
                >
                  Kosongkan
                </button>
              )}
            </div>
          </div>
          <textarea
            rows={3}
            value={config.projectMemory}
            onChange={(e) => onUpdateConfig({ projectMemory: e.target.value })}
            placeholder="Contoh:&#10;- Gunakan bahasa Indonesia & TypeScript strict&#10;- Warna harus kompatibel Win 7 Chrome 109 (tanpa oklch)&#10;(Level 3 otomatis menambahkan catatan penting dari percakapan ke sini)"
            className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      </div>

      <div>
        <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
          Kapasitas Context Window Chat
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
          Riwayat percakapan tidak lagi dibatasi 16 pesan. Seluruh riwayat chat dan file kode yang dilampirkan akan dikirim ke model hingga batas token yang Anda pilih (maksimal 1.000.000 token, pastikan model OpenRouter yang dipakai mendukung panjang context tersebut).
        </p>
      </div>

      {/* Preset & Slider 1M */}
      <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-slate-700 dark:text-slate-300">
            Batas Konteks Aktif
          </span>
          <span className="font-mono text-[14px] font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
            {config.maxContextTokens.toLocaleString('id-ID')} token
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {CONTEXT_WINDOW_PRESETS.map((p) => {
            const active = config.maxContextTokens === p.value;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => onUpdateConfig({ maxContextTokens: p.value })}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <input
          type="range"
          min={16_000}
          max={1_000_000}
          step={8_000}
          value={config.maxContextTokens}
          onChange={(e) => onUpdateConfig({ maxContextTokens: Number(e.target.value) })}
          className="w-full accent-blue-600"
        />
        <div className="flex justify-between font-mono text-[11px] tabular-nums text-slate-400">
          <span>16K</span>
          <span>500K</span>
          <span>1.000.000</span>
        </div>
      </div>

      {/* Bar Pemakaian Token Saat Ini */}
      <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <span className="font-semibold text-slate-900 dark:text-white">
            Estimasi Pemakaian Saat Ini
          </span>
          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
            {formatTokenCount(cu.totalTokens)} / {formatTokenCount(cu.maxContextTokens)} (
            {cu.percentUsed.toFixed(1)}%)
          </span>
        </div>

        <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            style={{ width: `${Math.max(sysPct, cu.systemTokens > 0 ? 0.6 : 0)}%` }}
            className="bg-slate-500"
            title="System Prompt & Context Memory"
          />
          <div
            style={{ width: `${filesPct}%` }}
            className="bg-blue-600"
            title="File Workspace"
          />
          <div
            style={{ width: `${histPct}%` }}
            className="bg-emerald-500"
            title="Riwayat Chat"
          />
          <div
            style={{ width: `${draftPct}%` }}
            className="bg-amber-500"
            title="Draf Pesan"
          />
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1 text-[12px] sm:grid-cols-6">
          <div>
            <div className="text-slate-500 dark:text-slate-400">System Prompt</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {cu.systemTokens.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Context Memory</div>
            <div className="font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
              {cu.memoryTokens.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Indeks Sandbox</div>
            <div className="font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
              {cu.indexTokens.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">File Terlampir</div>
            <div className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
              {cu.filesTokens.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Riwayat Chat</div>
            <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {cu.historyTokens.toLocaleString('id-ID')}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Draf Pesan</div>
            <div className="font-mono font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {cu.draftTokens.toLocaleString('id-ID')}
            </div>
          </div>
        </div>

        <p className="text-[12px] text-slate-500 dark:text-slate-400">
          Pesan chat yang disertakan:{' '}
          <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
            {cu.includedMessageCount} / {cu.totalMessageCount}
          </span>
          {cu.omittedMessageCount > 0 && (
            <span className="text-amber-600 dark:text-amber-400">
              {' '}
              ({cu.omittedMessageCount} pesan terlama dipangkas karena melebihi batas)
            </span>
          )}
        </p>
      </div>

      {/* Manajemen Konteks File Workspace */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
              Mode Sandbox &amp; Konteks File Workspace
            </div>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              Saat ini {attachedFileCount} dari {totalWorkspaceFiles} file dilampirkan penuh. Dengan Mode Sandbox aktif, semua {totalWorkspaceFiles} file tetap terindeks ringan agar payload hemat token.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onAttachAllFiles}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
            >
              Lampirkan Kode
            </button>
            <button
              type="button"
              onClick={onClearAttachedFiles}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
            >
              Lepas Semua
            </button>
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={config.sandboxIndexMode !== false}
            onChange={(e) => onUpdateConfig({ sandboxIndexMode: e.target.checked })}
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          Aktifkan Mode Sandbox (kirim indeks semua file + biarkan AI membaca file seperlunya)
        </label>
      </div>

      {/* Waktu Tunggu Respons Server (180s - 600s) */}
      <div className="space-y-3 border-t border-slate-200 pt-5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
              Waktu Tunggu Respons Server (Timeout)
            </div>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              Atur batas tunggu sebelum server memutus stream (180 detik hingga 600 detik untuk file atau reasoning panjang).
            </p>
          </div>
          <span className="font-mono text-[13.5px] font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
            {config.serverTimeoutSec || 300} detik
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {SERVER_TIMEOUT_PRESETS.map((preset) => {
            const active = (config.serverTimeoutSec || 300) === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => onUpdateConfig({ serverTimeoutSec: preset.value })}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                }`}
              >
                {preset.label} ({preset.hint})
              </button>
            );
          })}
        </div>
        <input
          type="range"
          min={60}
          max={600}
          step={30}
          value={config.serverTimeoutSec || 300}
          onChange={(e) => onUpdateConfig({ serverTimeoutSec: Number(e.target.value) || 300 })}
          className="w-full accent-indigo-600"
        />
        <div className="flex justify-between font-mono text-[11px] tabular-nums text-slate-400">
          <span>60 dtk</span>
          <span>180 dtk</span>
          <span>300 dtk</span>
          <span>600 dtk (10 mnt)</span>
        </div>
      </div>
    </div>
  );
}
