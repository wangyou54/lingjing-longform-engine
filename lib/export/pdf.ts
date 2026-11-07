import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Chapter, Volume, Work } from '../types';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function paragraphs(text: string) {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${esc(line)}</p>`)
    .join('\n');
}

function html(work: Work, author: string, volumes: Volume[], chapters: Chapter[]) {
  const groups = volumes
    .map((volume) => ({ title: volume.title, list: chapters.filter((c) => c.volume_id === volume.id) }))
    .filter((g) => g.list.some((c) => (c.final || c.draft || '').trim()));
  const known = new Set(volumes.map((v) => v.id));
  const orphans = chapters.filter((c) => !known.has(c.volume_id) && (c.final || c.draft || '').trim());
  if (orphans.length) groups.push({ title: '未分卷', list: orphans });

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${esc(work.title)}</title>
<style>
@page { size: A4; margin: 22mm 20mm; }
* { box-sizing: border-box; }
body { font-family: "Songti SC", "Noto Serif SC", "SimSun", "Microsoft YaHei", serif; color: #1b1b1b; font-size: 11.5pt; line-height: 1.95; margin: 0; }
.cover { text-align: center; padding-top: 58mm; page-break-after: always; }
.cover .genre { font-size: 10pt; letter-spacing: 0.18em; color: #777; }
.cover h1 { font-size: 30pt; font-weight: 500; letter-spacing: 0.08em; margin: 14mm 0 6mm; }
.cover .line { width: 24mm; height: 1.5px; background: #333; margin: 0 auto 8mm; }
.cover .meta { font-size: 10pt; color: #666; margin: 2mm 0; }
.cover .synopsis { text-align: left; font-size: 10.5pt; line-height: 1.9; color: #444; margin: 18mm 10mm 0; }
.volume-title { page-break-before: always; font-size: 20pt; font-weight: 600; margin: 42mm 0 12mm; text-align: center; }
.chapter { page-break-before: always; }
.chapter h1 { font-size: 17pt; font-weight: 600; margin: 0 0 8mm; letter-spacing: 0.02em; }
.chapter p { text-indent: 2em; margin: 0.55em 0; }
.chapter.first { page-break-before: auto; }
</style>
</head>
<body>
<section class="cover">
<p class="genre">${esc([work.genre, work.pov, work.tone].filter(Boolean).join(' · '))}</p>
<h1>${esc(work.title)}</h1>
<div class="line"></div>
<p class="meta">${esc(author)}</p>
<p class="meta">${esc(work.platform)}</p>
${work.synopsis ? `<p class="synopsis">${esc(work.synopsis)}</p>` : ''}
</section>
${groups
  .map(
    (group, gi) => `
<section class="volume">
${group.title && groups.length > 1 ? `<h1 class="volume-title">${esc(group.title)}</h1>` : ''}
${group.list
  .filter((c) => (c.final || c.draft || '').trim())
  .map(
    (c, ci) => `
<article class="chapter${gi === 0 && ci === 0 ? ' first' : ''}">
<h1>第 ${c.idx} 章 ${esc(c.title)}</h1>
${paragraphs(c.final || c.draft || '')}
</article>`
  )
  .join('\n')}
</section>`
  )
  .join('\n')}
</body>
</html>`;
}

function candidates() {
  const configured = process.env.LJ_CHROME_PATH?.trim();
  // 显式配置时以它为准：配置错了应当明确报错，而不是悄悄改用其他浏览器
  if (configured) return [configured];
  const list: string[] = [];
  if (process.platform === 'win32') {
    list.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    );
  } else if (process.platform === 'darwin') {
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  return list;
}

async function findBrowser() {
  for (const candidate of candidates()) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

function run(browser: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(browser, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.stdout?.on('data', () => {});
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('PDF 生成超时'));
    }, 40000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`浏览器启动失败：${err.message}。请检查 LJ_CHROME_PATH 是否指向可执行文件`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`浏览器打印失败（退出码 ${code}）：${stderr.trim().slice(-200) || '无错误输出'}`));
    });
  });
}

/** 用本机 Chrome / Edge 无头打印为 PDF，保证中文字体与排版可用 */
export async function buildPdf(work: Work, author: string, volumes: Volume[], chapters: Chapter[]): Promise<Buffer> {
  const usable = chapters.filter((c) => (c.final || c.draft || '').trim());
  if (!usable.length) throw new Error('还没有可导出的正文');
  const browser = await findBrowser();
  if (!browser) {
    const configured = process.env.LJ_CHROME_PATH?.trim();
    throw new Error(
      [
        configured
          ? `LJ_CHROME_PATH 指向的文件不存在或不可执行：${configured}。`
          : '未找到可用的 Chrome / Edge，无法生成 PDF。',
        '解决方案：1) 安装 Google Chrome 或 Microsoft Edge；2) 或设置环境变量 LJ_CHROME_PATH 指向浏览器可执行文件；',
        '3) 或改用 DOCX / EPUB / 分章 ZIP 导出，这些格式不依赖本机浏览器。',
      ].join('\n')
    );
  }

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lj-pdf-'));
  const htmlPath = path.join(tempRoot, 'book.html');
  const pdfPath = path.join(tempRoot, 'book.pdf');
  const profile = path.join(tempRoot, 'profile');
  try {
    await fs.writeFile(htmlPath, html(work, author, volumes, chapters), 'utf8');
    const fileUrl = 'file:///' + encodeURI(htmlPath.replace(/\\/g, '/'));
    await run(browser, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      `--user-data-dir=${profile}`,
      `--print-to-pdf=${pdfPath}`,
      '--print-to-pdf-no-header',
      fileUrl,
    ]);
    try {
      return await fs.readFile(pdfPath);
    } catch {
      throw new Error('浏览器已退出，但没有生成 PDF 文件。请尝试更换 Chrome/Edge，或改用 DOCX / EPUB 导出。');
    }
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}
