#!/usr/bin/env node
// 站长命令行工具：查看用户、设为站长、导入原版基准卡、热备数据库。
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig } from './config.js';
import { audit, openDb } from './db.js';
import { importOriginal } from './original.js';

const config = loadConfig();
const db = openDb(join(config.dataDir, 'dalcygf.db'));
const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'users') {
  const rows = db.prepare('SELECT id, name, role, max_upload_mb, banned_at, last_login_at FROM users ORDER BY last_login_at DESC').all();
  console.table(rows);
} else if (cmd === 'promote') {
  const id = args[0];
  if (!id) throw new Error('用法: npm run cli -- promote <userId>');
  const r = db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(id);
  if (!r.changes) throw new Error(`未找到用户 ${id}`);
  audit(db, 'cli', 'user.promote', id);
  console.log(`✅ 已将用户 ${id} 设为站长`);
} else if (cmd === 'update-original') {
  const [cardPath, label, note = ''] = args;
  if (!cardPath) throw new Error('用法: npm run cli -- update-original <card.json> [版本号标签] [更新说明]');
  const card = JSON.parse(readFileSync(resolve(cardPath), 'utf8'));
  const res = importOriginal(db, {
    cardId: config.cardId,
    cardName: config.cardName,
    label,
    note,
    card,
    dataDir: config.dataDir,
  });
  audit(db, 'cli', 'original.import', String(res.originalId), res.label);
  console.log(`✅ 原版基准已导入 (#${res.originalId} ${res.label})：`, res.counts);
} else if (cmd === 'backup') {
  const dest = resolve(args[0] || join(config.dataDir, 'backups', `backup-${Date.now()}.db`));
  db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  console.log(`✅ 在线热备完成：${dest}`);
} else {
  console.log('可用命令:\n  users\n  promote <userId>\n  update-original <card.json> [label]\n  backup [dest.db]');
}
db.close();
