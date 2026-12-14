import type { SaveEnvelope } from '@lineage/engine';

// Bound the text before atob and the inflated bytes before UTF-8 decoding / JSON parsing.
const MAX_COMPRESSED = 512 * 1024;
export const MAX_SAVE_BYTES = 2 * 1024 * 1024;
export const MAX_CODE_LENGTH = Math.ceil(MAX_COMPRESSED / 3) * 4;

async function transform(bytes: Uint8Array<ArrayBuffer>, inflate: boolean) {
  const limit = inflate ? MAX_SAVE_BYTES : MAX_COMPRESSED;
  if (typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') {
    throw new Error('CODE_UNSUPPORTED');
  }
  // Some browsers inflate a whole input chunk before the first read. Keep that burst bounded too.
  let cursor = 0;
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (cursor >= bytes.length) { controller.close(); return; }
      const chunk = bytes.subarray(cursor, cursor + (inflate ? 2048 : 65536));
      cursor += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const reader = input.pipeThrough(inflate ? new DecompressionStream('gzip') : new CompressionStream('gzip'))
    .getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read().catch(() => { throw new Error('CODE_GZIP'); });
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Error('CODE_TOO_LARGE');
    }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export async function encodeSaveCode(envelope: SaveEnvelope): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  if (bytes.length > MAX_SAVE_BYTES) throw new Error('CODE_TOO_LARGE');
  const compressed = await transform(bytes, false);
  let binary = '';
  for (let i = 0; i < compressed.length; i += 8192) {
    binary += String.fromCharCode(...compressed.subarray(i, i + 8192));
  }
  return btoa(binary);
}

/** Decode only the transport. The Worker checks and migrates the untrusted JSON before preview. */
export async function decodeSaveCode(input: string): Promise<string> {
  if (input.length > MAX_CODE_LENGTH) throw new Error('CODE_TOO_LARGE');
  const code = input.trim();
  if (!code || code.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(code)) throw new Error('CODE_BASE64');
  const binary = atob(code);
  if (btoa(binary) !== code) throw new Error('CODE_BASE64');
  if (binary.length > MAX_COMPRESSED) throw new Error('CODE_TOO_LARGE');
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  const raw = await transform(bytes, true);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    throw new Error('CODE_JSON');
  }
}
