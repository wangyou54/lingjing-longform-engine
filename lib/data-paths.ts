import path from 'node:path';

/**
 * 运行期数据根目录：默认项目内 data/。
 * 部署时可用 LJ_DATA_DIR 指向可写目录或持久卷，避免写入只读的构建产物目录。
 */
export function dataDir(): string {
  const fromEnv = process.env.LJ_DATA_DIR?.trim();
  return fromEnv || path.join(process.cwd(), 'data');
}
