#!/usr/bin/env node
/**
 * 检查本地端口上运行中的灵境服务是否与当前预期模式/构建一致。
 *
 * 输出到 stdout（供 启动网站.bat 解析）：
 *   DOWN           端口无服务
 *   OK             服务正在运行，且构建/模式均与当前最新代码一致
 *   RESTART_NEEDED 端口有旧构建或不同模式的残留进程，需先停再启
 */
import http from 'node:http';
import process from 'node:process';

const mode = process.argv[2] || 'dev';
const port = Number(process.argv[3] || process.env.PORT || 3000);
const log = (m) => process.stderr.write(`[launcher] ${m}\n`);

function probe(host) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host,
        port,
        path: '/api/health',
        agent: false,
        timeout: 2500,
        headers: { 'cache-control': 'no-store' },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            resolve(data && data.ok ? data : null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

async function main() {
  const health = (await probe('localhost')) ?? (await probe('127.0.0.1'));

  if (!health) {
    console.log('DOWN');
    return;
  }

  if (health.staleBuild) {
    log(`检测到端口 ${port} 上的服务构建已过期（buildId=${health.buildId || '-'}）`);
    console.log('RESTART_NEEDED');
    return;
  }

  if (mode === 'dev' && health.nodeEnv === 'production') {
    log(`检测到端口 ${port} 正在运行旧生产构建，当前源码已更新，需切换为开发模式`);
    console.log('RESTART_NEEDED');
    return;
  }

  if (mode === 'start' && health.nodeEnv === 'development') {
    log(`检测到端口 ${port} 正在运行开发服务器，当前已有最新生产构建，需切换为生产模式`);
    console.log('RESTART_NEEDED');
    return;
  }

  console.log('OK');
}

main();
