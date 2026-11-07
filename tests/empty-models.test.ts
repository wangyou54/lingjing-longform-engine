import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDb } from '../lib/db';
import { getModels, pickImageModel, pickModel } from '../lib/billing';
import { loadWorkspace } from '../lib/workspace';
import { generate } from '../lib/ai/gateway';
import { AIError } from '../lib/ai/error';
import type { User } from '../lib/types';

const db = getDb();

// 模拟管理员清空全部模型后的真实状态：models 表 0 条
const userId = Number(
  db
    .prepare(`INSERT INTO users (email, password_hash, name, points, quota_points) VALUES ('empty-models@local', 'x', '空模型用户', 100, 0)`)
    .run().lastInsertRowid
);
const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as User;
const workId = Number(
  db
    .prepare(`INSERT INTO works (user_id, title, genre) VALUES (?, '空模型作品', '都市')`)
    .run(userId).lastInsertRowid
);

test('空模型列表：作品页数据装载不抛错，models 为空数组', () => {
  const data = loadWorkspace(workId, 'overview');
  assert.equal(data.work.id, workId);
  assert.deepEqual(data.models, [], '没有可用模型时仍返回空数组，而不是 undefined');
  assert.deepEqual(getModels(), []);
  assert.equal(pickModel(), undefined, '没有默认模型时返回 undefined，不抛错');
  assert.equal(pickImageModel(), undefined);
});

test('空模型列表：生成入口返回可读引导（NO_MODEL），不会变成未捕获异常', async () => {
  await assert.rejects(
    () =>
      generate({
        taskKey: 'chapter.write',
        prompt: '测试正文',
        user,
        module: '正文',
        workId,
      }),
    (e: unknown) => {
      assert.ok(e instanceof AIError, '必须是带 code 的 AIError，供前端展示引导态');
      assert.equal(e.code, 'NO_MODEL');
      assert.match(e.message, /管理员尚未配置可用的文本模型/);
      return true;
    }
  );
});

after(() => {
  const dbPath = process.env.LJ_DB_PATH!;
  try {
    db.close();
  } catch {
    /* 已关闭 */
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(dbPath + suffix, { force: true });
    } catch {
      /* 忽略 */
    }
  }
});
