import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { getDb } from './db';
import { getEncryptionKey } from './secrets';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LEN = 4;
const TTL_MS = 5 * 60 * 1000;

interface TokenPayload {
  nonce: string;
  codeHash: string;
  exp: number;
}

export interface HumanProofPayload {
  nonce: string;
  elapsedMs: number;
  steps: number;
  ratio: number;
}

function hmacSign(data: string): string {
  const key = getEncryptionKey(true);
  return createHmac('sha256', key).update(data).digest('base64url');
}

function hashCode(nonce: string, code: string): string {
  return createHash('sha256')
    .update(`${nonce}:${code.trim().toUpperCase()}`)
    .digest('hex');
}

function renderCaptchaSvg(code: string): string {
  const w = 136;
  const h = 44;
  const palette = ['#1e293b', '#0f766e', '#6d28d9', '#9a3412', '#1d4ed8'];
  const chars = code.split('').map((ch, idx) => {
    const x = 18 + idx * 28 + (randomBytes(1)[0] % 5) - 2;
    const y = 29 + (randomBytes(1)[0] % 7) - 3;
    const rot = (randomBytes(1)[0] % 34) - 17;
    const color = palette[randomBytes(1)[0] % palette.length];
    return `<text x="${x}" y="${y}" fill="${color}" font-family="ui-monospace,Consolas,monospace" font-size="23" font-weight="700" transform="rotate(${rot} ${x} ${y})">${ch}</text>`;
  });

  const lines = Array.from({ length: 4 }, (_, i) => {
    const y1 = 6 + (randomBytes(1)[0] % 32);
    const y2 = 6 + (randomBytes(1)[0] % 32);
    const cy = 4 + (randomBytes(1)[0] % 36);
    const stroke = i % 2 === 0 ? 'rgba(15,23,42,0.22)' : 'rgba(109,40,217,0.22)';
    return `<path d="M 4 ${y1} Q 68 ${cy} ${w - 4} ${y2}" stroke="${stroke}" stroke-width="1.3" fill="none"/>`;
  });

  const dots = Array.from({ length: 18 }, () => {
    const cx = 4 + (randomBytes(1)[0] % (w - 8));
    const cy = 4 + (randomBytes(1)[0] % (h - 8));
    const r = 0.8 + (randomBytes(1)[0] % 10) / 10;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(15,23,42,0.24)"/>`;
  });

  // 注意：不要写成多个模板字符串用 `+` 连接——SWC 压缩时会错误折叠这类常量
  // 拼接（实测会吞掉 `">`，导致返回的 SVG 非法、前端验证码图片解码失败）。
  // 用数组 + join 拼接可稳定通过 SWC 压缩。
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<rect width="${w}" height="${h}" rx="8" fill="#f3f1eb"/>`,
    ...lines,
    ...dots,
    ...chars,
    `</svg>`,
  ].join('');
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function generateChallengeInternal() {
  const bytes = randomBytes(CODE_LEN);
  let code = '';
  for (let i = 0; i < CODE_LEN; i++) {
    code += ALPHABET[bytes[i] % ALPHABET.length];
  }
  const nonce = randomBytes(12).toString('hex');
  const exp = Date.now() + TTL_MS;
  const payload: TokenPayload = { nonce, codeHash: hashCode(nonce, code), exp };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = hmacSign(encoded);
  return {
    token: `${encoded}.${sig}`,
    imageDataUrl: renderCaptchaSvg(code),
    nonce,
    code,
  };
}

/** 对外接口返回的图形验证码挑战（不包含明文答案） */
export function createCaptchaChallenge(): { token: string; imageDataUrl: string; nonce: string } {
  const { token, imageDataUrl, nonce } = generateChallengeInternal();
  return { token, imageDataUrl, nonce };
}

/** 仅供单元测试与本地测试构造真实可验证挑战使用 */
export function createTestCaptchaChallenge() {
  return generateChallengeInternal();
}

export function extractTokenNonce(token: string): string {
  const [encoded] = String(token || '').split('.');
  if (!encoded) return '';
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<TokenPayload>;
    return typeof parsed.nonce === 'string' ? parsed.nonce : '';
  } catch {
    return '';
  }
}

/**
 * 校验图片验证码 + 人机滑块行为认证，并使用 SQLite 一次性 nonce 防重放。
 */
export function verifyAuthChallenge(input: {
  captchaToken?: string;
  captchaCode?: string;
  humanProof?: string;
}): { ok: true } | { ok: false; error: string } {
  const token = String(input.captchaToken ?? '').trim();
  const code = String(input.captchaCode ?? '').trim().toUpperCase();
  const rawProof = String(input.humanProof ?? '').trim();

  if (!token) return { ok: false, error: '请先加载图形验证码并完成人机认证' };
  const dot = token.indexOf('.');
  if (dot <= 0) return { ok: false, error: '验证码凭证无效，请刷新重试' };

  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = hmacSign(encoded);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return { ok: false, error: '验证码签名无效，请刷新重试' };
  }

  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
  } catch {
    return { ok: false, error: '验证码格式无效，请刷新重试' };
  }

  if (!payload.nonce || !payload.codeHash || !payload.exp || Date.now() > payload.exp) {
    return { ok: false, error: '验证码已过期，请点击图片刷新' };
  }

  if (!rawProof) return { ok: false, error: '请先拖动滑块完成人机认证' };
  let proof: Partial<HumanProofPayload>;
  try {
    proof = JSON.parse(rawProof) as Partial<HumanProofPayload>;
  } catch {
    return { ok: false, error: '人机认证数据无效，请重新拖动滑块' };
  }
  if (
    proof.nonce !== payload.nonce ||
    Number(proof.ratio ?? 0) < 0.95 ||
    Number(proof.steps ?? 0) < 4 ||
    Number(proof.elapsedMs ?? 0) < 120
  ) {
    return { ok: false, error: '人机认证未通过，请缓慢拖动滑块至最右侧' };
  }

  if (!code || code.length !== CODE_LEN) {
    return { ok: false, error: '请输入 4 位图片验证码' };
  }

  const candidateHash = Buffer.from(hashCode(payload.nonce, code), 'hex');
  const expectedHash = Buffer.from(payload.codeHash, 'hex');
  if (candidateHash.length !== expectedHash.length || !timingSafeEqual(candidateHash, expectedHash)) {
    return { ok: false, error: '图片验证码不正确' };
  }

  // 验证通过后原子记录一次性 nonce，彻底防止重放攻击
  const db = getDb();
  const now = Date.now();
  const consume = db.transaction(() => {
    db.prepare(`DELETE FROM captcha_nonces WHERE expires_at < ?`).run(now);
    const exists = db.prepare(`SELECT 1 FROM captcha_nonces WHERE nonce = ?`).get(payload.nonce);
    if (exists) return false;
    db.prepare(`INSERT INTO captcha_nonces (nonce, expires_at) VALUES (?, ?)`).run(payload.nonce, payload.exp);
    return true;
  });

  if (!consume.immediate()) {
    return { ok: false, error: '该验证码已被使用，请点击图片刷新' };
  }

  return { ok: true };
}
