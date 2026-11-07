import test from 'node:test';
import assert from 'node:assert/strict';
import { requireTaskPrice } from '../lib/ai/gateway';
import { AIError } from '../lib/ai/error';
import { PREP_TASK_KEYS, strictJSON } from '../lib/ai/prep';
import { COVER_SIZES } from '../lib/cover-constants';
import { sniffImageMime } from '../lib/ai/cover';

test('计费项缺价时明确报「计费项未配置」而不是按 0 计费', () => {
  assert.throws(
    () => requireTaskPrice('__not_configured__'),
    (e: unknown) => {
      assert.ok(e instanceof AIError);
      assert.equal((e as AIError).code, 'PRICE_MISSING');
      assert.match((e as Error).message, /计费项未配置/);
      return true;
    }
  );
});

test('结构化生成：容忍 Markdown 代码围栏并解析 JSON', () => {
  assert.deepEqual(strictJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(strictJSON('  [1,2,3]  '), [1, 2, 3]);
});

test('结构化生成：截断或非 JSON 必须抛错（交给网关失败退款）', () => {
  assert.throws(() => strictJSON('{"a":'), /JSON/i);
  assert.throws(() => strictJSON('好的，这是结果：'), /JSON/i);
});

test('五项前期准备各有独立计费 key，不共用旧 key', () => {
  assert.deepEqual(PREP_TASK_KEYS, {
    world: 'setup.world',
    characters: 'setup.characters',
    power: 'setup.power',
    volume: 'outline.volume',
    chapters: 'outline.chapters',
  });
});

test('封面只暴露上游确实支持的尺寸规格', () => {
  assert.deepEqual(
    COVER_SIZES.map((s) => s.value),
    ['1024x1536', '1024x1024', '1536x1024']
  );
});

test('封面文件类型按文件头校验，伪造 MIME 会被拒绝', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = Buffer.from('RIFF____WEBP', 'ascii');
  const gif = Buffer.from('GIF89a______', 'ascii');

  assert.equal(sniffImageMime(png), 'image/png');
  assert.equal(sniffImageMime(jpeg), 'image/jpeg');
  assert.equal(sniffImageMime(webp), 'image/webp');
  assert.equal(sniffImageMime(gif), null);
});
