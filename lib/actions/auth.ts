'use server';

import { redirect } from 'next/navigation';
import { getDb } from '../db';
import { createSession, destroySession } from '../auth';
import { hashPassword, verifyPassword } from '../crypto';
import { verifyAuthChallenge } from '../captcha';
import { rateLimit } from '../rate-limit';
import { addDays } from '../utils';

export interface AuthChallengeInput {
  captchaToken?: string;
  captchaCode?: string;
  humanProof?: string;
}

export async function loginAction(email: string, password: string, challenge?: AuthChallengeInput) {
  const db = getDb();
  const cleanEmail = email.trim().toLowerCase();
  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(cleanEmail) as any;
  // 双保险：即使数据库迁移失败，也拒绝默认管理员口令
  if (user?.role === 'admin' && password === 'admin1234') {
    return { ok: false, error: '默认管理员口令已停用，请使用环境变量配置的初始口令或在日志中查看随机口令' };
  }
  const rl = rateLimit(`login:${cleanEmail || 'anon'}`, 12, 60_000);
  if (!rl.allowed) {
    return { ok: false, error: `尝试过于频繁，请在 ${rl.retryAfter} 秒后再试`, refreshCaptcha: true };
  }
  const verified = verifyAuthChallenge({
    captchaToken: challenge?.captchaToken,
    captchaCode: challenge?.captchaCode,
    humanProof: challenge?.humanProof,
  });
  if (!verified.ok) {
    return { ok: false, error: verified.error, refreshCaptcha: true };
  }
  if (!user || !verifyPassword(password, user.password_hash)) {
    return { ok: false, error: '邮箱或密码不正确', refreshCaptcha: true };
  }
  await createSession(user.id);
  redirect('/app');
}

export async function registerAction(
  name: string,
  email: string,
  password: string,
  challenge?: AuthChallengeInput
) {
  const db = getDb();
  const cleanEmail = email.trim().toLowerCase();
  const rl = rateLimit(`register:${cleanEmail || 'anon'}`, 8, 60_000);
  if (!rl.allowed) {
    return { ok: false, error: `请求过于频繁，请在 ${rl.retryAfter} 秒后再试`, refreshCaptcha: true };
  }
  const verified = verifyAuthChallenge({
    captchaToken: challenge?.captchaToken,
    captchaCode: challenge?.captchaCode,
    humanProof: challenge?.humanProof,
  });
  if (!verified.ok) {
    return { ok: false, error: verified.error, refreshCaptcha: true };
  }
  if (!name.trim() || !cleanEmail || password.length < 6) {
    return { ok: false, error: '请填写昵称、邮箱，密码至少 6 位', refreshCaptcha: true };
  }
  const exists = db.prepare(`SELECT id FROM users WHERE email = ?`).get(cleanEmail);
  if (exists) return { ok: false, error: '该邮箱已注册', refreshCaptcha: true };
  const promoExpiry = addDays(new Date(), 7).slice(0, 10);
  const id = Number(
    db
      .prepare(
        `INSERT INTO users (email, password_hash, name, role, plan, points, promo_points, promo_expires_at)
         VALUES (?, ?, ?, 'user', 'free', 0, 200, ?)`
      )
      .run(cleanEmail, hashPassword(password), name.trim(), promoExpiry).lastInsertRowid
  );
  db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', 200, 0, ?)`).run(
    id,
    `新用户注册体验积分（体验池，有效期至 ${promoExpiry}）`
  );
  await createSession(id);
  redirect('/app');
}

export async function logoutAction() {
  await destroySession();
  redirect('/');
}
