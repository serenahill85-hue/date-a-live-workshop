import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { authenticate, createSession, upsertUser } from '../server/auth.js';
import { openDb } from '../server/db.js';
import { randomToken, sha256Base64url } from '../server/util.js';
import { serveLocal, workshop } from './server-fixture.js';

test('旧库原地升级保留原账号、会话、作品和版本。混装作品重建分区和最高分级', async t => {
  const { config } = await workshop(t);
  const file = join(config.dataDir, 'legacy.db');
  const legacy = openDb(file);
  let oldUser, token;
  try {
    oldUser = await upsertUser(legacy, config, { providerKey: 'discord:98765', name: '原作者' });
    token = createSession(legacy, config, oldUser.id);
    legacy.exec(`
      DROP TABLE user_passcodes;
      ALTER TABLE users DROP COLUMN custom_name;
      ALTER TABLE login_handoffs DROP COLUMN bind_provider_hash;
      ALTER TABLE works DROP COLUMN tags;
      ALTER TABLE works DROP COLUMN featured_at;
      ALTER TABLE works DROP COLUMN rating;
      INSERT INTO cards (id,name,created_at) VALUES ('base','测试卡',0);
    `);
    legacy.prepare(`INSERT INTO works (id,card_id,author_id,title,kinds,section,sections,current_version_id,created_at,updated_at)
      VALUES ('old','base',?,'旧作品','regex,cg','regex','regex,art',12,0,0)`).run(oldUser.id);
    legacy.exec(`
      INSERT INTO work_versions(id,work_id,version_no,created_at) VALUES (12,'old',1,0);
      INSERT INTO parts(version_id,ord,kind,op,name,data) VALUES (12,8,'cg','add','旧插画','{"rating":"ecchi"}');
    `);
  } finally {
    legacy.close();
  }
  const updated = openDb(file);
  try {
    const session = authenticate(updated, config, { headers: { authorization: 'Bearer ' + token } });
    assert.equal(session.user.id, oldUser.id);
    assert.equal(session.user.has_passcode, 0);
    const work = updated.prepare("SELECT * FROM works WHERE id='old'").get();
    assert.deepEqual([work.sections, work.rating, work.current_version_id], ['art,worldbook', 'ecchi', 12]);
    assert.equal((await upsertUser(updated, config, { providerKey: 'discord:98765', name: '原作者' })).id, oldUser.id);
  } finally {
    updated.close();
  }
});

test('通行码生成与换机登录。仅一次显示，写库前独立加盐，重新生成撤销旧码', async t => {
  const { base, api, db, config } = await workshop(t, { devLogin: false });
  const result = await fetch(base + '/api/auth/passcode/register', { method: 'POST', body: JSON.stringify({ name: '  观测者  ' }) });
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const { token, passcode, user } = await result.json();
  assert.ok(/^DAL(?:-[0-9A-Z]{4}){6}$/.test(passcode));
  assert.equal(user.name, '观测者');
  assert.equal(user.discordLinked, false);
  assert.equal(user.hasPasscode, true);
  await api('/api/me/name', { token, body: { name: passcode }, status: 400 });
  await api('/api/auth/passcode/register', { body: { name: passcode }, status: 400 });
  const a = db.prepare('SELECT * FROM user_passcodes').get();
  assert.equal(a.digest.length, 64);
  await api('/api/me/name', { token, body: { name: '新昵称' } });
  const work = await api('/api/works', { token, body: {
    title: '空库首作', parts: [{ kind: 'story_pack', data: { title: '初见' } }],
  } });
  await api('/api/auth/logout', { token, body: {} });
  assert.equal((await api('/api/me', { token })).user, null);
  const login = await api('/api/auth/passcode/login', { body: { passcode: passcode.toLowerCase().replaceAll('-', ' ') } });
  assert.equal(login.user.id, user.id);
  assert.equal(login.user.name, '新昵称');
  assert.equal('passcode' in login, false);
  const me = await api('/api/me', { token: login.token });
  assert.equal(me.works[0].id, work.id);
  assert.equal('digest' in me.user || 'provider_hash' in me.user || 'salt' in me.user, false);
  await api('/api/auth/passcode/issue', { token: login.token, body: {}, status: 409 });
  const rotated = await api('/api/auth/passcode/issue', { token: login.token, body: { replace: true } });
  const b = db.prepare('SELECT * FROM user_passcodes').get();
  assert.notEqual(a.salt, b.salt);
  await api('/api/auth/passcode/login', { body: { passcode }, status: 401 });
  const signedIn = await api('/api/auth/passcode/login', { body: rotated });
  assert.equal(signedIn.user.id, user.id);
  for (const file of readdirSync(config.dataDir).filter(name => name.includes('.db'))) {
    const bytes = readFileSync(join(config.dataDir, file));
    for (const secret of [passcode, rotated.passcode]) {
      assert.ok(!bytes.includes(secret));
      assert.ok(!bytes.includes(secret.slice(4).replaceAll('-', '')));
    }
  }
});

test('通行码账户受相同的封禁、配额和登录频率约束', async t => {
  const { api } = await workshop(t);
  const { token } = await api('/api/auth/dev-login', { body: { name: '站长', role: 'admin' } });
  const creator = await api('/api/auth/passcode/register', { body: { name: '绘者' } });
  const target = '/api/admin/users/' + creator.user.id;
  await api(target + '/upload-limit', { token, body: { mb: 2 } });
  const login = await api('/api/auth/passcode/login', { body: { passcode: creator.passcode } });
  assert.equal(login.user.maxUploadMb, 2);
  await api(target + '/ban', { token, body: { banned: true } });
  for (const path of ['/api/works', '/api/me/name', '/api/auth/passcode/issue']) {
    await api(path, { token: login.token, body: {}, status: 403 });
  }
  await api(target + '/ban', { token, body: { banned: false } });
  await api('/api/me/name', { token: creator.token, body: { name: '解封后' } });
  for (let i = 0; i < 12; i++) {
    await api('/api/auth/passcode/login', { body: { passcode: '' }, status: i < 11 ? 401 : 429 });
  }
});

test('Discord 授权模拟回调，通行码账号经本人确认后绑定，旧 Discord 账号可直接生成备用码', async t => {
  let discordId = '123456789';
  const provider = await serveLocal(t, createServer((req, res) => {
    if (req.url === '/api/users/@me') res.end(JSON.stringify({ id: discordId, username: '外部昵称' }));
    else if (req.url === '/api/oauth2/token') res.end(JSON.stringify({ access_token: randomToken() }));
    else res.end();
  }));
  const { base, api, db } = await workshop(t, {
    devLogin: false, discord: { apiBase: provider, cdnBase: provider, clientId: 'local', clientSecret: randomToken() },
  });
  const creator = await api('/api/auth/passcode/register', { body: { name: '工坊昵称' } });
  const begin = async (token, sameDevice = false) => {
    const id = randomToken(24), verifier = randomToken(32);
    const req = await fetch(base + '/api/auth/handoff', {
      method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
      body: JSON.stringify({ id, challenge: sha256Base64url(verifier), bindDiscord: !!token }),
    });
    assert.equal(req.status, 200);
    const headers = sameDevice ? { Cookie: req.headers.get('set-cookie').split(';')[0] } : {};
    const start = await api('/api/auth/handoff/start', { body: { id }, headers });
    const url = new URL(start.url);
    const page = await fetch(base + '/auth/discord/callback?state=' + url.searchParams.get('state') + '&code=test');
    const html = await page.text();
    return { id, verifier, code: /aria-label="确认码 (\d{6})"/.exec(html)?.[1] };
  };
  const pending = await begin(creator.token, true);
  assert.ok(pending.code);
  assert.equal((await api('/api/me', { token: creator.token })).user.discordLinked, false);
  await api('/api/auth/redeem', { body: pending, status: 401 });
  const confirmation = await api('/api/auth/redeem', { token: creator.token, body: pending });
  assert.equal(confirmation.linked, true);
  assert.equal((await api('/api/me', { token: creator.token })).user.discordLinked, true);
  const linked = await api('/api/auth/redeem', { body: await begin() });
  assert.equal(linked.user.id, creator.user.id);
  assert.equal(linked.user.name, '工坊昵称');
  discordId = '234567890';
  const original = await api('/api/auth/redeem', { body: await begin(null, true) });
  const backup = await api('/api/auth/passcode/issue', { token: original.token, body: {} });
  assert.equal((await api('/api/auth/passcode/login', { body: backup })).user.id, original.user.id);
  const another = await api('/api/auth/passcode/register', { body: { name: '同名也可以' } });
  await api('/api/auth/redeem', { token: another.token, body: await begin(another.token), status: 410 });
  assert.equal((await api('/api/me', { token: original.token })).user.id, original.user.id);
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 3);
});
