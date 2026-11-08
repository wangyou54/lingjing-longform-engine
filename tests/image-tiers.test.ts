import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findTier,
  lowestTierPrice,
  parseImageTierConfig,
  serializeImageTierConfig,
  tierDimensions,
  tierUpstreamLabel,
  validateImageTierConfig,
} from '../lib/image-tiers';

test('档位：兼容旧数组写法，默认按 size 参数发送', () => {
  const config = parseImageTierConfig('[{"key":"2K","price":2},{"key":"1k","price":1}]');
  assert.equal(config.mode, 'size');
  assert.deepEqual(
    config.tiers.map((t) => t.key),
    ['1k', '2k'],
    '档位按长边排序，方便界面从低到高展示'
  );
});

test('档位：对象写法保留 quality 模式并去重', () => {
  const config = parseImageTierConfig(
    '{"mode":"quality","tiers":[{"key":"1k","price":1},{"key":"1K","price":1.2},{"key":"4k","price":4}]}'
  );
  assert.equal(config.mode, 'quality');
  assert.equal(config.tiers.length, 2, '重复档位只保留第一个');
  assert.equal(findTier(config, '4k')?.price, 4);
});

test('档位校验：至少一档、档位合法、价格必须大于 0、不能重复', () => {
  assert.match(String(validateImageTierConfig('[]')), /至少配置一个/);
  assert.match(String(validateImageTierConfig('{"mode":"size","tiers":[{"key":"8k","price":1}]}')), /未知清晰度档位/);
  assert.match(String(validateImageTierConfig('{"mode":"size","tiers":[{"key":"1k","price":0}]}')), /价格必须大于 0/);
  assert.match(
    String(validateImageTierConfig('{"mode":"size","tiers":[{"key":"1k","price":1},{"key":"1K","price":2}]}')),
    /档位重复/
  );
  assert.equal(validateImageTierConfig('{"mode":"size","tiers":[{"key":"1k","price":0.5},{"key":"2k","price":1.5}]}'), null);
  assert.equal(validateImageTierConfig('{"mode":"quality","tiers":[{"key":"4k","price":3}]}'), null);
});

test('档位厂商参数：quality 模式优先用配置值，留空回退档位名，非法字符被拒绝', () => {
  const config = parseImageTierConfig(
    '{"mode":"quality","tiers":[{"key":"2k","price":2,"upstream":"high"},{"key":"4k","price":4}]}'
  );
  assert.equal(tierUpstreamLabel(findTier(config, '2k')!), 'high');
  assert.equal(tierUpstreamLabel(findTier(config, '4k')!), '4K', '未配置时回退档位名');

  const roundtrip = parseImageTierConfig(
    serializeImageTierConfig({ mode: 'quality', tiers: [{ key: '1k', price: 1, upstream: 'standard' }] })
  );
  assert.equal(roundtrip.tiers[0].upstream, 'standard');

  assert.match(
    String(validateImageTierConfig('{"mode":"quality","tiers":[{"key":"2k","price":2,"upstream":"超清"}]}')),
    /只能包含字母、数字/
  );
  const longUpstream = 'a'.repeat(41);
  assert.match(
    String(validateImageTierConfig(`{"mode":"quality","tiers":[{"key":"2k","price":2,"upstream":"${longUpstream}"}]}`)),
    /不超过 40/
  );
  assert.equal(validateImageTierConfig('{"mode":"quality","tiers":[{"key":"2k","price":2,"upstream":"hd"}]}'), null);
});

test('档位尺寸：长边固定，短边按比例计算并对齐到 16', () => {
  assert.deepEqual(tierDimensions('1024x1536', 1024), { width: 688, height: 1024 });
  assert.deepEqual(tierDimensions('1024x1536', 1536), { width: 1024, height: 1536 });
  assert.deepEqual(tierDimensions('1024x1536', 2048), { width: 1360, height: 2048 });
  assert.deepEqual(tierDimensions('1024x1536', 4096), { width: 2736, height: 4096 });
  assert.deepEqual(tierDimensions('1024x1024', 2048), { width: 2048, height: 2048 });
  assert.deepEqual(tierDimensions('1536x1024', 2048), { width: 2048, height: 1360 });
});

test('档位尺寸：非法比例按竖版 2:3 兜底，不会算出 0 宽高', () => {
  assert.deepEqual(tierDimensions('oops', 1024), { width: 688, height: 1024 });
});

test('档位价格：序列化保留两位小数以内数值，最低价只取正价', () => {
  const config = parseImageTierConfig(
    serializeImageTierConfig({ mode: 'size', tiers: [{ key: '1k', price: 0.35 }, { key: '4k', price: 2.4 }] })
  );
  assert.equal(lowestTierPrice(config), 0.35);
  assert.equal(lowestTierPrice(parseImageTierConfig('{"mode":"size","tiers":[{"key":"1k","price":0}]}')), 0);
});
