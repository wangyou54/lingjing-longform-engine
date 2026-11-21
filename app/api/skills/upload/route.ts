import { readFormLimited, BodyTooLargeError } from '@/lib/http-body';
import { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import {
  MAX_UPLOAD_BYTES,
  SkillUploadError,
  parseSkillUpload,
  saveSkillUpload,
  validateUploadFileName,
  validateUploadSize,
  type UploadMode,
} from '@/lib/skills-upload';

export const maxDuration = 60;

const MODES: UploadMode[] = ['upload', 'overwrite', 'new-version'];

function fail(e: unknown) {
  if (e instanceof SkillUploadError) {
    return Response.json({ ok: false, code: e.code, error: e.message, ...e.detail }, { status: e.status });
  }
  return Response.json(
    { ok: false, code: 'UPLOAD_FAILED', error: e instanceof Error ? e.message : '上传失败，请稍后重试' },
    { status: 400 }
  );
}

/**
 * 上传技能包（zip）。
 * 解析 → 安全校验 → 清单字段校验 → 同名同版本检测 → 落库，任一步失败都不会写入数据库。
 * 上传与覆盖都会进入待审队列；覆盖/新版本由前端在 409 后二次确认再提交。
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ ok: false, error: '请先登录' }, { status: 401 });

    let form: FormData;
    try {
      form = await readFormLimited(req, MAX_UPLOAD_BYTES + 1024 * 1024);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return Response.json({ ok: false, error: '上传内容过大' }, { status: 413 });
      return Response.json({ ok: false, error: '请求格式错误，请重新选择 zip 文件上传' }, { status: 400 });
    }

    const file = form.get('file');
    if (!(file instanceof File)) {
      return Response.json({ ok: false, error: '没有收到文件，请选择 zip 技能包' }, { status: 400 });
    }
    validateUploadFileName(file.name);
    validateUploadSize(file.size);

    const modeRaw = String(form.get('mode') || 'upload');
    if (!MODES.includes(modeRaw as UploadMode)) {
      return Response.json({ ok: false, error: `不支持的提交方式：${modeRaw}` }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseSkillUpload(buffer);
    const result = saveSkillUpload(getDb(), user, parsed, {
      mode: modeRaw as UploadMode,
      existingKey: String(form.get('existingKey') || ''),
    });

    revalidatePath('/app/skills');
    revalidatePath('/admin/skills');
    return Response.json({
      ok: true,
      ...result,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      message: result.overwritten
        ? `已覆盖《${result.name}》v${result.version}，重新进入待审核`
        : `已提交《${result.name}》v${result.version}：${result.fileCount} 个文件，等待管理员审核`,
    });
  } catch (e) {
    return fail(e);
  }
}
