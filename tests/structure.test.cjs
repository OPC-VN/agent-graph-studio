'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
test('host manifests agree and declared skills and entrypoints exist',()=>{
  const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
  const a=read('.claude-plugin/plugin.json'),b=read('.codex-plugin/plugin.json'),m=read('.claude-plugin/marketplace.json');
  assert.ok(a.author.name);
  for(const x of [a,b,m.plugins[0]]){assert.equal(x.name,'agent-graph-studio');assert.equal(x.version,'0.2.1');assert.equal(x.license,'MIT');assert.equal(x.author.name,a.author.name);}
  assert.equal(m.owner.name,a.author.name);
  for(const p of ['skills/ags-technical/SKILL.md','skills/ags-business/SKILL.md','skills/diagram-design/SKILL.md','scripts/technical.cjs','scripts/business.cjs','scripts/diagram.cjs'])assert.ok(fs.statSync(path.join(root,p)).isFile());
});
