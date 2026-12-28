import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

export async function serveLocal(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

export async function workshop(t, overrides = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'dal-workshop-api-'));
  const config = loadConfig({ devLogin: true, cwebp: null, discord: { clientId: '', clientSecret: '' }, ...overrides, dataDir });
  const { server, db } = createApp(config);
  const base = await serveLocal(t, server);
  t.after(() => {
    db.close();
    assert.equal(dirname(resolve(dataDir)), resolve(tmpdir()));
    rmSync(dataDir, { recursive: true, force: true });
  });
  async function api(path, { body, token, status = 200, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    assert.equal(res.status, status, path);
    return res.json();
  }
  return { config, db, base, api };
}
