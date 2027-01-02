/**
 * AppliedArchiveModal — modal Arsip Perbaikan yang SUDAH diterapkan ke workspace.
 * Menjaga panel Perubahan tetap ringkas, sekaligus memberi tombol untuk menganalisa
 * hasil perbaikan terapan dengan Asisten Koding AI.
 */
import { useEffect } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileDiff,
  Loader2,
  MessageSquare,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type {
  AssistantAlignmentStatus,
  AssistantArchiveAudit,
  ProposedFileEdit,
} from '../types';
import type { TrackedProposedChange } from '../lib/changesTracker';

interface AppliedArchiveModalProps {
  open: boolean;
  onClose: () => void;
  appliedItems: TrackedProposedChange[];
  audit: AssistantArchiveAudit | null;
  isAuditing: boolean;
  auditError: string | null;
  onRunAudit: () => void;
  onClearAudit: () => void;
  effectiveModelLabel: string;
  onPreviewEdit: (edit: ProposedFileEdit) => void;
  onJumpToChatEdit?: (msgId: string, editId: string) => void;
  /** Undo arsip: kembalikan file ke kondisi sebelum perubahan diterapkan. */
  onUndoItem?: (item: TrackedProposedChange) => void;
}

const ALIGNMENT_META: Record<
  AssistantAlignmentStatus,
  { label: string; className: string }
> = {
  on_track: {
    label: 'Sesuai rencana',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  partial_drift: {
    label: 'Agak melenceng',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  hallucinating: {
    label: 'Terindikasi halu / melenceng',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

export function AppliedArchiveModal({
  open,
  onClose,
  appliedItems,
  audit,
  isAuditing,
  auditError,
  onRunAudit,
  onClearAudit,
  effectiveModelLabel,
  onPreviewEdit,
  onJumpToChatEdit,
  onUndoItem,
}: AppliedArchiveModalProps) {
  // Aksesibilitas keyboard (3.13): Escape menutup modal. Hook harus sebelum
  // early-return `if (!open)` agar urutan hooks tetap konsisten.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Arsip Perbaikan yang Sudah Diterapkan"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400">
              <Archive className="h-4 w-4" />
            </span>
            <div>
              <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                Arsip Perbaikan Diterapkan ({appliedItems.length})
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                File yang sudah bersih diterapkan ke workspace lokal Anda.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isAuditing || appliedItems.length === 0}
              onClick={onRunAudit}
              title={`Analisa arsip perbaikan memakai ${effectiveModelLabel}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
            >
              {isAuditing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {isAuditing
                ? 'Menganalisa...'
                : audit
                ? 'Analisa Ulang Arsip'
                : 'Analisa dengan Asisten AI'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {auditError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300">
              {auditError}
            </div>
          )}

          {/* Hasil Analisa Arsip oleh Asisten AI */}
          {audit && (
            <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 text-[12px] dark:border-indigo-900 dark:bg-indigo-950/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 font-semibold text-indigo-800 dark:text-indigo-200">
                    <Sparkles className="h-3.5 w-3.5" />
                    Laporan Audit Arsip AI
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10.5px] font-semibold ${
                      ALIGNMENT_META[audit.alignmentStatus].className
                    }`}
                  >
                    {ALIGNMENT_META[audit.alignmentStatus].label}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {audit.totalTokens !== undefined && (
                    <span className="font-mono text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                      {audit.totalTokens.toLocaleString('id-ID')} tok
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={onClearAudit}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {audit.alignmentStatus !== 'on_track' && audit.hallucinationWarning && (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
                    audit.alignmentStatus === 'hallucinating'
                      ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200'
                      : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-200'
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{audit.hallucinationWarning}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <p className="leading-relaxed text-slate-800 dark:text-slate-100">
                  <strong>Rangkuman:</strong> {audit.summary}
                </p>
                <p className="leading-relaxed text-slate-700 dark:text-slate-200">
                  <strong>Dampak:</strong> {audit.impactSummary}
                </p>
              </div>

              {/* Progres Rencana Kerja */}
              <div className="space-y-1 rounded-lg border border-indigo-200/80 bg-white/90 p-2.5 dark:border-indigo-800 dark:bg-slate-900">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Progres rencana kerja
                  </span>
                  <span className="font-mono font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                    {audit.planProgressPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full bg-indigo-600 transition-all"
                    style={{ width: `${audit.planProgressPct}%` }}
                  />
                </div>
                {audit.planProgressNote && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {audit.planProgressNote}
                  </p>
                )}
              </div>

              {audit.followUpSuggestions.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Saran tindak lanjut:
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-slate-600 dark:text-slate-300">
                    {audit.followUpSuggestions.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Daftar file di Arsip */}
          {appliedItems.length === 0 ? (
            <p className="py-8 text-center text-[12.5px] text-slate-400">
              Belum ada perbaikan yang selesai diterapkan.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
              {appliedItems.map((item) => (
                <div
                  key={`${item.order}-${item.edit.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[12px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="font-mono text-[10.5px] font-bold tabular-nums text-slate-400">
                      #{item.order}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {item.edit.action === 'delete'
                        ? 'HAPUS'
                        : item.edit.action === 'patch'
                        ? `PATCH · ${item.edit.patches?.length || 1}`
                        : 'SIMPAN'}
                    </span>
                    <span className="truncate font-mono text-slate-900 dark:text-slate-100">
                      {item.edit.path}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {onUndoItem && (
                      <button
                        type="button"
                        onClick={() => {
                          onUndoItem(item);
                          onClose();
                        }}
                        title="Kembalikan file ke kondisi sebelum perubahan ini diterapkan"
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-amber-600 hover:bg-amber-50 hover:text-amber-800 dark:text-amber-400 dark:hover:bg-amber-950"
                      >
                        <Undo2 className="h-3 w-3" />
                        Batalkan
                      </button>
                    )}
                    {onJumpToChatEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          onJumpToChatEdit(item.msgId, item.edit.id);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <MessageSquare className="h-3 w-3" />
                        Chat
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onPreviewEdit(item.edit);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950"
                    >
                      <FileDiff className="h-3 w-3" />
                      Lihat Diff
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
