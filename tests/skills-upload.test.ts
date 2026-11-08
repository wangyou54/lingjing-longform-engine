import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { getDb } from '../lib/db';
import {
  MAX_UPLOAD_BYTES,
  SkillUploadError,
  parseSkillUpload,
  saveSkillUpload,
  validateUploadFileName,
  validateUploadSize,
  type UploadActor,
} from '../lib/skills-upload';
import { applySkillResubmit, applySkillReview, getSkill, listMySubmissions, listPendingSkills } from '../lib/skills';
import { diffSkillContent } from '../lib/skill-diff';

const db = getDb();

interface ZipEntry {
  name: string;
  data?: Buffer;
  method?: 0 | 8;
  declaredSize?: number;
  madeBy?: number;
  externalAttr?: number;
}

/** 测试用最小 ZIP 生成器（store / deflate），只写读包需要用到字段，CRC 不参与校验 */
function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const data = entry.data ?? Buffer.from('x');
    const method = entry.method ?? 0;
    const compressed = method === 8 ? deflateRawSync(data) : data;
    const name = Buffer.from(entry.name, 'utf8');
    const declared = entry.declaredSize ?? data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.length, 26);
    const localBuf = Buffer.concat([local, name, compressed]);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(entry.madeBy ?? 20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(compressed.length, 20);
    cen.writeUInt32LE(declared, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE((entry.externalAttr ?? 0) >>> 0, 38);
    cen.writeUInt32LE(offset, 42);

    locals.push(localBuf);
    centrals.push(Buffer.concat([cen, name]));
    offset += localBuf.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function manifest(fields: Record<string, string>): string {
  return `---\n${Object.entries(fields)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n\n正文内容`;
}

function makePackage(
  fields: Record<string, string> = { name: '重复技能', version: '1.0.0', description: '测试用技能' },
  extra: ZipEntry[] = []
): Buffer {
  return buildZip([{ name: 'SKILL.md', data: Buffer.from(manifest(fields)) }, ...extra]);
}

function captureError(fn: () => unknown): SkillUploadError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof SkillUploadError, `应抛出 SkillUploadError，实际：${String(e)}`);
    return e;
  }
  assert.fail('预期抛出错误，但没有抛出');
}

function insertUser(name: string, role = 'user'): UploadActor {
  const result = db
    .prepare(`INSERT INTO users (email, password_hash, name, role) VALUES (?, 'x', ?, ?)`)
    .run(`${name}-${Math.random().toString(36).slice(2)}@test.local`, name, role);
  return { id: Number(result.lastInsertRowid), name, role };
}

test('非法文件类型与非 zip 内容被拒绝', () => {
  const typeError = captureError(() => validateUploadFileName('skill.rar'));
  assert.equal(typeError.code, 'BAD_TYPE');
  assert.match(typeError.message, /只支持 \.zip/);

  const archiveError = captureError(() => parseSkillUpload(Buffer.from('not a zip file at all')));
  assert.equal(archiveError.code, 'BAD_ARCHIVE');
  assert.match(archiveError.message, /zip/i);
});

test('超过大小上限、文件数量上限与解压后大小上限时给出具体提示', () => {
  const sizeError = captureError(() => validateUploadSize(MAX_UPLOAD_BYTES + 1));
  assert.equal(sizeError.code, 'TOO_LARGE');
  assert.match(sizeError.message, /4MB/);

  const many = Array.from({ length: 301 }, (_, i) => ({
    name: `ref-${i}.md`,
    data: Buffer.from('x'),
  }));
  const countError = captureError(() => parseSkillUpload(buildZip(many)));
  assert.match(countError.message, /文件过多/);

  const bomb = captureError(() =>
    parseSkillUpload(
      makePackage(undefined, [{ name: 'bomb.bin', data: Buffer.from('x'), declaredSize: 600 * 1024 }])
    )
  );
  assert.match(bomb.message, /解压后过大/);
  assert.match(bomb.message, /bomb\.bin/);

  const totalBomb = captureError(() =>
    parseSkillUpload(
      makePackage(
        undefined,
        Array.from({ length: 21 }, (_, i) => ({
          name: `ref-${i}.bin`,
          data: Buffer.alloc(400 * 1024),
        }))
      )
    )
  );
  assert.match(totalBomb.message, /总大小超过/);
});

test('路径穿越、绝对路径与符号链接都被拒绝，且提示指向具体文件', () => {
  const traversal = captureError(() =>
    parseSkillUpload(makePackage(undefined, [{ name: '../escape.md', data: Buffer.from('x') }]))
  );
  assert.match(traversal.message, /路径穿越/);
  assert.match(traversal.message, /escape\.md/);

  const absolute = captureError(() =>
    parseSkillUpload(makePackage(undefined, [{ name: 'C:\\windows\\evil.md', data: Buffer.from('x') }]))
  );
  assert.match(absolute.message, /绝对路径/);
  assert.match(absolute.message, /evil\.md/);

  const symlink = captureError(() =>
    parseSkillUpload(
      makePackage(undefined, [
        { name: 'link.md', data: Buffer.from('/etc/passwd'), madeBy: 0x0314, externalAttr: (0xa1ff << 16) >>> 0 },
      ])
    )
  );
  assert.match(symlink.message, /符号链接/);
  assert.match(symlink.message, /link\.md/);
});

test('缺失 SKILL.md 或清单字段时指出具体文件与字段', () => {
  const noManifest = captureError(() =>
    parseSkillUpload(buildZip([{ name: 'README.md', data: Buffer.from('只有说明') }]))
  );
  assert.match(noManifest.message, /SKILL\.md/);

  const missingDescription = captureError(() =>
    parseSkillUpload(makePackage({ name: '缺描述技能', version: '1.0.0' }))
  );
  assert.equal(missingDescription.code, 'MANIFEST_INVALID');
  assert.match(missingDescription.message, /SKILL\.md/);
  assert.match(missingDescription.message, /description/);

  const missingNameAndVersion = captureError(() =>
    parseSkillUpload(makePackage({ description: '只有描述' }))
  );
  assert.match(missingNameAndVersion.message, /name/);
  assert.match(missingNameAndVersion.message, /version/);
  assert.deepEqual(missingNameAndVersion.detail.missing, ['name', 'version']);
});

test('同名同版本先提示已存在，覆盖需作者本人且版本一致，新版本自动递增', () => {
  const owner = insertUser('owner');
  const other = insertUser('other');
  const parsed = parseSkillUpload(makePackage({ name: '重复技能', version: '1.0.0', description: '第一版' }));
  const first = saveSkillUpload(db, owner, parsed);
  assert.equal(first.status, 'pending');
  assert.equal(first.overwritten, false);
  assert.equal(first.version, '1.0.0');

  const duplicate = captureError(() => saveSkillUpload(db, owner, parsed));
  assert.equal(duplicate.code, 'DUPLICATE');
  assert.equal(duplicate.status, 409);
  assert.equal((duplicate.detail.duplicate as any).key, first.key);
  assert.equal(duplicate.detail.canOverwrite, true);

  const otherDuplicate = captureError(() => saveSkillUpload(db, other, parsed));
  assert.equal(otherDuplicate.detail.canOverwrite, false, '非作者不能覆盖');

  const forbidden = captureError(() =>
    saveSkillUpload(db, other, parsed, { mode: 'overwrite', existingKey: first.key })
  );
  assert.equal(forbidden.code, 'FORBIDDEN');

  const newer = parseSkillUpload(makePackage({ name: '重复技能', version: '1.0.1', description: '第二版' }));
  const mismatch = captureError(() =>
    saveSkillUpload(db, owner, newer, { mode: 'overwrite', existingKey: first.key })
  );
  assert.equal(mismatch.code, 'VERSION_MISMATCH');
  assert.match(mismatch.message, /作为新版本/);

  const modified = parseSkillUpload(makePackage({ name: '重复技能', version: '1.0.0', description: '覆盖后的描述' }));
  const overwritten = saveSkillUpload(db, owner, modified, { mode: 'overwrite', existingKey: first.key });
  assert.equal(overwritten.key, first.key);
  assert.equal(overwritten.overwritten, true);
  assert.equal(overwritten.status, 'pending');
  const row = db.prepare(`SELECT description, status, review_note FROM skills WHERE key = ?`).get(first.key) as any;
  assert.equal(row.description, '覆盖后的描述');
  assert.equal(row.status, 'pending');
  assert.equal(row.review_note, '');

  const auditCount = db
    .prepare(`SELECT COUNT(*) AS n FROM audits WHERE action = '覆盖技能包' AND detail LIKE ?`)
    .get(`%${first.key}%`) as { n: number };
  assert.equal(auditCount.n, 1);

  const newVersion = saveSkillUpload(db, owner, parsed, { mode: 'new-version', existingKey: first.key });
  assert.notEqual(newVersion.key, first.key);
  assert.equal(newVersion.version, '1.0.1');
  assert.equal(newVersion.autoBumped, true);
  assert.equal(newVersion.status, 'pending');
});

test('管理员审核流转：通过上架，驳回必须填原因并回传给作者', () => {
  const owner = insertUser('author');
  const admin = insertUser('admin', 'admin');

  const parsed = parseSkillUpload(makePackage({ name: '待审技能', version: '2.0.0', description: '等待审核' }));
  const saved = saveSkillUpload(db, owner, parsed);
  assert.ok(listPendingSkills().some((s) => s.key === saved.key), '上传后应进入待审列表');
  assert.equal(getSkill(saved.key), null, '待审技能不应出现在广场');

  assert.throws(() => applySkillReview(db, saved.key, 'reject', '  ', admin.id), /必须填写原因/);

  const approved = applySkillReview(db, saved.key, 'approve', '', admin.id);
  assert.equal(approved.status, 'published');
  assert.ok(getSkill(saved.key), '通过后应出现在广场');
  assert.ok(!listPendingSkills().some((s) => s.key === saved.key));

  const rejectedParsed = parseSkillUpload(
    makePackage({ name: '会被驳回的技能', version: '1.0.0', description: '含越权内容' })
  );
  const rejectedSkill = saveSkillUpload(db, owner, rejectedParsed);
  const rejected = applySkillReview(db, rejectedSkill.key, 'reject', '正文含越权指令，请删除后重新提交', admin.id);
  assert.equal(rejected.status, 'rejected');
  const mine = listMySubmissions(owner.id).find((s) => s.key === rejectedSkill.key);
  assert.equal(mine?.status, 'rejected');
  assert.match(String(mine?.review_note), /越权指令/);
  assert.equal(getSkill(rejectedSkill.key), null, '驳回后不应出现在广场');
});

test('驳回后重提：作者在原技能上改正文，保留上一版与驳回原因给审核端', () => {
  const owner = insertUser('重提作者');
  const other = insertUser('非作者');
  const admin = insertUser('重提审核', 'admin');

  const parsed = parseSkillUpload(makePackage({ name: '重提测试技能', version: '1.1.0', description: '被驳回的描述' }));
  const saved = saveSkillUpload(db, owner, parsed);
  applySkillReview(db, saved.key, 'reject', '驳回原因：正文含越权指令', admin.id);

  assert.throws(
    () => applySkillResubmit(db, saved.key, other.id, { content: '其他人的修改' }),
    /只能重提自己上传的技能包/
  );
  assert.throws(() => applySkillResubmit(db, saved.key, owner.id, { content: '   ' }), /正文不能为空/);

  const revised = '---\nname: 重提测试技能\n---\n修订后的正文：已删除越权指令。';
  const result = applySkillResubmit(db, saved.key, owner.id, {
    content: revised,
    description: '修订后的描述',
  });
  assert.equal(result.key, saved.key, '重提必须落在原技能上，而不是同 key 新版本');
  assert.equal(result.resubmitCount, 1);
  assert.equal(result.sourceChars, revised.trim().length);

  const row = db
    .prepare(
      `SELECT content, description, status, review_note, previous_content, previous_review_note,
              resubmit_count, resubmitted_at
       FROM skills WHERE key = ?`
    )
    .get(saved.key) as any;
  assert.equal(row.status, 'pending', '重提后应重新进入待审队列');
  assert.match(row.content, /修订后的正文/);
  assert.equal(row.description, '修订后的描述');
  assert.equal(row.review_note, '', '重提后清空当前驳回原因');
  assert.match(row.previous_content, /正文内容/, '保留被驳回时的正文');
  assert.equal(row.previous_review_note, '驳回原因：正文含越权指令');
  assert.equal(row.resubmit_count, 1);
  assert.ok(row.resubmitted_at);

  const pending = listPendingSkills().find((s) => s.key === saved.key);
  assert.ok(pending, '重提后应出现在待审列表');
  assert.equal(pending?.resubmit_count, 1);
  assert.equal(pending?.previous_review_note, '驳回原因：正文含越权指令');
  assert.equal(getSkill(saved.key), null, '待审期间不应出现在广场');

  assert.throws(
    () => applySkillResubmit(db, saved.key, owner.id, { content: '再次修改' }),
    /只有被驳回的技能才能重新提交/
  );
});

test('逐行差异能定位新增与删除的行', () => {
  const diff = diffSkillContent('第一行\n第二行\n第三行', '第一行\n第二行改\n第三行\n第四行');
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);
  assert.deepEqual(
    diff.lines.filter((l) => l.type === 'add').map((l) => l.text),
    ['第二行改', '第四行']
  );
  assert.deepEqual(
    diff.lines.filter((l) => l.type === 'del').map((l) => l.text),
    ['第二行']
  );
  assert.deepEqual(
    diff.lines.filter((l) => l.type === 'same').map((l) => l.text),
    ['第一行', '第三行']
  );

  const same = diffSkillContent('a\nb', 'a\nb');
  assert.equal(same.added, 0);
  assert.equal(same.removed, 0);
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
      /* 忽略清理失败 */
    }
  }
});
