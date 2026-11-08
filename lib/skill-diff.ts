export interface SkillDiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

export interface SkillDiff {
  lines: SkillDiffLine[];
  added: number;
  removed: number;
}

/**
 * 按行比较两版 SKILL.md：审核端据此看到「驳回后重提改了什么」。
 * 纯函数，不依赖数据库，客户端审核面板可直接使用。
 */
export function diffSkillContent(previous: string, next: string): SkillDiff {
  const a = String(previous || '').replace(/\r\n/g, '\n').split('\n');
  const b = String(next || '').replace(/\r\n/g, '\n').split('\n');
  const lines: SkillDiffLine[] = [];
  const added = { n: 0 };
  const removed = { n: 0 };

  // 极端长文退化成整段替换，避免 O(n*m) 的动态规划表耗尽内存
  if (a.length * b.length > 250000) {
    for (const text of a) {
      lines.push({ type: 'del', text });
      removed.n += 1;
    }
    for (const text of b) {
      lines.push({ type: 'add', text });
      added.n += 1;
    }
    return { lines, added: added.n, removed: removed.n };
  }

  const dp: Int32Array[] = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ type: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'del', text: a[i] });
      removed.n += 1;
      i += 1;
    } else {
      lines.push({ type: 'add', text: b[j] });
      added.n += 1;
      j += 1;
    }
  }
  while (i < a.length) {
    lines.push({ type: 'del', text: a[i] });
    removed.n += 1;
    i += 1;
  }
  while (j < b.length) {
    lines.push({ type: 'add', text: b[j] });
    added.n += 1;
    j += 1;
  }
  return { lines, added: added.n, removed: removed.n };
}
