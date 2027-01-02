/**
 * WorkPlanCard — checklist rencana kerja bertahap yang terdeteksi dari jawaban
 * AI utama (Fase 4). Menjawab: "tahap 1 sudah, tahap 2 sudah, ... tahap akhir".
 * Popup "Mulai Tahap N" MENUNGGU KLIK USER — tombol memasukkan prompt pemicu
 * ke kotak chat utama (terkunci saat streaming).
 */
import { CheckCheck, CheckCircle2, Circle, ListTodo, Loader2, Play, X } from 'lucide-react';
import type { AssistantAiPanelBinding } from './assistantTypes';

interface WorkPlanCardProps {
  assistantAi: AssistantAiPanelBinding;
  isMainStreaming: boolean;
}

export function WorkPlanCard({ assistantAi, isMainStreaming }: WorkPlanCardProps) {
  const plan = assistantAi.workPlan;
  if (!plan) return null;

  const doneCount = plan.steps.filter((s) => s.status === 'done').length;
  const pct = Math.round((doneCount / plan.steps.length) * 100);
  const promptStep = assistantAi.planPromptStep;
  // Konsistensi: popup hanya untuk tahap yang BENAR-BENAR belum selesai di plan —
  // sumber yang sama dengan spinner `active` di daftar di bawah.
  const promptStepData =
    promptStep != null
      ? plan.steps.find((s) => s.no === promptStep && s.status !== 'done') ?? null
      : null;

  return (
    <div className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/60 p-2.5 dark:border-sky-800 dark:bg-sky-950/40">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-[11px] font-semibold text-sky-900 dark:text-sky-100">
          <ListTodo className="h-3 w-3" />
          Rencana Kerja ({plan.steps.length} tahap)
          <span className="rounded border border-sky-200 bg-white px-1 py-0.5 font-mono text-[9px] font-medium text-sky-600 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-300">
            {plan.source === 'ai' ? 'AI' : 'lokal'}
          </span>
        </span>
        <div className="flex items-center gap-1">
          <span className="font-mono text-[10px] font-bold tabular-nums text-sky-700 dark:text-sky-300">
            {doneCount}/{plan.steps.length}
          </span>
          <button
            type="button"
            onClick={assistantAi.onClearWorkPlan}
            title="Hapus rencana kerja"
            className="rounded p-0.5 text-sky-400 hover:bg-sky-100 hover:text-sky-700 dark:hover:bg-sky-900"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Progres tahapan */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-sky-100 dark:bg-sky-900">
        <div
          className="h-full bg-sky-500 transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>

      <ul className="space-y-0.5">
        {plan.steps.map((s) => (
          <li
            key={s.no}
            className={`flex items-start gap-1.5 rounded-md px-1.5 py-1 text-[11px] leading-snug ${
              s.status === 'active'
                ? 'bg-white font-medium text-sky-900 ring-1 ring-inset ring-sky-300 dark:bg-sky-950 dark:text-sky-100 dark:ring-sky-700'
                : 'text-sky-900/85 dark:text-sky-100/85'
            }`}
          >
            {s.status === 'done' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : s.status === 'active' ? (
              <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-sky-600 dark:text-sky-400" />
            ) : (
              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300 dark:text-sky-700" />
            )}
            <span className={s.status === 'done' ? 'line-through opacity-70' : ''}>
              <strong className="font-semibold">Tahap {s.no}:</strong> {s.title}
            </span>
            {/* Sinyal C: penanda selesai manual untuk tahap tanpa usulan file
                (refactor, dokumentasi, verifikasi) agar plan bisa benar-benar tuntas. */}
            {s.status === 'active' && (
              <button
                type="button"
                title="Tandai tahap ini selesai"
                onClick={() => assistantAi.onCompletePlanStep(s.no)}
                className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900"
              >
                <CheckCheck className="h-2.5 w-2.5" />
                Tandai selesai
              </button>
            )}
          </li>
</parameter>
        ))}
      </ul>

      {/* POPUP "Mulai Tahap N" — menunggu klik user (tidak auto-kirim) */}
      {promptStepData && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-sky-300 bg-white px-2 py-1.5 dark:border-sky-700 dark:bg-slate-900">
          <span className="min-w-0 flex-1 text-[10.5px] leading-snug text-sky-900 dark:text-sky-100">
            <strong>Mulai Tahap {promptStepData.no}</strong> — {promptStepData.title}?
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={assistantAi.onDismissPlanPrompt}
              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              Nanti
            </button>
            <button
              type="button"
              disabled={isMainStreaming}
              title={
                isMainStreaming
                  ? 'Chat utama sedang streaming — tunggu selesai dulu'
                  : 'Masukkan prompt pemicu tahap ini ke kotak chat utama'
              }
              onClick={() =>
                assistantAi.onStartPlanStep(promptStepData.no, promptStepData.title)
              }
              className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              Mulai
            </button>
          </div>
        </div>
      )}
    </div>
  );
}