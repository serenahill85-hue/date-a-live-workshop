import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { attachHostBridge } from '../entry/src/bridge.js';

const siteOrigin = 'https://workshop.example';

function setup() {
  let onMessage;
  const windowReplies = [];
  const frame = { postMessage: (...args) => windowReplies.push(args) };
  const host = {
    win: { addEventListener: (event, listener) => { onMessage = listener; } },
    currentCardVersion: () => '1.8.1',
    readGlobalVar: () => null,
  };
  attachHostBridge(host, { contentWindow: frame }, { siteOrigin });
  function request(id, action, event = {}) {
    return onMessage({
      source: frame, origin: siteOrigin, data: { ns: 'dal-workshop', dir: 'req', id, action }, ...event,
    });
  }
  return { request, windowReplies };
}

test('每次请求用独立端口返回一次结果或错误并关闭端口', { timeout: 3000 }, async t => {
  const { request, windowReplies } = setup();
  const exchange = async (id, action) => {
    const { port1, port2 } = new MessageChannel();
    t.after(() => { port1.close(); port2.close(); });
    const messages = [];
    port1.on('message', message => messages.push(message));
    const closed = once(port1, 'close');
    await request(id, action, { ports: [port2] });
    await closed;
    assert.equal(messages.length, 1);
    return messages[0];
  };
  const [status, error] = await Promise.all([exchange('a', 'status'), exchange('b', 'unsupported')]);
  assert.equal(status.ns, 'dal-workshop');
  assert.equal(status.dir, 'res');
  assert.equal(status.id, 'a');
  assert.equal(status.ok, true);
  assert.equal(status.result.cardVer, '1.8.1');
  assert.deepEqual(error, { ns: 'dal-workshop', dir: 'res', id: 'b', ok: false, error: '未知操作：unsupported' });
  assert.deepEqual(windowReplies, []);
});

test('没有端口时沿用窗口回信并限定接收网站', async () => {
  const { request, windowReplies } = setup();
  await request('legacy', 'status');
  assert.equal(windowReplies.length, 1);
  const [[response, target]] = windowReplies;
  assert.equal(target, siteOrigin);
  assert.equal(response.id, 'legacy');
  assert.equal(response.result.cardVer, '1.8.1');
});

test('附带端口仍须通过窗口、来源和请求格式核验', async () => {
  const { request, windowReplies } = setup();
  const port = {
    postMessage() { assert.fail('未经核验的请求收到回信'); },
    close() { assert.fail('未经核验的请求进入了处理流程'); },
  };
  for (const event of [
    { source: {} }, { origin: 'https://other.example' }, { source: null },
    { data: { ns: 'dal-workshop', dir: 'res', id: 'unexpected' } },
  ]) {
    await request('unexpected', 'status', { ports: [port], ...event });
  }
  assert.deepEqual(windowReplies, []);
});
