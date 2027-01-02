/**
 * assistantShared — meta tampilan bersama komponen Asisten Koding:
 * peta status/verdict/alignment, label aksi edit, dan ikon status.
 */
import { AlertTriangle, Ban, Circle } from 'lucide-react';
import type {
  AssistantAlignmentStatus,
  AssistantItemVerdict,
  AssistantResponseVerdict,
  ProposedFileEdit,
} from '../../types';
import type { TrackedChangeStatus } from '../../lib/changesTracker';

export type ChangeFilter = 'active' | 'pending' | 'failed' | 'rejected';

export const STATUS_META: Record<
  Exclude<TrackedChangeStatus, 'applied'>,
  { label: string; badgeClass: string; rowBorderClass: string }
> = {
  pending: {
    label: 'Menunggu persetujuan',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-800',
    rowBorderClass: 'border-slate-200 dark:border-slate-800',
  },
  partial: {
    label: 'Sebagian gagal',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
    rowBorderClass: 'border-amber-200 dark:border-amber-900',
  },
  failed: {
    label: 'Gagal',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
    rowBorderClass: 'border-rose-200 dark:border-rose-900',
  },
  rejected: {
    label: 'Ditolak',
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    rowBorderClass: 'border-slate-200 bg-slate-50/60 opacity-85 dark:border-slate-800',
  },
};

export const ALIGNMENT_META: Record<
  AssistantAlignmentStatus,
  { label: string; className: string }
> = {
  on_track: {
    label: 'Sesuai Rencana',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  partial_drift: {
    label: 'Agak Melenceng',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  hallucinating: {
    label: 'Terindikasi Halu',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

export const VERDICT_META: Record<AssistantItemVerdict, { label: string; className: string }> = {
  approve: {
    label: 'Saran: Setujui',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  review: {
    label: 'Saran: Periksa',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  reject: {
    label: 'Saran: Tolak / Perbaiki',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

export const RESPONSE_VERDICT_META: Record<
  AssistantResponseVerdict,
  { label: string; className: string }
> = {
  proceed: {
    label: 'Aman Lanjut',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  caution: {
    label: 'Hati-hati',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  clarify: {
    label: 'Tunggu Konfirmasi',
    className:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-800',
  },
  halt: {
    label: 'Hentikan / Cek',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

export function getActionLabel(edit: ProposedFileEdit): { text: string; colorClass: string } {
  if (edit.action === 'delete') {
    return { text: 'HAPUS', colorClass: 'text-rose-600 dark:text-rose-400' };
  }
  if (edit.action === 'patch') {
    return {
      text: `PATCH · ${edit.patches?.length || 1}`,
      colorClass: 'text-indigo-600 dark:text-indigo-400',
    };
  }
  return { text: 'SIMPAN', colorClass: 'text-emerald-600 dark:text-emerald-400' };
}

export function renderStatusIcon(status: Exclude<TrackedChangeStatus, 'applied'>) {
  if (status === 'rejected') {
    return <Ban className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />;
  }
  if (status === 'partial') {
    return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  if (status === 'failed') {
    return <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />;
  }
  return <Circle className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />;
}