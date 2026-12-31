/**
 * promptEnhancer — memperkaya perintah atau menggabungkan input pengguna
 * dengan preset prompt secara cerdas agar instruksi ke model AI lebih terstruktur,
 * spesifik, dan optimal.
 */
import { sendOpenRouterPayload } from '../lib/api';
import type { OpenRouterConfig } from '../types';

export async function enhanceUserPrompt(params: {
  config: OpenRouterConfig;
  currentInput: string;
  selectedPresetPrompt?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { config, currentInput, selectedPresetPrompt } = params;
  const rawInput = currentInput.trim();
  const baseTemplate = selectedPresetPrompt?.trim() || '';

  if (!rawInput && !baseTemplate) return '';

  const apiKey = config.apiKey.trim();
  if (apiKey || config.hasSheetApiKey || config.secretEnvName) {
    const enhanceInstruction = [
      'Anda adalah AI Prompt Engineering Expert.',
      'Tugas Anda adalah memperkaya, merapikan, dan menyempurnakan perintah (prompt) pengguna agar menjadi instruksi yang sangat presisi, terstruktur (memiliki Konteks, Tugas, dan Aturan yang jelas), serta optimal untuk dikirim ke model AI developer.',
      baseTemplate
        ? `Pengguna ingin menggabungkan draf input mereka dengan template preset berikut:\nTemplate Preset:\n"""\n${baseTemplate}\n"""`
        : '',
      rawInput
        ? `Catatan/Ide tambahan dari pengguna:\n"""\n${rawInput}\n"""`
        : 'Sempurnakan dan jadikan template di atas siap pakai tanpa placeholder kosong.',
      'Aturan Output:',
      '1. Hasilkan HANYA teks prompt akhir yang sudah disempurnakan (tanpa basa-basi pengantar atau penutup).',
      '2. Pertahankan bahasa Indonesia yang profesional dan lugas.',
      '3. Buat instruksi sejelas mungkin agar model AI langsung mengerti tanpa bertanya balik.',
    ].filter(Boolean).join('\n\n');

    const payload = {
      model: config.model || 'google/gemini-2.5-flash',
      temperature: 0.4,
      max_tokens: 2000,
      stream: false,
      messages: [
        {
          role: 'system',
          content: 'Anda adalah prompt engineer yang menghasilkan prompt tingkat lanjut.',
        },
        {
          role: 'user',
          content: enhanceInstruction,
        },
      ],
    };

    try {
      let accumulated = '';
      const result = await sendOpenRouterPayload(
        apiKey,
        config.endpoint,
        payload,
        {},
        {
          onChunk: (delta) => {
            accumulated += delta;
          },
          signal: params.signal,
        },
        config.secretEnvName,
        config.activeProviderId,
        60
      );
      const enhanced = (result.content || accumulated).trim();
      if (enhanced) {
        return enhanced;
      }
    } catch {
      // Fallback jika API gagal atau timeout
    }
  }

  if (baseTemplate && rawInput) {
    return `${baseTemplate}\n\n## Tambahan Spesifik dari Pengguna:\n${rawInput}`;
  }
  if (baseTemplate) {
    return baseTemplate;
  }
  return `Tolong bantu saya mengerjakan hal berikut secara terstruktur, rapi, dan sesuai praktik terbaik:\n\n${rawInput}`;
}
