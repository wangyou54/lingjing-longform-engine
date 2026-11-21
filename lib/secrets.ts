/**
 * 敏感配置加密（目前用于 models.api_key）。
 *
 * 稳定密钥来源优先级：
 * 1. 环境变量 LJ_KEY_ENCRYPTION_SECRET（推荐，部署时由运维注入）
 * 2. data/.key-secret（首次使用时自动生成，随 data 目录一起备份）
 *
 * 已加密数据存在但两处都缺失时，必须报错而不是静默降级为明文。
 */
import fs from 'fs';
import path from 'path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { dataDir } from './data-paths';

const PREFIX = 'enc:v1:';
const SECRET_FILE = process.env.LJ_SECRET_FILE?.trim() || path.join(dataDir(), '.key-secret');

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function deriveKey(raw: string): Buffer {
  return createHash('sha256').update(raw).digest();
}

/**
 * 获取稳定的加密主密钥。
 * @param createIfMissing 缺少任何来源时，是否允许生成 data/.key-secret
 */
export function getEncryptionKey(createIfMissing: boolean): Buffer {
  const fromEnv = process.env.LJ_KEY_ENCRYPTION_SECRET?.trim();
  if (fromEnv) {
    if (fromEnv.length < 16) {
      throw new Error('LJ_KEY_ENCRYPTION_SECRET 太短，至少需要 16 个字符（建议 32 字节随机值）');
    }
    return deriveKey(fromEnv);
  }

  try {
    const stored = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (stored) return deriveKey(stored);
  } catch {
    // 文件不存在时继续走生成逻辑
  }

  if (!createIfMissing) {
    throw new Error(
      `无法解密模型密钥：缺少 LJ_KEY_ENCRYPTION_SECRET 环境变量，也没有找到 ${SECRET_FILE}。` +
        '请恢复原有密钥文件或注入同一个环境变量后再启动。'
    );
  }

  const raw = randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
  try {
    fs.writeFileSync(SECRET_FILE, raw, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  } catch (e) {
    // 并发启动时另一个进程可能刚写好，读一次即可
    try {
      const stored = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (stored) return deriveKey(stored);
    } catch {
      /* 继续抛错 */
    }
    throw new Error(
      `无法创建模型密钥加密文件 ${SECRET_FILE}：${e instanceof Error ? e.message : '未知错误'}。` +
        '请设置 LJ_KEY_ENCRYPTION_SECRET 环境变量，或确认 data 目录可写。'
    );
  }
  console.warn(`[灵境安全] 已生成模型密钥加密文件：${SECRET_FILE}。请与 data/lingjing.db 一起备份。`);
  return deriveKey(raw);
}

export function encryptSecret(plain: string): string {
  if (!plain) return plain;
  if (isEncryptedSecret(plain)) return plain;
  const key = getEncryptionKey(true);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function decryptSecret(value: string): string {
  if (!value) return '';
  if (!isEncryptedSecret(value)) {
    throw new Error('检测到未加密的模型密钥，请先执行安全迁移或重新在运营后台保存 Key');
  }
  const payload = Buffer.from(value.slice(PREFIX.length), 'base64');
  if (payload.length < 28) throw new Error('模型密钥格式损坏，请在运营后台重新保存 Key');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const data = payload.subarray(28);
  const key = getEncryptionKey(false);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('模型密钥解密失败：加密密钥已变化或 data/.key-secret 丢失，请在运营后台重新保存 Key');
  }
}
