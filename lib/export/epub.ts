import type { Chapter, Work } from '../types';
import { zip } from './zip';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function paragraphs(text: string) {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${esc(line)}</p>`)
    .join('\n');
}

const CSS = `
body { font-family: "Songti SC", "Noto Serif SC", "SimSun", serif; line-height: 1.9; margin: 5% 8%; color: #1b1b1b; }
h1 { font-size: 1.6em; margin: 2.5em 0 0.6em; font-weight: 600; page-break-before: always; }
h1.first { page-break-before: auto; }
h2 { font-size: 1.25em; margin: 2em 0 0.5em; }
p { text-indent: 2em; margin: 0.65em 0; }
.title-page { text-align: center; margin-top: 22%; }
.title-page h1 { font-size: 2.2em; page-break-before: auto; margin-bottom: 0.8em; }
.title-page .meta { color: #666; text-indent: 0; }
.title-page .synopsis { text-align: left; text-indent: 2em; margin-top: 2em; color: #333; }
`;

function titlePage(work: Work, author: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head><meta charset="utf-8"/><title>${esc(work.title)}</title><link rel="stylesheet" href="style.css" type="text/css"/></head>
<body>
<div class="title-page">
<h1>${esc(work.title)}</h1>
<p class="meta">${esc([work.genre, work.pov, work.tone].filter(Boolean).join(' · '))}</p>
<p class="meta">${esc(author)}</p>
${work.synopsis ? `<p class="synopsis">${esc(work.synopsis)}</p>` : ''}
</div>
</body>
</html>`;
}

function chapterPage(work: Work, chapter: Chapter) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head><meta charset="utf-8"/><title>第 ${chapter.idx} 章 ${esc(chapter.title)}</title><link rel="stylesheet" href="style.css" type="text/css"/></head>
<body>
<h1>第 ${chapter.idx} 章 ${esc(chapter.title)}</h1>
${paragraphs(chapter.final || chapter.draft || '')}
</body>
</html>`;
}

function navXhtml(work: Work, chapters: Chapter[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head><meta charset="utf-8"/><title>目录</title><link rel="stylesheet" href="style.css" type="text/css"/></head>
<body>
<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops">
<h1 class="first">目录</h1>
<ol>
${chapters.map((c) => `<li><a href="chapter-${c.id}.xhtml">第 ${c.idx} 章 ${esc(c.title)}</a></li>`).join('\n')}
</ol>
</nav>
</body>
</html>`;
}

export function buildEpub(work: Work, author: string, chapters: Chapter[]): Buffer {
  const usable = chapters.filter((c) => (c.final || c.draft || '').trim());
  const nav = navXhtml(work, usable);
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
    '<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>',
    ...usable.map((c) => `<item id="chapter-${c.id}" href="chapter-${c.id}.xhtml" media-type="application/xhtml+xml"/>`),
  ].join('\n');
  const spine = ['<itemref idref="title"/>', ...usable.map((c) => `<itemref idref="chapter-${c.id}"/>`)].join('\n');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-CN">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">urn:lingjing:work-${work.id}</dc:identifier>
<dc:title>${esc(work.title)}</dc:title>
<dc:creator>${esc(author)}</dc:creator>
<dc:language>zh-CN</dc:language>
<dc:description>${esc(work.synopsis || '')}</dc:description>
<dc:publisher>灵境 · 长文引擎</dc:publisher>
<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta>
</metadata>
<manifest>
${manifest}
</manifest>
<spine>
${spine}
</spine>
</package>`;

  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>`;

  const entries = [
    { name: 'mimetype', data: Buffer.from('application/epub+zip', 'utf8') },
    { name: 'META-INF/container.xml', data: Buffer.from(container, 'utf8') },
    { name: 'OEBPS/content.opf', data: Buffer.from(opf, 'utf8') },
    { name: 'OEBPS/nav.xhtml', data: Buffer.from(nav, 'utf8') },
    { name: 'OEBPS/style.css', data: Buffer.from(CSS, 'utf8') },
    { name: 'OEBPS/title.xhtml', data: Buffer.from(titlePage(work, author), 'utf8') },
    ...usable.map((c) => ({ name: `OEBPS/chapter-${c.id}.xhtml`, data: Buffer.from(chapterPage(work, c), 'utf8') })),
  ];
  return zip(entries);
}
