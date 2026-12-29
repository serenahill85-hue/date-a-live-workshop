import test from 'node:test';
import assert from 'node:assert/strict';
import {sharePreset} from '../shared/phone-preset-share.js';

test('分享预设仅允许手动模式带出素材正文和消息，包括未启用条目', () => {
  for (const mode of ['auto',undefined,'legacy','custom']) {
    const material = {mode,before:'片头',after:'片尾',text:'草稿',messages:[{role:'user',content:'个人对话'}]};
    const row = {id:'chatHistory',material};
    const out = sharePreset({prompts:[row],prompts_unused:[row]});
    for (const p of [...out.prompts,...out.prompts_unused]) {
      assert.equal(p.material.text,mode==='custom' ? '草稿' : '');
      assert.deepEqual(p.material.messages,mode==='custom' ? material.messages : []);
      assert.equal(p.material.before,'片头');
      assert.equal(p.material.after,'片尾');
    }
    assert.equal(material.messages[0].content,'个人对话');
  }
});
