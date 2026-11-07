'use server';

import { redirect } from 'next/navigation';
import { getDb } from '../db';
import { createSession, destroySession } from '../auth';
import { hashPassword, verifyPassword } from '../crypto';

export async function loginAction(email: string, password: string) {
  const db = getDb();
  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email.trim().toLowerCase()) as any;
  // 双保险：即使数据库迁移失败，也拒绝默认管理员口令
  if (user?.role === 'admin' && password === 'admin1234') {
    return { ok: false, error: '默认管理员口令已停用，请使用环境变量配置的初始口令或在日志中查看随机口令' };
  }
  if (!user || !verifyPassword(password, user.password_hash)) {
    return { ok: false, error: '邮箱或密码不正确' };
  }
  await createSession(user.id);
  redirect('/app');
}

export async function registerAction(name: string, email: string, password: string) {
  const db = getDb();
  const cleanEmail = email.trim().toLowerCase();
  if (!name.trim() || !cleanEmail || password.length < 6) {
    return { ok: false, error: '请填写昵称、邮箱，密码至少 6 位' };
  }
  const exists = db.prepare(`SELECT id FROM users WHERE email = ?`).get(cleanEmail);
  if (exists) return { ok: false, error: '该邮箱已注册' };
  const id = Number(
    db
      .prepare(`INSERT INTO users (email, password_hash, name, role, plan, points) VALUES (?, ?, ?, 'user', 'free', 8000)`)
      .run(cleanEmail, hashPassword(password), name.trim()).lastInsertRowid
  );
  db.prepare(`INSERT INTO transactions (user_id, kind, amount, balance, note) VALUES (?, 'grant', 8000, 8000, ?)`).run(
    id,
    '新用户注册赠送'
  );
  await createSession(id);
  redirect('/app');
}

export async function logoutAction() {
  await destroySession();
  redirect('/');
}
