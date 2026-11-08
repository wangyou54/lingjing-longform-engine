import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyItemsToParagraphs,
  chunkParagraphs,
  localProofread,
  normalizeItems,
  splitParagraphs,
  splitReferenceChapters,
} from '../lib/qa-text';

test('拆书分段：识别「第 N 章」并保留每章正文', () => {
  const text = ['第一章 开局', '他醒了。', '', '第二章 冲突', '有人敲门。', '', '第三章 升级', '门开了。'].join('\n');
  const chapters = splitReferenceChapters(text);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[0].idx, 1);
  assert.match(chapters[0].title, /第一章/);
  assert.match(chapters[1].body, /敲门/);
});

test('拆书分段：没有章节标记时按字数切块，保证每块都有内容', () => {
  const paragraph = '这是一段很长的正文内容，用于验证没有章节标题时的兜底切分。'.repeat(5);
  const text = Array.from({ length: 60 }, () => paragraph).join('\n');
  const chapters = splitReferenceChapters(text);
  assert.ok(chapters.length >= 2);
  chapters.forEach((c) => assert.ok(c.body.length > 0));
});

test('本地纠错：连续标点、叠字、中文里的英文标点都能报出，省略号不误报', () => {
  const items = localProofread(['他走了，，然后停下。', '这是的的问题。', '他说, 好。', '他沉默……']);
  const before = items.map((i) => i.before);
  assert.ok(before.includes('，，'));
  assert.ok(before.includes('的的'));
  assert.ok(before.includes('说,'));
  assert.ok(!before.includes('……'));
  assert.ok(items.every((i) => i.level === 'certain'));
});

test('逐条应用：只替换指定段落里的第一处，缺失片段标记失效', () => {
  const paragraphs = ['他走了，，然后停下。', '这是的的问题。'];
  const result = applyItemsToParagraphs(paragraphs, [
    { para: 1, before: '，，', after: '，' },
    { para: 2, before: '不存在', after: 'x' },
  ]);
  assert.equal(result.paragraphs[0], '他走了，然后停下。');
  assert.deepEqual(result.applied, [0]);
  assert.deepEqual(result.stale, [1]);
});

test('模型返回归一化：越界段号与缺字段条目被丢弃，重复条目去重', () => {
  const items = normalizeItems(
    [
      { para: 2, before: '原文', after: '改后', kind: 'typo', level: 'certain' },
      { para: 2, before: '原文', after: '改后', kind: 'typo', level: 'certain' },
      { para: 99, before: '越界', after: 'x' },
      { para: 3, before: '', after: 'x' },
    ],
    1,
    3
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].para, 2);
  assert.equal(items[0].level, 'certain');
});

test('分批：段数与字数都不超上限，段号连续', () => {
  const paragraphs = Array.from({ length: 25 }, (_, i) => `第${i}段` + '长'.repeat(200));
  const chunks = chunkParagraphs(paragraphs, 12, 2200);
  let expected = 1;
  chunks.forEach((c) => {
    assert.ok(c.paragraphs.length <= 12);
    assert.equal(c.start, expected);
    expected += c.paragraphs.length;
  });
  assert.equal(splitParagraphs('\n\n甲\n乙\n').length, 2);
});
