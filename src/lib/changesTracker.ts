/**
 * changesTracker — sumber kebenaran tunggal untuk melacak seluruh perubahan file
 * yang diusulkan AI di sepanjang percakapan (dipakai oleh panel Perubahan &
 * Asisten Koding, modal Arsip Perbaikan, serta ringkasan di ChatPanel).
 *
 * Aturan deduplikasi & status:
 * - Urutan daftar (#1..#N) mengikuti kemunculan pertama setiap path file.
 * - Jika AI mengirim usulan baru untuk path yang sama di pesan berikutnya, status
 *   dan objek edit pada path tersebut diperbarui ke usulan terbaru.
 * - Edit yang ditolak user (`status === 'rejected'`) dikecualikan dari `unresolvedItems`
 *   dan `pendingItems` sehingga TIDAK pernah diterapkan atau didorong sebagai langkah berikut.
 * - Edit yang sudah diterapkan bersih (`status === 'applied'`) masuk ke `appliedItems` (Arsip).
 */
import type { ChatMessage, ProposedFileEdit } from '../types';

export type RightPanelTab = 'changes' | 'editor' | 'diff';

export type TrackedChangeStatus = 'pending' | 'applied' | 'partial' | 'failed' | 'rejected';

export interface TrackedProposedChange {
  /** Nomor urut tetap (1-based) mengikuti kemunculan pertama path di chat. */
  order: number;
  msgId: string;
  /** Nomor urut pesan assistant yang memuat edit terbaru (1-based). */
  msgNumber: number;
  edit: ProposedFileEdit;
  status: TrackedChangeStatus;
}

export interface ProposedChangesSummary {
  items: TrackedProposedChange[];
  total: number;
  appliedCount: number;
  pendingCount: number;
  partialCount: number;
  failedCount: number;
  rejectedCount: number;
  /** Item aktif untuk antrean utama (selain yang sudah masuk arsip diterapkan bersih). */
  activeItems: TrackedProposedChange[];
  appliedItems: TrackedProposedChange[];
  pendingItems: TrackedProposedChange[];
  failedItems: TrackedProposedChange[];
  rejectedItems: TrackedProposedChange[];
  /** Pending + gagal/sebagian saja (tidak termasuk arsip maupun ditolak). */
  unresolvedItems: TrackedProposedChange[];
  /** Item pertama yang perlu tindakan pengguna sekarang. */
  nextActionItem: TrackedProposedChange | null;
  /** Item berikutnya setelah nextActionItem (untuk petunjuk langkah berantai). */
  followingItem: TrackedProposedChange | null;
}

export function getEditStatus(edit: ProposedFileEdit): TrackedChangeStatus {
  if (edit.applied) {
    return edit.partialApplied ? 'partial' : 'applied';
  }
  if (edit.rejected) {
    return 'rejected';
  }
  return edit.applyError ? 'failed' : 'pending';
}

export function collectProposedChanges(messages: ChatMessage[]): ProposedChangesSummary {
  const orderedPaths: string[] = [];
  const latestByPath = new Map<
    string,
    { msgId: string; msgNumber: number; edit: ProposedFileEdit; status: TrackedChangeStatus }
  >();

  let assistantSeq = 0;
  for (const msg of messages) {
    if (msg.role !== 'assistant') continue;
    assistantSeq++;
    const edits = msg.proposedEdits;
    if (!edits || edits.length === 0) continue;

    for (const edit of edits) {
      if (!latestByPath.has(edit.path)) {
        orderedPaths.push(edit.path);
      }
      latestByPath.set(edit.path, {
        msgId: msg.id,
        msgNumber: assistantSeq,
        edit,
        status: getEditStatus(edit),
      });
    }
  }

  const items: TrackedProposedChange[] = orderedPaths.map((path, idx) => {
    const entry = latestByPath.get(path)!;
    return {
      order: idx + 1,
      msgId: entry.msgId,
      msgNumber: entry.msgNumber,
      edit: entry.edit,
      status: entry.status,
    };
  });

  const activeItems: TrackedProposedChange[] = [];
  const appliedItems: TrackedProposedChange[] = [];
  const pendingItems: TrackedProposedChange[] = [];
  const failedItems: TrackedProposedChange[] = [];
  const rejectedItems: TrackedProposedChange[] = [];
  let partialCount = 0;
  let failedCount = 0;

  for (const item of items) {
    if (item.status === 'applied') {
      appliedItems.push(item);
      continue;
    }
    activeItems.push(item);
    if (item.status === 'pending') {
      pendingItems.push(item);
    } else if (item.status === 'rejected') {
      rejectedItems.push(item);
    } else if (item.status === 'partial') {
      partialCount++;
      failedItems.push(item);
    } else {
      failedCount++;
      failedItems.push(item);
    }
  }

  const unresolvedItems = [...pendingItems, ...failedItems];
  const nextActionItem = unresolvedItems[0] ?? null;
  const followingItem = unresolvedItems[1] ?? null;

  return {
    items,
    total: items.length,
    appliedCount: appliedItems.length,
    pendingCount: pendingItems.length,
    partialCount,
    failedCount,
    rejectedCount: rejectedItems.length,
    activeItems,
    appliedItems,
    pendingItems,
    failedItems,
    rejectedItems,
    unresolvedItems,
    nextActionItem,
    followingItem,
  };
}

/**
 * Mengambil hanya item gagal / diterapkan sebagian yang masih aktif.
 */
export function collectUnresolvedFailedEdits(
  messages: ChatMessage[],
  dismissedIds?: ReadonlySet<string>
): TrackedProposedChange[] {
  const { failedItems } = collectProposedChanges(messages);
  if (!dismissedIds || dismissedIds.size === 0) return failedItems;
  return failedItems.filter((item) => !dismissedIds.has(item.edit.id));
}
