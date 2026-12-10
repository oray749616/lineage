import type { PackData, PackFileKey, SingleFileState } from '../types';
import { createEmptyPack, matchPackFileKey, PACK_FILES } from './formatters';

export interface UploadedFileEntry {
  file: File;
  relativePath: string;
}

export type LocalLoadResult =
  | { kind: 'pack'; pack: PackData; okCount: number; errors: string[] }
  | { kind: 'singleFile'; singleFile: SingleFileState }
  | { kind: 'error'; message: string };

export async function fetchCorePackFromServer(): Promise<{ pack: PackData; loadedCount: number }> {
  const nextPack = createEmptyPack();
  const mutablePack = nextPack as unknown as Record<PackFileKey, unknown>;

  const results = await Promise.all(
    PACK_FILES.map(async (def) => {
      const response = await fetch(`/packs/core/${def.path}`, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${def.path}`);
      }
      const data: unknown = await response.json();
      return { key: def.key, data };
    }),
  );

  for (const { key, data } of results) {
    mutablePack[key] = data;
  }

  return { pack: nextPack, loadedCount: results.length };
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`读取文件失败: ${file.name}`));
    reader.readAsText(file, 'utf-8');
  });
}

export async function parseUploadedFiles(
  entries: UploadedFileEntry[],
  currentPack: PackData,
): Promise<LocalLoadResult> {
  const jsonEntries = entries.filter((e) => e.file.name.toLowerCase().endsWith('.json'));
  if (jsonEntries.length === 0) {
    return { kind: 'error', message: '未检测到 .json 文件' };
  }

  const matched: { key: PackFileKey; entry: UploadedFileEntry }[] = [];
  const unmatched: UploadedFileEntry[] = [];
  for (const entry of jsonEntries) {
    const key = matchPackFileKey(entry.relativePath || entry.file.name);
    if (key) matched.push({ key, entry });
    else unmatched.push(entry);
  }

  const firstEntry = jsonEntries[0];
  const isSingleNonDir =
    firstEntry !== undefined &&
    jsonEntries.length === 1 &&
    (matched.length === 0 || !firstEntry.relativePath.includes('/'));

  if (matched.length === 0 || isSingleNonDir) {
    const target = firstEntry;
    if (!target) return { kind: 'error', message: '未找到有效文件' };
    try {
      const text = await readFileText(target.file);
      const parsed: unknown = JSON.parse(text);
      return {
        kind: 'singleFile',
        singleFile: {
          name: target.relativePath || target.file.name,
          size: target.file.size,
          data: parsed,
        },
      };
    } catch (err) {
      return {
        kind: 'error',
        message: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const nextPack: PackData =
    matched.length >= 4 ? createEmptyPack() : { ...currentPack };
  const mutablePack = nextPack as unknown as Record<PackFileKey, unknown>;
  let okCount = 0;
  const errors: string[] = [];

  for (const { key, entry } of matched) {
    try {
      const text = await readFileText(entry.file);
      mutablePack[key] = JSON.parse(text);
      okCount += 1;
    } catch (err) {
      errors.push(`${entry.file.name}: ${err instanceof Error ? err.message : '解析失败'}`);
    }
  }

  if (okCount === 0) {
    return { kind: 'error', message: `加载失败：${errors[0] ?? '无效 JSON'}` };
  }

  return { kind: 'pack', pack: nextPack, okCount, errors };
}

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: () => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebkitFileSystemEntry[]) => void, error?: () => void) => void;
  };
}

export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<UploadedFileEntry[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: UploadedFileEntry[] = [];

  const readEntry = (fsEntry: WebkitFileSystemEntry | null, prefix: string): Promise<void> =>
    new Promise((resolve) => {
      if (!fsEntry) {
        resolve();
        return;
      }
      if (fsEntry.isFile && fsEntry.file) {
        fsEntry.file(
          (file) => {
            entries.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
            resolve();
          },
          () => resolve(),
        );
      } else if (fsEntry.isDirectory && fsEntry.createReader) {
        const reader = fsEntry.createReader();
        const readBatch = (): void => {
          reader.readEntries(
            async (batch) => {
              if (!batch || batch.length === 0) {
                resolve();
                return;
              }
              const nextPrefix = prefix ? `${prefix}/${fsEntry.name}` : fsEntry.name;
              for (const child of batch) {
                await readEntry(child, nextPrefix);
              }
              readBatch();
            },
            () => resolve(),
          );
        };
        readBatch();
      } else {
        resolve();
      }
    });

  const hasWebkitEntry = items.some(
    (it) => typeof (it as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry === 'function',
  );

  if (hasWebkitEntry) {
    for (const item of items) {
      const getter = (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitFileSystemEntry | null })
        .webkitGetAsEntry;
      if (getter) {
        await readEntry(getter.call(item), '');
      }
    }
  }

  if (entries.length === 0) {
    for (const file of Array.from(dataTransfer.files ?? [])) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      entries.push({ file, relativePath: rel });
    }
  }

  return entries;
}
