import { useMemo } from 'react';
import {
  Code2,
  FileDiff,
  ListChecks,
  Paperclip,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { FailedPatchBlockInfo, ProposedFileEdit, WorkspaceFile } from '../types';
import { computeLineDiff, detectLanguageFromPath } from '../lib/diff';
import { applyPatchBlocksToContent } from '../lib/fileParser';
import type { ProposedChangesSummary, RightPanelTab } from '../lib/changesTracker';
import {
  ChangesAssistantPanel,
  type AssistantAiPanelBinding,
} from './ChangesAssistantPanel';

interface EditorAndDiffPanelProps {
  activeTab: RightPanelTab;
  onChangeTab: (tab: RightPanelTab) => void;
  activeFile: WorkspaceFile | null;
  previewEdit: ProposedFileEdit | null;
  onClearPreviewEdit: () => void;
  onApplyPreviewEdit: (edit: ProposedFileEdit) => void;
  onRequestAiFixPatch: (
    edit: ProposedFileEdit,
    liveFailedBlocks?: FailedPatchBlockInfo[]
  ) => void;
  changesSummary: ProposedChangesSummary;
  assistantAi: AssistantAiPanelBinding;
  onApplyTrackedEdit: (messageId: string, edit: ProposedFileEdit) => void;
  onApplyBatchItems: (items: Array<{ messageId: string; edit: ProposedFileEdit }>) => void;
  onRejectEdit: (messageId: string, editId: string) => void;
  onRestoreRejectedEdit: (messageId: string, editId: string) => void;
  onRequestAiFixMultiplePatches: (edits: ProposedFileEdit[]) => void;
  onPreviewTrackedEdit: (edit: ProposedFileEdit) => void;
  onApprovePendingAction?: (prompt: string, targetFiles: string[]) => void;
  onJumpToChatEdit?: (msgId: string, editId: string) => void;
  /** Undo arsip: kembalikan file ke kondisi sebelum perubahan AI diterapkan. */
  onUndoAppliedEdit?: (edit: ProposedFileEdit) => void;
  /** Kirim prompt hasil tanya-jawab asisten ke kotak chat utama. */
  onSendPromptToMainChat?: (prompt: string) => void;
  isStreaming: boolean;
  isAttached: boolean;
  onToggleAttach: (path: string) => void;
  onUpdateFileContent: (path: string, content: string) => void;
  onRevertFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onClose: () => void;
}

export function EditorAndDiffPanel(props: EditorAndDiffPanelProps) {
  const diffTarget = useMemo(() => {
    if (props.previewEdit) {
      const oldText =
        props.activeFile?.path === props.previewEdit.path ? props.activeFile.content : '';
      // Jika usulan ini sudah diterapkan (penuh atau sebagian), jangan simulasikan ulang <search>
      // terhadap isi file terbaru karena teks <search> sudah diganti — tampilkan diff aktual file.
      if (props.previewEdit.applied) {
        const baseText =
          props.activeFile?.path === props.previewEdit.path
            ? props.activeFile.baseContent ?? ''
            : '';
        const newText =
          props.activeFile?.path === props.previewEdit.path && !props.activeFile.deleted
            ? props.activeFile.content
            : '';
        return {
          path: props.previewEdit.path,
          oldText: baseText,
          newText,
          isProposed: true,
          isAlreadyApplied: true,
          isPartialApplied: Boolean(props.previewEdit.partialApplied),
          isPatch: props.previewEdit.action === 'patch',
          patchAppliedCount: props.previewEdit.appliedPatchCount ?? 0,
          patchFailedCount: props.previewEdit.failedPatchCount ?? 0,
          patchError: props.previewEdit.applyError,
          patchFailedBlocks: props.previewEdit.failedBlocks || [],
        };
      }
      if (props.previewEdit.action === 'patch') {
        const patchResult = applyPatchBlocksToContent(
          oldText,
          props.previewEdit.patches || []
        );
        return {
          path: props.previewEdit.path,
          oldText,
          newText: patchResult.content,
          isProposed: true,
          isAlreadyApplied: false,
          isPartialApplied: false,
          isPatch: true,
          patchAppliedCount: patchResult.appliedCount,
          patchFailedCount: patchResult.failedCount,
          patchError: patchResult.firstError,
          patchFailedBlocks: patchResult.failedBlocks,
        };
      }
      return {
        path: props.previewEdit.path,
        oldText,
        newText: props.previewEdit.action === 'delete' ? '' : props.previewEdit.content,
        isProposed: true,
        isAlreadyApplied: false,
        isPartialApplied: false,
        isPatch: false,
        patchAppliedCount: 0,
        patchFailedCount: 0,
        patchError: undefined as string | undefined,
        patchFailedBlocks: [] as FailedPatchBlockInfo[],
      };
    }
    if (!props.activeFile) return null;
    return {
      path: props.activeFile.path,
      oldText: props.activeFile.baseContent ?? '',
      newText: props.activeFile.deleted ? '' : props.activeFile.content,
      isProposed: false,
      isAlreadyApplied: false,
      isPartialApplied: false,
      isPatch: false,
      patchAppliedCount: 0,
      patchFailedCount: 0,
      patchError: undefined as string | undefined,
      patchFailedBlocks: [] as FailedPatchBlockInfo[],
    };
  }, [props.previewEdit, props.activeFile]);

  const diffLines = useMemo(() => {
    if (!diffTarget) return [];
    return computeLineDiff(diffTarget.oldText, diffTarget.newText);
  }, [diffTarget]);

  const diffStats = useMemo(() => {
    let add = 0;
    let del = 0;
    for (const l of diffLines) {
      if (l.type === 'add') add++;
      if (l.type === 'remove') del++;
    }
    return { add, del };
  }, [diffLines]);

  const lineCount = props.activeFile ? props.activeFile.content.split('\n').length : 0;
  const isDirty =
    props.activeFile !== null &&
    (props.activeFile.baseContent === null ||
      props.activeFile.content !== props.activeFile.baseContent);
  const { changesSummary } = props;
  const unresolvedCount = changesSummary.unresolvedItems.length;
  const failedOrPartialCount = changesSummary.failedCount + changesSummary.partialCount;
  const badgeCount = unresolvedCount > 0 ? unresolvedCount : changesSummary.total;

  return (
    <section className="flex h-full min-w-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Header tabs — Perubahan, Editor, dan Diff */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => props.onChangeTab('changes')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
              props.activeTab === 'changes'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            <span>Perubahan</span>
            {badgeCount > 0 ? (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${
                  props.activeTab === 'changes'
                    ? 'bg-slate-100 text-slate-800 dark:bg-white/20 dark:text-white'
                    : failedOrPartialCount > 0
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                    : unresolvedCount > 0
                    ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                }`}
              >
                {badgeCount}
              </span>
            ) : props.assistantAi.latestDigest?.kind === 'confirmation' ? (
              <span className="h-2 w-2 rounded-full bg-amber-500" title="AI utama menunggu konfirmasi" />
            ) : props.assistantAi.isReviewingResponse || props.assistantAi.isAnalyzing ? (
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-500" title="Asisten sedang menganalisa" />
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => props.onChangeTab('editor')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
              props.activeTab === 'editor'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" /> Editor
          </button>
          <button
            type="button"
            onClick={() => props.onChangeTab('diff')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
              props.activeTab === 'diff'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
            }`}
          >
            <FileDiff className="h-3.5 w-3.5" /> Diff
          </button>
        </div>

        <div className="flex items-center gap-2">
          {props.activeTab !== 'changes' && props.activeFile && (
            <span className="truncate font-mono text-[11.5px] text-slate-500 dark:text-slate-400">
              {detectLanguageFromPath(props.activeFile.path)}
            </span>
          )}
          <button
            type="button"
            onClick={props.onClose}
            title="Tutup panel kode"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Panel Perubahan & Asisten Koding */}
      {props.activeTab === 'changes' && (
        <ChangesAssistantPanel
          summary={props.changesSummary}
          assistantAi={props.assistantAi}
          isStreaming={props.isStreaming}
          onPreviewEdit={props.onPreviewTrackedEdit}
          onApplyEdit={props.onApplyTrackedEdit}
          onApplyBatchItems={props.onApplyBatchItems}
          onRejectEdit={props.onRejectEdit}
          onRestoreRejectedEdit={props.onRestoreRejectedEdit}
          onRequestAiFixPatch={(edit) => props.onRequestAiFixPatch(edit)}
          onRequestAiFixMultiplePatches={props.onRequestAiFixMultiplePatches}
          onApprovePendingAction={props.onApprovePendingAction}
          onJumpToChatEdit={props.onJumpToChatEdit}
          onUndoAppliedEdit={props.onUndoAppliedEdit}
          onSendPromptToMainChat={props.onSendPromptToMainChat}
        />
      )}

      {/* Editor View */}
      {props.activeTab === 'editor' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {!props.activeFile ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <Code2 className="h-8 w-8 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-[13px] font-medium text-slate-600 dark:text-slate-300">
                Pilih file dari panel kiri untuk mulai mengedit
              </p>
              <p className="mt-1 text-[12px] text-slate-400">
                Atau minta AI membuat file baru lewat chatbox.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono text-[12px] font-medium text-slate-800 dark:text-slate-200">
                    {props.activeFile.path}
                  </span>
                  {isDirty && (
                    <span className="shrink-0 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      Diubah
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => props.onToggleAttach(props.activeFile!.path)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      props.isAttached
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200'
                        : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                    }`}
                  >
                    <Paperclip className="h-3 w-3" />
                    {props.isAttached ? 'Dilampirkan' : 'Lampirkan'}
                  </button>
                  {isDirty && props.activeFile.baseContent !== null && (
                    <button
                      type="button"
                      onClick={() => props.onRevertFile(props.activeFile!.path)}
                      title="Kembalikan ke versi remote/snapshot"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                    >
                      <RotateCcw className="h-3 w-3" /> Reset
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => props.onDeleteFile(props.activeFile!.path)}
                    title="Hapus file"
                    className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="relative flex min-h-0 flex-1 overflow-hidden bg-slate-50/40 dark:bg-slate-950">
                <div
                  aria-hidden="true"
                  className="hidden select-none overflow-hidden border-r border-slate-200 bg-slate-100/70 px-2.5 py-3 text-right font-mono text-[12px] leading-[1.6] tabular-nums text-slate-400 sm:block dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-600"
                >
                  {Array.from({ length: Math.min(lineCount, 4000) }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  value={props.activeFile.content}
                  onChange={(e) => props.onUpdateFileContent(props.activeFile!.path, e.target.value)}
                  spellCheck={false}
                  className="min-h-0 flex-1 resize-none overflow-auto bg-transparent p-3 font-mono text-[12.5px] leading-[1.6] text-slate-900 focus:outline-none dark:text-slate-100"
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* Diff View */}
      {props.activeTab === 'diff' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {!diffTarget ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <FileDiff className="h-8 w-8 text-slate-300 dark:text-slate-700" />
              <p className="mt-3 text-[13px] font-medium text-slate-600 dark:text-slate-300">
                Belum ada file yang dibandingkan
              </p>
              <p className="mt-1 text-[12px] text-slate-400">
                Pilih file dari daftar perubahan di Pengaturan GitHub atau klik Diff pada usulan AI.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12px] font-medium text-slate-900 dark:text-white">
                    {diffTarget.path}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {diffTarget.isProposed
                        ? diffTarget.isAlreadyApplied
                          ? diffTarget.isPartialApplied
                            ? `Sudah diterapkan sebagian (${diffTarget.patchAppliedCount} cocok, ${diffTarget.patchFailedCount} gagal) · base vs file lokal`
                            : 'Sudah diterapkan · snapshot remote vs file lokal'
                          : diffTarget.isPatch
                            ? `Pratinjau patch parsial (${diffTarget.patchAppliedCount} blok cocok)`
                            : 'Pratinjau usulan AI vs file lokal'
                        : 'Snapshot remote vs file lokal'}
                    </span>
                    <span>·</span>
                    <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      +{diffStats.add}
                    </span>
                    <span className="font-mono tabular-nums text-rose-600 dark:text-rose-400">
                      -{diffStats.del}
                    </span>
                  </div>
                </div>
                {props.previewEdit && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={props.onClearPreviewEdit}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                    >
                      Tutup
                    </button>
                    {diffTarget.isAlreadyApplied ? (
                      <span
                        className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium ${
                          diffTarget.isPartialApplied
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {diffTarget.isPartialApplied ? 'Diterapkan Sebagian' : 'Sudah Diterapkan'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => props.onApplyPreviewEdit(props.previewEdit!)}
                        disabled={diffTarget.isPatch && diffTarget.patchAppliedCount === 0}
                        title={
                          diffTarget.isPatch && diffTarget.patchAppliedCount === 0
                            ? 'Tidak ada blok patch yang cocok dengan isi file saat ini'
                            : undefined
                        }
                        className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 dark:hover:bg-indigo-500"
                      >
                        Terapkan Perubahan
                      </button>
                    )}
                  </div>
                )}
              </div>

              {diffTarget.patchFailedCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  <div className="min-w-0 flex-1">
                    {diffTarget.isAlreadyApplied ? (
                      <>
                        <strong>{diffTarget.patchFailedCount} blok patch gagal diterapkan:</strong>{' '}
                        {diffTarget.patchError || 'Blok tidak ditemukan pada file saat itu.'}
                      </>
                    ) : (
                      <>
                        <strong>{diffTarget.patchFailedCount} blok patch belum cocok:</strong>{' '}
                        {diffTarget.patchError || 'Isi file mungkin sudah berubah sebelumnya.'}
                      </>
                    )}
                  </div>
                  {props.previewEdit && (
                    <button
                      type="button"
                      disabled={props.isStreaming}
                      onClick={() =>
                        props.onRequestAiFixPatch(
                          props.previewEdit!,
                          diffTarget.patchFailedBlocks
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-900/60 whitespace-nowrap"
                    >
                      <Sparkles className="h-3 w-3" />
                      Minta AI Perbaiki
                    </button>
                  )}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-auto bg-white font-mono text-[12px] leading-[1.6] dark:bg-slate-950">
                {diffStats.add === 0 && diffStats.del === 0 ? (
                  <p className="p-6 text-center font-sans text-[12.5px] text-slate-400">
                    Tidak ada perbedaan baris antara versi dasar dan isi saat ini.
                  </p>
                ) : (
                  <table className="w-full border-collapse">
                    <tbody>
                      {diffLines.map((line, idx) => (
                        <tr
                          key={idx}
                          className={
                            line.type === 'add'
                              ? 'bg-emerald-50/90 dark:bg-emerald-950/35'
                              : line.type === 'remove'
                              ? 'bg-rose-50/90 dark:bg-rose-950/35'
                              : ''
                          }
                        >
                          <td className="w-10 select-none border-r border-slate-100 px-2 text-right text-[11px] tabular-nums text-slate-400 dark:border-slate-800/80 dark:text-slate-600">
                            {line.oldLineNo ?? ''}
                          </td>
                          <td className="w-10 select-none border-r border-slate-100 px-2 text-right text-[11px] tabular-nums text-slate-400 dark:border-slate-800/80 dark:text-slate-600">
                            {line.newLineNo ?? ''}
                          </td>
                          <td
                            className={`w-5 select-none text-center font-semibold ${
                              line.type === 'add'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : line.type === 'remove'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-300 dark:text-slate-700'
                            }`}
                          >
                            {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                          </td>
                          <td className="whitespace-pre px-2 text-slate-800 dark:text-slate-200">
                            {line.content}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
