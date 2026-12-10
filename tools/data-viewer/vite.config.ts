import { readFileSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function extractRawPathname(rawUrl: string): string {
  const queryIdx = rawUrl.search(/[?#]/);
  return queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
}

function hasUnsafeTraversal(rawPathname: string, decodedPathname: string): boolean {
  if (rawPathname.includes('\0') || decodedPathname.includes('\0')) return true;
  if (rawPathname.includes('\\') || decodedPathname.includes('\\')) return true;
  if (/%2e/i.test(rawPathname) || /%5c/i.test(rawPathname)) return true;

  const hasDotDot = (pathname: string): boolean =>
    pathname.split('/').some((segment) => segment === '..');

  return hasDotDot(rawPathname) || hasDotDot(decodedPathname);
}

function resolveSafePackFile(
  rootRealDir: string,
  relativePath: string,
): { status: 200; filePath: string } | { status: 403 | 404 } {
  const cleaned = relativePath.replace(/^\/+/, '');
  if (!cleaned) return { status: 404 };

  const candidate = path.resolve(rootRealDir, cleaned);
  if (candidate !== rootRealDir && !candidate.startsWith(`${rootRealDir}${path.sep}`)) {
    return { status: 403 };
  }

  let stats;
  try {
    stats = statSync(candidate);
  } catch {
    return { status: 404 };
  }
  if (!stats.isFile()) return { status: 404 };

  let realCandidate: string;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return { status: 404 };
  }

  if (realCandidate !== rootRealDir && !realCandidate.startsWith(`${rootRealDir}${path.sep}`)) {
    return { status: 403 };
  }

  return { status: 200, filePath: realCandidate };
}

function sendText(res: ServerResponse, status: number, message: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(message);
}

function createCorePackMiddleware(packCoreRealDir: string) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const rawUrl = (req as IncomingMessage & { originalUrl?: string }).originalUrl ?? req.url ?? '/';
    const rawPathname = extractRawPathname(rawUrl);

    let decodedPathname: string;
    try {
      decodedPathname = decodeURIComponent(rawPathname);
    } catch {
      sendText(res, 400, 'Bad Request: Malformed URI encoding');
      return;
    }

    const targetsPack =
      rawPathname.startsWith('/packs/core') || decodedPathname.startsWith('/packs/core');

    if (hasUnsafeTraversal(rawPathname, decodedPathname)) {
      sendText(res, 403, 'Forbidden: Path traversal rejected');
      return;
    }

    if (!targetsPack) {
      next();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method Not Allowed');
      return;
    }

    if (!decodedPathname.startsWith('/packs/core/')) {
      sendText(res, 404, 'Not Found');
      return;
    }

    const relativePackPath = decodedPathname.slice('/packs/core/'.length);
    const resolved = resolveSafePackFile(packCoreRealDir, relativePackPath);
    if (resolved.status !== 200) {
      sendText(res, resolved.status, resolved.status === 403 ? 'Forbidden' : 'Not Found');
      return;
    }

    const ext = path.extname(resolved.filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const payload = readFileSync(resolved.filePath);
    res.end(payload);
  };
}

function corePackPlugin(): Plugin {
  const viewerDir = path.dirname(fileURLToPath(import.meta.url));
  const packCoreRealDir = realpathSync(
    path.resolve(viewerDir, '..', '..', 'packages', 'game-data', 'packs', 'core'),
  );
  const middleware = createCorePackMiddleware(packCoreRealDir);

  return {
    name: 'lineage-core-pack-readonly',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), corePackPlugin()],
  server: {
    host: '127.0.0.1',
    port: 4173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
