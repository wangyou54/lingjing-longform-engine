import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertScript, scriptMapSize, toSimplified, toTraditional } from '../lib/export/script';
import { buildCommentsMarkdown, type CommentExportRow } from '../lib/export/comments';
import type { Chapter, Work } from '../lib/types';

function chapter(id: number, idx: number, title: string): Chapter {
  return { id, idx, title, volume_id: 1, final: '', draft: '' } as Chapter;
}

const work = { id: 1, title: '雪夜', synopsis: '' } as Work;

test('繁简映射：常用字双向转换且映射表规模合理', () => {
  const size = scriptMapSize();
  assert.ok(size.toSimplified > 600, `繁→简映射过小：${size.toSimplified}`);
  assert.ok(size.toTraditional > 600, `简→繁映射过小：${size.toTraditional}`);

  assert.equal(toSimplified('這是一個風雪交加的夜晚，我們沒有退路。'), '这是一个风雪交加的夜晚，我们没有退路。');
  assert.equal(toTraditional('这是一个风雪交加的夜晚，我们没有退路。'), '這是一個風雪交加的夜晚，我們沒有退路。');
});

test('简转繁：一词多形的字保留原字，不制造错别字', () => {
  // 「只」对应「只 / 隻」，「发」对应「發 / 髮」，「后」对应「後 / 后」，单字表无法判断，宁可不转
  assert.match(toTraditional('只有一个人'), /只有/);
  assert.ok(!toTraditional('只有一个人').includes('隻'));
  assert.ok(!toTraditional('头发').includes('髮'));
  // 「后」本身不转（可能对应「后 / 後」两个繁体），其余字仍按表转换
  assert.ok(!toTraditional('后来').includes('後'));
});

test('繁简转换：未收录的字原样保留，原文模式不做改动', () => {
  assert.equal(convertScript('龙神纪元', 'original'), '龙神纪元');
  assert.equal(convertScript('龙神纪元', 'simplified'), '龙神纪元');
  assert.equal(convertScript('龘', 'simplified'), '龘');
});

const rows: CommentExportRow[] = [
  {
    chapter_id: 1,
    parent_id: null,
    paragraph_index: 2,
    quote: '他握緊拳頭',
    content: '这里动作太急，可以补一句停顿。',
    resolved: 0,
    created_at: '2026-11-01 10:00:00',
    author: '主编',
  },
  {
    chapter_id: 1,
    parent_id: 9,
    paragraph_index: 2,
    quote: '',
    content: '已按意见拆成两句。',
    resolved: 1,
    created_at: '2026-11-02 09:00:00',
    author: '作者',
  },
  {
    chapter_id: 2,
    parent_id: null,
    paragraph_index: 0,
    quote: '',
    content: '開頭節奏不錯。',
    resolved: 1,
    created_at: '2026-11-03 12:00:00',
    author: '编辑',
  },
];

test('批注导出：按章节分组、段落号从 1 开始、回复缩进、状态可辨', () => {
  const md = buildCommentsMarkdown(work, [chapter(1, 1, '雪夜来客'), chapter(2, 2, '旧信')], rows);
  assert.match(md, /^# 《雪夜》批注/m);
  assert.match(md, /共 3 条批注，未解决 1 条，已解决 2 条/);
  assert.match(md, /## 第 1 章 雪夜来客/);
  assert.match(md, /## 第 2 章 旧信/);
  assert.match(md, /\*\*第 3 段\*\* · 未解决 · 主编/);
  assert.match(md, /原文：他握緊拳頭/);
  // 回复行以引用缩进，且仍保留段落与状态
  assert.match(md, /^> - \*\*第 3 段\*\* · 已解决 · 作者/m);
});

test('批注导出：繁简转换作用于摘录与批注正文，且可按章节过滤', () => {
  const md = buildCommentsMarkdown(work, [chapter(1, 1, '雪夜来客')], rows, 'simplified');
  assert.match(md, /原文：他握紧拳头/);
  assert.ok(!md.includes('第 2 章 旧信'), '按章节过滤后不应出现未传入章节的批注');
  assert.match(md, /共 2 条批注/);
});

test('批注导出：没有批注时给出明确提示而不是空文件', () => {
  const md = buildCommentsMarkdown(work, [chapter(1, 1, '雪夜来客')], []);
  assert.match(md, /还没有批注/);
});
