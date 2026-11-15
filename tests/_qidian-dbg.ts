import { browserFetchHtml } from '../lib/rankscan/browser-fetch';

async function main() {
  const res = await browserFetchHtml('https://www.qidian.com/rank/yuepiao/', { allowedOrigin: 'https://www.qidian.com', timeoutMs: 30000 });
  console.log('headed:', res.headed, '| finalUrl:', res.finalUrl, '| len:', res.text.length);
  console.log('title:', res.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  console.log('含 book-img-text:', res.text.includes('book-img-text'));
  console.log('含 book-mid-info:', res.text.includes('book-mid-info'));
  console.log('含 data-rid:', res.text.includes('data-rid'));
  console.log('前 400 字:', res.text.slice(0, 400).replace(/\s+/g, ' '));
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
