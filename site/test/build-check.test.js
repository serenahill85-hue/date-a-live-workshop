import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildEntryArtifacts} from '../entry/build.mjs';
import {buildOpeningArtifacts} from '../../tools/build-opening.mjs';

test('入口脚本和开场预览的 --check 只回读，不会用新产物覆盖旧文件', t=>{
  const temp=mkdtempSync(join(tmpdir(),'dal-workshop-check-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  for (const [build,names] of [
    [buildEntryArtifacts,['site/dist/酒馆助手脚本-约战创意工坊.json']],
    [buildOpeningArtifacts,['preview/opening-preview.html','site/web/opening-preview.html']],
  ]) {
    const args=['http://localhost:8790',temp];
    build(...args);
    build(...args,true);
    for(const name of names) {
      const file=join(temp,name), original=readFileSync(file);
      writeFileSync(file,'待查看的旧文件');
      assert.throws(()=>build(...args,true),/不一致/);
      assert.equal(readFileSync(file,'utf8'),'待查看的旧文件');
      writeFileSync(file,original);
    }
  }
});
