/**
 * AssistantFollowUpChat — thread mini tanya-jawab dengan Asisten di dalam
 * Laporan Review AI. User bisa bertanya "kenapa #4 ditolak?" atau minta
 * perbaikan; jawaban asisten boleh memuat baris "PROMPT: ..." yang bisa
 * dikirim ke chat utama dengan satu klik (terkunci selama chat utama streaming).
 */
import { useMemo, useState } from 'react';
import { Loader2, MessageSquare, Send, Square, X, Zap } from 'lucide-react';
import type { AssistantAiPanelBinding } from './assistantTypes';
import { isSensitivePath } from '../../lib/assistantLint';

interface AssistantFollowUpChatProps {
  assistantAi: AssistantAiPanelBinding;
  itemPaths?: Record<number, string>;
  isMainStreaming: boolean;
  onSendPromptToMainChat?: (prompt: string) => void;
}

interface QuickChip {
  key: string;
  label: string;
  question: string;
  itemOrder?: number;
}

/** Batasi jumlah chip agar baris saran tidak memakan panel. */
const MAX_CHIPS = 4;

/** Susun saran pertanyaan cepat dari laporan review + lint lokal yang sudah ada. */
function buildQuickChips(
  assistantAi: AssistantAiPanelBinding,
  itemPaths: Record<number, string> = {}
): QuickChip[] {
  const chips: QuickChip[] = [];
  const advice = assistantAi.advice;

  if (advice) {
    // 1) Item dengan verdict reject — pertanyaan paling umum: "kenapa ditolak?"
    for (const it of advice.items) {
      if (it.verdict === 'reject' && chips.length < MAX_CHIPS) {
        const itemPath = itemPaths[it.order] || `#${it.order}`;
        chips.push({
          key: `rej-${it.order}`,
          label: `Kenapa #${it.order} ditolak?`,
          question: `Kenapa item #${it.order} (${itemPath}) kamu tolak? Jelaskan masalah utamanya.`,
          itemOrder: it.order,
        });
      }
    }
    // 2) Item verdict review — minta penjelasan risiko.
    for (const it of advice.items) {
      if (it.verdict === 'review' && chips.length < MAX_CHIPS) {
        const itemPath = itemPaths[it.order] || `#${it.order}`;
        chips.push({
          key: `rev-${it.order}`,
          label: `Apa risiko #${it.order}?`,
          question: `Apa risiko item #${it.order} (${itemPath}) yang perlu saya periksa sebelum menyetujui?`,
          itemOrder: it.order,
        });
      }
    }
    // 3) File sensitif pada laporan — jelaskan guardrail.
    for (const it of advice.items) {
      const itemPath = itemPaths[it.order] || '';
      if (itemPath && isSensitivePath(itemPath) && chips.length < MAX_CHIPS) {
        chips.push({
          key: `sens-${it.order}`,
          label: `Kenapa #${it.order} sensitif?`,
          question: `Kenapa file #${it.order} (${itemPath}) ditandai sensitif dan apa dampaknya bila diterapkan?`,
          itemOrder: it.order,
        });
      }
    }
  }

  // 4) Temuan lint error — minta penjelasan perbaikan.
  for (const f of assistantAi.lintFindings) {
    if (f.severity === 'error' && chips.length < MAX_CHIPS) {
      chips.push({
        key: `lint-${f.order}-${chips.length}`,
        label: `Jelaskan lint #${f.order}`,
        question: `Jelaskan temuan lint pada #${f.order}: ${f.message} Bagaimana cara memperbaikinya?`,
        itemOrder: f.order,
      });
    }
  }

  // 5) Chip generik — progres & langkah berikutnya.
  if (chips.length < MAX_CHIPS) {
    chips.push({
      key: 'progress',
      label: 'Jelaskan progres',
      question: 'Jelaskan progres rencana kerja sejauh ini dan apa yang masih tersisa.',
    });
  }
  if (chips.length < MAX_CHIPS) {
    chips.push({
      key: 'next',
      label: 'Apa langkah berikutnya?',
      question: 'Apa langkah berikutnya yang sebaiknya saya lakukan sekarang?',
    });
  }

  return chips.slice(0, MAX_CHIPS);
}

/** Pisahkan baris "PROMPT: ..." dari isi jawaban asisten. */
function splitPromptLine(content: string): { body: string; prompt: string | null } {
  const match = content.match(/^PROMPT:\s*(.+)$/m);
  if (!match) return { body: content, prompt: null };
  return { body: content.replace(/^PROMPT:\s*.+$/m, '').trim(), prompt: match[1].trim() };
}

export function AssistantFollowUpChat({
  assistantAi,
  itemPaths,
  isMainStreaming,
  onSendPromptToMainChat,
}: AssistantFollowUpChatProps) {
  const [draft, setDraft] = useState('');
  const budgetLocked = assistantAi.budgetExhausted;
  // Chip saran hanya relevan saat thread masih kosong (sebagai pemantik);
  // setelah ada percakapan, ruang panel lebih baik dipakai riwayat.
  const quickChips = useMemo(
    () =>
      assistantAi.followUpMessages.length === 0 && !budgetLocked && !assistantAi.isAskingFollowUp
        ? buildQuickChips(assistantAi, itemPaths)
        : [],
    [assistantAi, budgetLocked, itemPaths]
  );

  const submit = () => {
    const q = draft.trim();
    if (!q || assistantAi.isAskingFollowUp || budgetLocked) return;
    setDraft('');
    assistantAi.onAskFollowUp(q);
  };

  return (
    <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-800 dark:text-slate-100">
          <MessageSquare className="h-3 w-3" />
          Tanya Asisten
        </span>
        {assistantAi.followUpMessages.length > 0 && (
          <button
            type="button"
            onClick={assistantAi.onClearFollowUps}
            title="Hapus riwayat tanya-jawab"
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Riwayat percakapan */}
      {assistantAi.followUpMessages.length > 0 && (
        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
          {assistantAi.followUpMessages.map((m) => {
            if (m.role === 'user') {
              return (
                <p
                  key={m.id}
                  className="ml-4 rounded-lg rounded-tr-sm bg-indigo-600 px-2.5 py-1.5 text-[11.5px] leading-snug text-white"
                >
                  {m.content}
                </p>
              );
            }
            const { body, prompt } = splitPromptLine(m.content);
            return (
              <div
                key={m.id}
                className="mr-4 rounded-lg rounded-tl-sm border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <p className="whitespace-pre-wrap text-[11.5px] leading-snug text-slate-700 dark:text-slate-200">
                  {body}
                </p>
                {prompt && onSendPromptToMainChat && (
                  <button
                    type="button"
                    disabled={isMainStreaming}
                    title={
                      isMainStreaming
                        ? 'Chat utama sedang streaming — tunggu selesai dulu'
                        : 'Masukkan perintah ini ke kotak chat utama'
                    }
                    onClick={() => onSendPromptToMainChat(prompt)}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Zap className="h-2.5 w-2.5 fill-current" />
                    Kirim ke Chat Utama
                  </button>
                )}
              </div>
            );
          })}
          {assistantAi.isAskingFollowUp && (
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              Asisten sedang menjawab...
            </p>
          )}
        </div>
      )}

      {assistantAi.followUpError && (
        <p className="rounded-md border border-rose-200 bg-rose-50/70 px-2 py-1 text-[10.5px] leading-snug text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          {assistantAi.followUpError}
        </p>
      )}

      {/* Quick-chips pertanyaan (Fase 3) — pemantik tanpa mengetik */}
      {quickChips.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {quickChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => assistantAi.onAskFollowUp(chip.question, chip.itemOrder)}
              className="rounded-full border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-[10.5px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200 dark:hover:bg-indigo-900"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Input pertanyaan */}
      <div className="flex items-end gap-1.5">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          placeholder={
            budgetLocked
              ? 'Mode hemat aktif — naikkan batas token di Opsi Cepat'
              : 'Contoh: kenapa #4 ditolak?'
          }
          disabled={budgetLocked}
          className="max-h-24 min-h-[30px] flex-1 resize-y rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11.5px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        {assistantAi.isAskingFollowUp ? (
          <button
            type="button"
            onClick={assistantAi.onStopFollowUp}
            title="Hentikan jawaban"
            className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Square className="h-3 w-3 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={!draft.trim() || budgetLocked}
            title="Kirim pertanyaan"
            className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Send className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}