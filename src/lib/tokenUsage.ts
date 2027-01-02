/**
 * tokenUsage — akumulasi & format pemakaian token sesi chat.
 * Sumber data: field `usage` pada setiap pesan ChatMessage (promptTokens = masuk,
 * completionTokens = keluar) yang dikirim API per respons.
 */

export interface SessionTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** Jumlahkan pemakaian token seluruh pesan sesi (masuk + keluar). */
export function sumSessionTokenUsage(
  messages: { usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } }[]
): SessionTokenUsage {
  let promptTokens = 0;
  let completionTokens = 0;
  for (const m of messages) {
    promptTokens += m.usage?.promptTokens ?? 0;
    completionTokens += m.usage?.completionTokens ?? 0;
  }
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
}

/**
 * Format ringkas: 940 → "940", 12.500 → "12,5K", 1.240.000 → "1,2M".
 * Desimal dibuang bila bulat ("2M", bukan "2,0M").
 */
export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return String(Math.round(n));
  const units: { limit: number; suffix: string }[] = [
    { limit: 1_000_000_000, suffix: 'M' }, // ≥1 miliar tetap skala M (mis. 1.500M)
    { limit: 1_000_000, suffix: 'M' },
    { limit: 1_000, suffix: 'K' },
  ];
  for (const { limit, suffix } of units) {
    if (n >= limit) {
      const value = n / limit;
      const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
      const text = rounded.toString().replace('.', ',');
      return `${text}${suffix}`;
    }
  }
  return String(Math.round(n));
}