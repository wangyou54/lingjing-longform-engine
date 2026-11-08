import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getDb } from '../lib/db';
import { generate, generateImage } from '../lib/ai/gateway';
import { AIError } from '../lib/ai/error';
import { strictJSON } from '../lib/ai/prep';
import { generateCoverPrompt } from '../lib/ai/cover';
import { buildCoverTitleSvg, composeCoverPrompt } from '../lib/cover-art';
import { shouldConfirmCoverOverwrite } from '../lib/cover-constants';
import { encryptSecret } from '../lib/secrets';
import type { User } from '../lib/types';

const db = getDb();

let server: http.Server;
let base = '';
let delayMs = 0;
let failStatus = 0;
let strictSize = false;
let strictMultiple16 = false;
let jsonReply: string | null = null;
let lastBody = '';

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    res.on('error', () => {
      /* 客户端中断后写响应会失败，测试里忽略 */
    });
    req.on('end', () => {
      lastBody = raw;
      setTimeout(() => {
        if (res.destroyed) return;
        if (failStatus) {
          res.writeHead(failStatus, { 'Content-Type': 'application/json' });
          res.end('{"error":"invalid request"}');
          return;
        }
        if (req.url?.includes('/images/generations')) {
          if (strictMultiple16) {
            const body = JSON.parse(raw || '{}') as { size?: string };
            const [width, height] = String(body.size ?? '').split('x').map(Number);
            if (body.size && (width % 16 || height % 16 || Math.max(width, height) >= 3840)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: { message: `Invalid value: '${body.size}'. Both edges must be a multiple of 16.` },
                })
              );
              return;
            }
          }
          if (strictSize) {
            const body = JSON.parse(raw || '{}') as { size?: string };
            const allowed = ['1024x1024', '1536x1024', '1024x1536'];
            if (body.size && !allowed.includes(body.size)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: { message: `Invalid value: '${body.size}'. Supported values are: ${allowed.join(', ')}.` },
                })
              );
              return;
            }
          }
          const b64 = Buffer.alloc(2048, 7).toString('base64');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ b64_json: b64 }] }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: jsonReply ?? '这不是 JSON' } }],
            usage: { prompt_tokens: 6, completion_tokens: 4 },
          })
        );
      }, delayMs);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
      resolve();
    });
  });
});

after(() => {
  server?.close();
});

function makeUser(name: string, points = 1000): User {
  const row = db
    .prepare(
      `INSERT INTO users (email, password_hash, name, role, plan, points, quota_points)
       VALUES (?, 'x', ?, 'user', 'free', ?, 0) RETURNING *`
    )
    .get(`${name}-${Date.now()}-${Math.random()}@test.local`, name, points) as User;
  return row;
}

function makeImageModel(tiers = '{"mode":"size","tiers":[{"key":"1k","price":1},{"key":"2k","price":2}]}') {
  return Number(
    db
      .prepare(
        `INSERT INTO models (tier, provider, model_id, label, kind, status, enabled, price_in, price_out, price_unit, api_base, api_key, image_tokens, image_tiers)
         VALUES ('test', 'custom', 'mock-image', '测试图像模型', 'image', 'active', 1, 1, 0, 'per_image', ?, ?, 1, ?)`
      )
      .run(base, encryptSecret('test-image-key'), tiers).lastInsertRowid
  );
}

function makeTextModel() {
  return Number(
    db
      .prepare(
        `INSERT INTO models (tier, provider, model_id, label, kind, status, enabled, price_in, price_out, price_unit, api_base, api_key)
         VALUES ('test', 'custom', 'mock-text', '测试文本模型', 'text', 'active', 1, 1, 2, 'per_1m_tokens', ?, ?)`
      )
      .run(base, encryptSecret('test-text-key')).lastInsertRowid
  );
}

function ensureTaskPrice(taskKey: string, points = 10) {
  db.prepare(
    `INSERT OR IGNORE INTO task_prices (task_key, name, points, pricing_mode, enabled) VALUES (?, '测试计费项', ?, 'task', 1)`
  ).run(taskKey, points);
}

const lastLog = (userId: number) =>
  db
    .prepare(`SELECT status, note, points FROM usage_logs WHERE user_id = ? ORDER BY id DESC LIMIT 1`)
    .get(userId) as { status: string; note: string; points: number } | undefined;

function makeWork(userId: number, coverUrl: string | null = null) {
  return Number(
    db
      .prepare(`INSERT INTO works (user_id, title, genre, cover_url) VALUES (?, '封面测试作品', '悬疑', ?)`)
      .run(userId, coverUrl).lastInsertRowid
  );
}

test('封面：没有任何图像模型时返回可读引导态，而不是抛未捕获异常', async () => {
  const user = makeUser('no-image');
  await assert.rejects(
    () => generateImage(user, { prompt: '测试封面' }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'NO_IMAGE_MODEL');
      assert.match(err.message, /管理员尚未配置可用的图像模型/);
      return true;
    }
  );
});

test('封面：中断生成会全额退款，并记录失败原因', async () => {
  const user = makeUser('abort-cover');
  const modelId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  delayMs = 400;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 100);
  try {
    await assert.rejects(
      () => generateImage(user, { prompt: '雨夜旧城', modelId, tier: '1k', signal: controller.signal }),
      (err: unknown) => {
        assert.ok(err instanceof AIError);
        assert.equal(err.code, 'ABORTED');
        assert.match(err.message, /已中断封面生成，本次费用已退还/);
        return true;
      }
    );
  } finally {
    clearTimeout(timer);
  }
  delayMs = 0;
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000, '中断后积分必须回到预扣前');
  const log = lastLog(user.id);
  assert.equal(log?.status, 'failed');
  assert.match(String(log?.note), /用户中断，已退款/);
});

test('封面：上游 4xx 给出可读提示并全额退款，不产生候选图', async () => {
  const user = makeUser('http-cover');
  const modelId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  failStatus = 400;
  try {
    await assert.rejects(
      () => generateImage(user, { prompt: '雨夜旧城', modelId, tier: '1k' }),
      (err: unknown) => {
        assert.ok(err instanceof AIError);
        assert.equal(err.code, 'PROVIDER_ERROR');
        assert.match(err.message, /模型服务返回 400/);
        return true;
      }
    );
  } finally {
    failStatus = 0;
  }
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000, '上游失败必须全额退款');
  assert.equal(lastLog(user.id)?.status, 'failed');
});

test('封面：成功出图按张扣费，返回图片与单价', async () => {
  const user = makeUser('ok-cover');
  const modelId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  const result = await generateImage(user, { prompt: '雨夜旧城', modelId, size: '1024x1536', tier: '1k' });
  assert.equal(result.buffer.length, 2048);
  assert.equal(result.mime, 'image/png');
  assert.equal(result.cost, 100, '每张 1 元，按 100 积分 / 元计');
  const body = JSON.parse(lastBody) as { response_format?: string };
  assert.equal(body.response_format, undefined, '不传 response_format，gpt-image 系上游不认该字段');
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 900);
  assert.equal(lastLog(user.id)?.status, 'success');
});

test('封面：上游只接受固定尺寸时自动换通用尺寸重试并成功出图', async () => {
  const user = makeUser('fixed-size');
  const modelId = makeImageModel('{"mode":"size","tiers":[{"key":"1k","price":1}]}');
  ensureTaskPrice('cover_image', 10);
  strictSize = true;
  try {
    const result = await generateImage(user, { prompt: '雨夜旧城', modelId, size: '1024x1536', tier: '1k' });
    assert.equal(result.buffer.length, 2048);
    const body = JSON.parse(lastBody) as { size?: string };
    assert.equal(body.size, '1024x1536', '精确尺寸被拒后必须换通用 2:3 尺寸重试');
  } finally {
    strictSize = false;
  }
  const log = lastLog(user.id);
  assert.equal(log?.status, 'success');
  assert.match(String(log?.note), /上游尺寸适配/);
  assert.equal(Number(log?.points), 100);
});

test('封面：未传清晰度档位直接拒绝，不扣费', async () => {
  const user = makeUser('no-tier');
  const modelId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  await assert.rejects(
    () => generateImage(user, { prompt: '雨夜旧城', modelId }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'IMAGE_TIER_REQUIRED');
      return true;
    }
  );
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000);
});

test('封面：请求模型不支持的档位时拒绝，且不扣费', async () => {
  const user = makeUser('unsupported-tier');
  const modelId = makeImageModel('{"mode":"size","tiers":[{"key":"1k","price":1}]}');
  ensureTaskPrice('cover_image', 10);
  await assert.rejects(
    () => generateImage(user, { prompt: '雨夜旧城', modelId, tier: '4k' }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'IMAGE_TIER_UNSUPPORTED');
      assert.match(err.message, /不支持 4K 档位/);
      return true;
    }
  );
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000);
});

test('封面：档位未定价按 PRICE_MISSING 明确报错，不按最低档兜底', async () => {
  const user = makeUser('unpriced-tier');
  const modelId = makeImageModel('{"mode":"size","tiers":[{"key":"1k","price":1},{"key":"2k","price":0}]}');
  ensureTaskPrice('cover_image', 10);
  await assert.rejects(
    () => generateImage(user, { prompt: '雨夜旧城', modelId, tier: '2k' }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'PRICE_MISSING');
      assert.match(err.message, /2K 的价格必须大于 0/);
      return true;
    }
  );
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000);
});

test('封面：按所选档位价格计费，并向上游发送计算后的宽高', async () => {
  const user = makeUser('tier-price');
  const modelId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  const result = await generateImage(user, { prompt: '雨夜旧城', modelId, size: '1024x1536', tier: '2k' });
  assert.equal(result.cost, 200, '2K 档每张 2 元 = 200 积分');
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 800);
  const body = JSON.parse(lastBody) as { size?: string; quality?: string };
  assert.equal(body.size, '1360x2048', '长边 2048，2:3 短边按比例对齐到 16');
  assert.equal(body.quality, undefined);
  assert.match(String(lastLog(user.id)?.note), /2K 1360x2048/);
});

test('封面：quality 模式的模型发送档位名，不发 size', async () => {
  const user = makeUser('quality-mode');
  const modelId = makeImageModel('{"mode":"quality","tiers":[{"key":"1k","price":1}]}');
  ensureTaskPrice('cover_image', 10);
  await generateImage(user, { prompt: '雨夜旧城', modelId, size: '1024x1536', tier: '1k' });
  const body = JSON.parse(lastBody) as { size?: string; quality?: string };
  assert.equal(body.quality, '1K');
  assert.equal(body.size, undefined);
});

test('封面：gpt-image-2 要求宽高为 16 的倍数，1K 档位直接通过', async () => {
  const user = makeUser('multiple16');
  const modelId = makeImageModel('{"mode":"size","tiers":[{"key":"1k","price":1}]}');
  ensureTaskPrice('cover_image', 10);
  strictMultiple16 = true;
  try {
    const result = await generateImage(user, { prompt: '雨夜旧城', modelId, size: '1024x1536', tier: '1k' });
    assert.equal(result.buffer.length, 2048);
    const body = JSON.parse(lastBody) as { size?: string };
    assert.equal(body.size, '688x1024', '短边必须对齐到 16，而不是旧的 8');
  } finally {
    strictMultiple16 = false;
  }
  const log = lastLog(user.id);
  assert.equal(log?.status, 'success');
  assert.doesNotMatch(String(log?.note), /上游尺寸适配/);
});

test('封面：候选图生成不写作品封面，只有用户选定后才会落盘', async () => {
  const user = makeUser('candidate-only');
  const modelId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  const workId = makeWork(user.id);
  const result = await generateImage(user, { prompt: '雨夜旧城', modelId, tier: '1k', workId });
  assert.ok(result.buffer.length > 0, '候选图本身生成成功');
  const row = db.prepare(`SELECT cover_url FROM works WHERE id = ?`).get(workId) as { cover_url: string | null };
  assert.equal(row.cover_url, null, '未选中的候选图不得写入作品封面');
});

test('封面：已有封面时必须先二次确认，无封面可直接设置', () => {
  assert.equal(shouldConfirmCoverOverwrite('/api/covers/9-123.png'), true);
  assert.equal(shouldConfirmCoverOverwrite(null), false);
  assert.equal(shouldConfirmCoverOverwrite(undefined), false);
});

test('结构化输出：校验失败按失败处理并全额退款', async () => {
  const user = makeUser('invalid-json');
  const modelId = makeTextModel();
  ensureTaskPrice('__test_structured', 10);
  await assert.rejects(
    () =>
      generate({
        taskKey: '__test_structured',
        prompt: '请输出 JSON',
        user,
        module: '测试',
        modelId,
        useCache: false,
        validate: (content: string) => strictJSON(content),
      }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'INVALID_OUTPUT');
      assert.match(err.message, /无法校验，本次不计费/);
      return true;
    }
  );
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000, '校验失败必须退回预扣积分');
  assert.equal(lastLog(user.id)?.status, 'failed');
});

test('封面提示词：走文本模型产出结构化 JSON，书名以作品名为准、可编辑', async () => {
  const user = makeUser('cover-prompt');
  const modelId = makeTextModel();
  ensureTaskPrice('cover_prompt', 10);
  const workId = makeWork(user.id);
  db.prepare(`UPDATE works SET synopsis = '雨夜里主角失去挚友，独自追查真相' WHERE id = ?`).run(workId);
  jsonReply = JSON.stringify({
    title: '模型写错的书名',
    subject: '雨夜中撑一把断伞的男人',
    scene: '旧城巷口的积水与霓虹',
    composition: '竖版 2:3，主体偏中下，上方留白',
    lighting: '冷蓝侧逆光',
    palette: '青灰为主，少量暖橙点缀',
    style: '写实电影感',
    negative: '水印、多余文字',
  });
  lastBody = '';
  try {
    const res = await generateCoverPrompt(user, workId, { modelId, titleMode: 'ai', titlePosition: 'top' });
    assert.equal(res.title, '封面测试作品', '书名必须以作品名为准，不接受模型改写');
    assert.equal(res.fields.subject, '雨夜中撑一把断伞的男人');
    assert.equal(res.fields.scene, '旧城巷口的积水与霓虹');
    assert.ok(res.cost > 0);
    assert.match(res.promptText, /封面测试作品/, '最终提示词必须包含书名硬要求');
    assert.match(lastBody, /雨夜里主角失去挚友/, '提示词生成必须读懂梗概等作品资料，而不是只拼书名');
  } finally {
    jsonReply = null;
  }
  assert.equal(lastLog(user.id)?.status, 'success');
});

test('封面提示词：结构校验失败时全额退款，不会吞掉作者已有的编辑内容', async () => {
  const user = makeUser('cover-prompt-invalid');
  const modelId = makeTextModel();
  ensureTaskPrice('cover_prompt', 10);
  const workId = makeWork(user.id);
  jsonReply = '这不是 JSON';
  lastBody = '';
  try {
    await assert.rejects(
      () => generateCoverPrompt(user, workId, { modelId, titleMode: 'overlay' }),
      (err: unknown) => {
        assert.ok(err instanceof AIError);
        assert.equal(err.code, 'INVALID_OUTPUT');
        return true;
      }
    );
  } finally {
    jsonReply = null;
  }
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000, '提示词校验失败必须退回预扣积分');
  assert.equal(lastLog(user.id)?.status, 'failed');
});

test('模型类型不混：文本模型不能出图，图像模型不能写提示词', async () => {
  const user = makeUser('model-kind');
  const textId = makeTextModel();
  const imageId = makeImageModel();
  ensureTaskPrice('cover_image', 10);
  ensureTaskPrice('cover_prompt', 10);

  await assert.rejects(
    () => generateImage(user, { prompt: '测试', modelId: textId }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'MODEL_KIND');
      assert.match(err.message, /不是图像模型/);
      return true;
    }
  );
  await assert.rejects(
    () => generate({ taskKey: 'cover_prompt', prompt: '测试', user, modelId: imageId, module: '封面', useCache: false }),
    (err: unknown) => {
      assert.ok(err instanceof AIError);
      assert.equal(err.code, 'MODEL_KIND');
      assert.match(err.message, /不是文本模型/);
      return true;
    }
  );
  const balance = db.prepare(`SELECT points FROM users WHERE id = ?`).get(user.id) as { points: number };
  assert.equal(balance.points, 1000, '模型类型不匹配不能扣费');
});

test('书名：AI 直出与生成后叠加是两套互斥要求', () => {
  const fields = {
    subject: '雨夜撑伞人',
    scene: '旧城巷口',
    composition: '竖版 2:3',
    lighting: '冷光',
    palette: '青灰',
    style: '写实',
    negative: '水印',
  };
  const ai = composeCoverPrompt(fields, '双魂龙神', 'ai', 'top');
  assert.match(ai, /必须逐字呈现中文书名「双魂龙神」/);
  assert.match(ai, /上方留白处/);

  const overlay = composeCoverPrompt(fields, '双魂龙神', 'overlay', 'bottom');
  assert.match(overlay, /不得出现任何文字/);
  assert.doesNotMatch(overlay, /必须逐字呈现/, '叠加模式不能让图像模型先写书名');
  assert.doesNotMatch(overlay, /双魂龙神/, '叠加模式的书名不应进提示词');
  assert.match(overlay, /下方保留约 1\/5/);
});

test('书名叠加：SVG 合成含位图与转义后的中文书名', () => {
  const svg = buildCoverTitleSvg({
    dataUrl: 'data:image/png;base64,QUJD',
    title: '双魂<龙神',
    width: 1024,
    height: 1536,
    position: 'bottom',
  });
  assert.match(svg, /viewBox="0 0 1024 1536"/);
  assert.match(svg, /data:image\/png;base64,QUJD/);
  assert.match(svg, /双魂&lt;龙神/, '书名必须 XML 转义，避免破坏 SVG');
  assert.match(svg, /font-family="'Noto Serif SC'/, '中文书名使用衬线字体，保证可读');
  assert.match(svg, /text-anchor="middle"/);

  const top = buildCoverTitleSvg({ dataUrl: 'data:image/png;base64,QUJD', title: '书名', width: 1024, height: 1536, position: 'top' });
  assert.notEqual(top, svg, '书名位置必须影响合成结果');
});

