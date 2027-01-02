/**
 * TrackedChangeCard — kartu satu usulan perubahan di antrean:
 * badge status/verdict/sensitif, baris peringatan lint lokal, error patch,
 * dan tombol aksi (Diff, Chat, Tolak, Perbaiki AI, Setujui & Terapkan).
 */
import {
  AlertTriangle,
  Ban,
  FileDiff,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { AssistantAiItemAdvice, ProposedFileEdit } from '../../types';
import type { TrackedProposedChange } from '../../lib/changesTracker';
import { isSensitivePath, sensitivePathLabel } from '../../lib/assistantLint';
import type { LocalLintFinding } from '../../lib/assistantLint';
import { getActionLabel, renderStatusIcon, STATUS_META, VERDICT_META } from './assistantShared';

interface TrackedChangeCardProps {
  item: TrackedProposedChange;
  isNext: boolean;
  isFocused: boolean;
  itemAdvice?: AssistantAiItemAdvice;
  lintFindings: LocalLintFinding[];
  isStreaming: boolean;
  onJumpToChatEdit?: (msgId: string, editId: string) => void;
  onPreviewEdit: (edit: ProposedFileEdit) => void;
  onApplyEdit: (messageId: string, edit: ProposedFileEdit) => void;
  onRejectEdit: (messageId: string, editId: string) => void;
  onRestoreRejectedEdit: (messageId: string, editId: string) => void;
  onRequestAiFixPatch: (edit: ProposedFileEdit) => void;
}

export function TrackedChangeCard({
  item,
  isNext,
  isFocused,
  itemAdvice,
  lintFindings,
  isStreaming,
  onJumpToChatEdit,
  onPreviewEdit,
  onApplyEdit,
  onRejectEdit,
  onRestoreRejectedEdit,
  onRequestAiFixPatch,
}: TrackedChangeCardProps) {
  // Usulan 'applied' tidak pernah masuk daftar kartu ini (disaring di parent);
  // fallback ke 'pending' hanya untuk memuaskan tipe.
  const status = item.status === 'applied' ? ('pending' as const) : item.status;
  const meta = STATUS_META[status];
  const action = getActionLabel(item.edit);
  const isFailedOrPartial = status === 'failed' || status === 'partial';
  const verdictMeta = itemAdvice ? VERDICT_META[itemAdvice.verdict] : null;
  const itemLint = lintFindings.filter((f) => f.order === item.order);
  const isSensitive = isSensitivePath(item.edit.path);

  return (
    <div
      id={`tracked-change-${item.order}`}
      className={`rounded-xl border p-2.5 transition-colors ${meta.rowBorderClass} ${
        isFocused
          ? 'bg-amber-50/60 ring-1 ring-inset ring-amber-400 dark:bg-amber-950/30 dark:ring-amber-600'
          : isNext
          ? 'bg-indigo-50/40 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-950/25 dark:ring-indigo-700'
          : 'bg-white dark:bg-slate-950'
      }`}
    >
      <div className="flex items-start gap-2">
        <div className="mt-0.5">{renderStatusIcon(status)}</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10.5px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
              #{item.order}
            </span>
            <span className={`font-mono text-[10px] font-semibold ${action.colorClass}`}>
              {action.text}
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
            >
              {meta.label}
            </span>
            {verdictMeta && status !== 'rejected' && (
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${verdictMeta.className}`}
              >
                {verdictMeta.label}
              </span>
            )}
            {isSensitive && (
              <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                <ShieldAlert className="h-2.5 w-2.5" />
                Sensitif · {sensitivePathLabel(item.edit.path)}
              </span>
            )}
          </div>
          <div className="mt-1 break-all font-mono text-[12px] font-medium text-slate-900 dark:text-slate-100">
            {item.edit.path}
          </div>
          {itemAdvice && status !== 'rejected' && (
            <p className="mt-1 flex items-start gap-1 text-[11px] leading-snug text-indigo-700 dark:text-indigo-300">
              <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{itemAdvice.tip}</span>
            </p>
          )}
          {itemLint.length > 0 && status !== 'rejected' && (
            <div className="mt-1 space-y-0.5">
              {itemLint.map((f, idx) => (
                <p
                  key={idx}
                  className={`flex items-start gap-1 text-[11px] leading-snug ${
                    f.severity === 'error'
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>
                    <strong className="font-semibold">Lint:</strong> {f.message}
                  </span>
                </p>
              ))}
            </div>
          )}
          {item.edit.applyError && isFailedOrPartial && (
            <p className="mt-1 text-[11px] leading-snug text-rose-700 dark:text-rose-300">
              {item.edit.applyError}
            </p>
          )}
          {status === 'partial' && (
            <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
              {item.edit.appliedPatchCount ?? 0} blok cocok,{' '}
              {item.edit.failedPatchCount ?? 0} blok gagal diterapkan.
            </p>
          )}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800/80">
        {onJumpToChatEdit && (
          <button
            type="button"
            onClick={() => onJumpToChatEdit(item.msgId, item.edit.id)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <MessageSquare className="h-3 w-3" />
            Chat
          </button>
        )}
        <button
          type="button"
          onClick={() => onPreviewEdit(item.edit)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 whitespace-nowrap"
        >
          <FileDiff className="h-3 w-3" />
          Diff
        </button>

        {status === 'rejected' ? (
          <button
            type="button"
            onClick={() => onRestoreRejectedEdit(item.msgId, item.edit.id)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
          >
            <RotateCcw className="h-3 w-3" />
            Buka Kembali
          </button>
        ) : (
          <>
            {status === 'pending' && (
              <button
                type="button"
                onClick={() => onRejectEdit(item.msgId, item.edit.id)}
                title="Tolak usulan ini — file tidak akan diterapkan ke proyek"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-rose-800 dark:hover:text-rose-300 whitespace-nowrap"
              >
                <Ban className="h-3 w-3" />
                Tolak
              </button>
            )}
            {isFailedOrPartial && (
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => onRequestAiFixPatch(item.edit)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium disabled:opacity-50 whitespace-nowrap ${
                  status === 'partial'
                    ? 'border-amber-300 bg-white text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200'
                    : 'border-rose-300 bg-white text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Perbaiki AI
              </button>
            )}
            {status !== 'partial' && (
              <button
                type="button"
                onClick={() => onApplyEdit(item.msgId, item.edit)}
                className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
              >
                {status === 'failed' ? 'Coba Lagi' : 'Setujui & Terapkan'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}