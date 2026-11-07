import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';

// 测试使用临时数据库，绝不触碰 data/lingjing.db
process.env.LJ_DB_PATH = path.join(os.tmpdir(), `lingjing-test-${randomUUID()}.db`);
process.env.LJ_KEY_ENCRYPTION_SECRET = 'test-only-encryption-secret-0123456789';
process.env.LJ_ADMIN_PASSWORD = 'test-admin-password';
// 指向一个必然不存在的路径，便于测试「缺少密钥源时必须报错」
process.env.LJ_SECRET_FILE = path.join(os.tmpdir(), `lingjing-test-secret-${randomUUID()}`);
