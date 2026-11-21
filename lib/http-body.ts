import type { NextRequest } from 'next/server';

/** 请求体超过上限；路由层据此返回 413 */
export class BodyTooLargeError extends Error {
  limit: number;
  constructor(limit: number) {
    super(`请求体超过 ${Math.round(limit / 1024)}KB 上限`);
    this.name = 'BodyTooLargeError';
    this.limit = limit;
  }
}

function declaredTooLarge(req: Request, maxBytes: number) {
  const declared = Number(req.headers.get('content-length') || 0);
  return Number.isFinite(declared) && declared > maxBytes;
}

async function readCapped(req: Request, maxBytes: number): Promise<Buffer> {
  if (declaredTooLarge(req, maxBytes)) throw new BodyTooLargeError(maxBytes);
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new BodyTooLargeError(maxBytes);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks);
}

/**
 * 读取 JSON 请求体并限制体积（默认 1MB）。
 * Route Handler 不像 Server Actions 那样有 bodySizeLimit，必须自己封顶，
 * 否则一个超大 JSON 就能把整个进程的堆吃满。
 */
export async function readJsonLimited<T = any>(req: Request, maxBytes = 1_000_000): Promise<T> {
  const buf = await readCapped(req, maxBytes);
  if (!buf.length) return undefined as T;
  return JSON.parse(buf.toString('utf8')) as T;
}

/** 读取 multipart 表单：解析前先用 Content-Length 封顶（formData 本身无上限） */
export async function readFormLimited(req: NextRequest, maxBytes: number): Promise<FormData> {
  if (declaredTooLarge(req, maxBytes)) throw new BodyTooLargeError(maxBytes);
  return req.formData();
}
