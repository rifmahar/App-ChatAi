/**
 * imageAttachment — utilitas aman untuk memproses, memvalidasi, dan
 * mengoptimalkan gambar tangkapan layar (clipboard paste / unggah file)
 * sebelum dikirim ke model AI multimodal.
 */
import type { ChatImageAttachment } from '../types';

export const MAX_CHAT_IMAGES = 4;
export const MAX_RAW_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 1600;
export const ESTIMATED_TOKENS_PER_IMAGE = 320;

const ALLOWED_IMAGE_MIME_TYPES = new Set<ChatImageAttachment['mimeType']>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const VALID_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/;

export function isAllowedImageMime(
  mimeType: string
): mimeType is ChatImageAttachment['mimeType'] {
  return ALLOWED_IMAGE_MIME_TYPES.has(mimeType as ChatImageAttachment['mimeType']);
}

export function isValidRasterImageDataUrl(dataUrl: string): boolean {
  if (!dataUrl || typeof dataUrl !== 'string') return false;
  return VALID_RASTER_DATA_URL_RE.test(dataUrl.trim());
}

export function estimateImagesTokens(images?: ChatImageAttachment[]): number {
  if (!images || images.length === 0) return 0;
  return images.length * ESTIMATED_TOKENS_PER_IMAGE;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageDimensions(
  dataUrl: string
): Promise<{ img: HTMLImageElement; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
      });
    };
    img.onerror = () => reject(new Error('Format gambar tidak dapat didekode.'));
    img.src = dataUrl;
  });
}

export async function processImageFile(file: File): Promise<ChatImageAttachment> {
  const normalizedMime =
    file.type === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();

  if (!isAllowedImageMime(normalizedMime)) {
    throw new Error(
      `Format "${file.type || 'tidak dikenal'}" tidak didukung. Gunakan PNG, JPEG, WebP, atau GIF.`
    );
  }

  if (file.size <= 0) {
    throw new Error('File gambar kosong.');
  }
  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas 12 MB.');
  }

  const rawDataUrl = await readBlobAsDataUrl(file);
  if (!isValidRasterImageDataUrl(rawDataUrl)) {
    throw new Error('Data gambar tidak valid.');
  }

  const { img, width, height } = await loadImageDimensions(rawDataUrl);
  const maxSide = Math.max(width, height);

  // GIF animasi atau gambar kecil yang sudah ringkas dipertahankan apa adanya
  if (
    (normalizedMime === 'image/gif' && file.size <= 1_500_000) ||
    (maxSide <= MAX_IMAGE_DIMENSION && file.size <= 750_000)
  ) {
    return {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || `screenshot-${Date.now()}.png`,
      mimeType: normalizedMime,
      dataUrl: rawDataUrl,
      width,
      height,
      sizeBytes: Math.round((rawDataUrl.length * 3) / 4),
    };
  }

  const scale = maxSide > MAX_IMAGE_DIMENSION ? MAX_IMAGE_DIMENSION / maxSide : 1;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name || `screenshot-${Date.now()}.png`,
      mimeType: normalizedMime,
      dataUrl: rawDataUrl,
      width,
      height,
      sizeBytes: file.size,
    };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  // Kompresi ke JPEG berkualitas tinggi agar teks tangkapan layar tetap tajam namun ringan
  const outputMime: ChatImageAttachment['mimeType'] = 'image/jpeg';
  const compressedDataUrl = canvas.toDataURL(outputMime, 0.88);
  const finalDataUrl = isValidRasterImageDataUrl(compressedDataUrl)
    ? compressedDataUrl
    : rawDataUrl;

  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || `screenshot-${Date.now()}.jpg`,
    mimeType: finalDataUrl === compressedDataUrl ? outputMime : normalizedMime,
    dataUrl: finalDataUrl,
    width: targetWidth,
    height: targetHeight,
    sizeBytes: Math.round((finalDataUrl.length * 3) / 4),
  };
}
