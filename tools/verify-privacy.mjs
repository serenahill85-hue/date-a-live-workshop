#!/usr/bin/env node
// 跟踪文件和本地新增源码隐私与大体积产物扫描器
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const MAX_TRACKED_BYTES = 5 * 1024 * 1024;
const SECRET_PATTERNS = [
  { name: 'Private Key Header', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'GitHub PAT', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: 'Discord Bot/OAuth Secret Assignment', re: /DISCORD_CLIENT_SECRET\s*=\s*['"]?[A-Za-z0-9_-]{24,}/ },
  { name: 'Hardcoded ID_HASH_KEY Value', re: /ID_HASH_KEY\s*=\s*['"]?[A-Za-z0-9+/=_-]{24,}/ },
];

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

const issues = [];
for (const rel of files) {
  if (rel === '.env' || rel.endsWith('/.env')) {
    issues.push(`禁止跟踪环境变量文件: ${rel}`);
    continue;
  }
  const abs = join(ROOT, rel);
  let st;
  try {
    st = statSync(abs);
  } catch {
    continue;
  }
  if (st.size > MAX_TRACKED_BYTES) {
    issues.push(`跟踪文件体积超限 (${(st.size / 1024 / 1024).toFixed(2)} MB): ${rel}`);
    continue;
  }
  if (/\.(?:webp|png|jpg|jpeg|gif|ico|woff2?|ttf)$/i.test(rel)) continue;
  const text = readFileSync(abs, 'utf8');
  for (const pat of SECRET_PATTERNS) {
    if (pat.re.test(text)) {
      issues.push(`疑似敏感信息 (${pat.name}): ${rel}`);
    }
  }
}

if (issues.length > 0) {
  console.error('[check-secrets] 发现红线问题：\n' + issues.map(x => `  - ${x}`).join('\n'));
  process.exit(1);
}
console.log(`[check-secrets] 通过（已扫描 ${files.length} 个待交付文件，零密钥泄露、零超限大卡）。`);
