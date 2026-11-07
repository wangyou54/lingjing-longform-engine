import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { decryptSecret, encryptSecret, getEncryptionKey, isEncryptedSecret } from '../lib/secrets';
import { isSameOrigin } from '../lib/csrf';
import { rateLimit } from '../lib/rate-limit';
import { buildPdf } from '../lib/export/pdf';

const SECRET_ENV = 'LJ_KEY_ENCRYPTION_SECRET';

test('密钥加解密：enc:v1: 前缀、往返一致、重复加密幂等', () => {
  const plain = 'sk-live-abcdef123456';
  const cipher = encryptSecret(plain);
  assert.ok(isEncryptedSecret(cipher), '密文应带 enc:v1: 前缀');
  assert.ok(!cipher.includes(plain), '密文不应包含明文');
  assert.equal(decryptSecret(cipher), plain);
  assert.equal(encryptSecret(cipher), cipher, '已加密值再次加密应保持幂等');

  // 随机 IV：同一明文两次加密结果不同
  assert.notEqual(encryptSecret(plain), encryptSecret(plain));
});

test('密钥解密的错误分支：明文拒绝、密文损坏、密钥源缺失', () => {
  assert.throws(() => decryptSecret('sk-plain-text'), /未加密/, '明文 Key 不能直接解密使用');

  const broken = 'enc:v1:' + Buffer.alloc(10).toString('base64');
  assert.throws(() => decryptSecret(broken), /格式损坏/);

  const tampered = encryptSecret('sk-tampered');
  const raw = Buffer.from(tampered.slice('enc:v1:'.length), 'base64');
  raw[raw.length - 1] ^= 0xff;
  assert.throws(() => decryptSecret('enc:v1:' + raw.toString('base64')), /解密失败/);

  const saved = process.env[SECRET_ENV];
  delete process.env[SECRET_ENV];
  try {
    assert.throws(() => getEncryptionKey(false), /无法解密模型密钥/, '缺少密钥源必须报错，不能静默明文回退');
  } finally {
    process.env[SECRET_ENV] = saved;
  }
});

test('CSRF 同源判定：同源放行、跨站拒绝、白名单与无来源放行', () => {
  const make = (init: Record<string, string>) => new Headers({ host: 'localhost:3000', ...init });

  assert.equal(isSameOrigin(make({ origin: 'http://localhost:3000' })), true);
  assert.equal(isSameOrigin(make({ origin: 'http://evil.example' })), false, '跨站 Origin 必须拒绝');
  assert.equal(isSameOrigin(make({ origin: 'http://localhost:3000', 'sec-fetch-site': 'cross-site' })), false);
  assert.equal(isSameOrigin(make({ referer: 'http://localhost:3000/app' })), true);
  assert.equal(isSameOrigin(make({ referer: 'http://evil.example/page' })), false);
  assert.equal(isSameOrigin(make({})), true, '无 Origin/Referer 视为非浏览器客户端');
  assert.equal(isSameOrigin(make({ origin: 'https://writer.example.com' }), 'https://writer.example.com,https://b.example'), true);
  assert.equal(isSameOrigin(make({ origin: 'https://writer.example.com' }), 'https://other.example'), false);
});

test('限流阈值：达到上限后拒绝并给出 Retry-After', () => {
  const key = `test:${randomUUID()}`;
  for (let i = 0; i < 3; i++) {
    const r = rateLimit(key, 3, 60_000);
    assert.equal(r.allowed, true, `第 ${i + 1} 次应放行`);
    assert.equal(r.remaining, 2 - i);
  }
  const blocked = rateLimit(key, 3, 60_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfter >= 1);

  // 不同 key 互不影响
  assert.equal(rateLimit(`test:${randomUUID()}`, 3, 60_000).allowed, true);
});

test('PDF：LJ_CHROME_PATH 指向不存在的文件时给出可操作错误', async () => {
  const saved = process.env.LJ_CHROME_PATH;
  process.env.LJ_CHROME_PATH = path.join(os.tmpdir(), 'lj-no-such-browser-' + randomUUID() + '.exe');
  try {
    await assert.rejects(
      () =>
        buildPdf(
          { id: 1, title: '测试', genre: '玄幻', pov: '', tone: '', platform: '', synopsis: '' } as any,
          '作者',
          [{ id: 1, title: '第一卷' }] as any,
          [{ id: 1, idx: 1, title: '第一章', volume_id: 1, final: '正文', draft: '' }] as any
        ),
      (err: Error) => {
        assert.match(err.message, /LJ_CHROME_PATH/);
        assert.match(err.message, /DOCX|EPUB/);
        return true;
      }
    );
  } finally {
    if (saved === undefined) delete process.env.LJ_CHROME_PATH;
    else process.env.LJ_CHROME_PATH = saved;
  }
});
