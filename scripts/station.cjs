'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const SHA='78c756bfa0cf4a5062078ad852047f1058a254dd4bf255c38734292e6535021b';
const relative='workspaces/agent-graph-studio/install-local/query-v1/run-batch.cjs';
function directory(dir){const s=fs.lstatSync(dir);if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(dir).toLowerCase()!==path.resolve(dir).toLowerCase())throw Error('invalid root');}
function resolveRoot(){
  let x=__dirname,anchor;
  for(;;){if(fs.existsSync(path.join(x,'system','AGENTS.md'))){anchor=x;break;}const p=path.dirname(x);if(p===x)break;x=p;}
  const supplied=process.env.OPCOS_ROOT;
  if(!anchor&&!supplied)throw Error('missing root');
  const root=path.resolve(supplied||anchor);
  if(anchor&&path.resolve(anchor).toLowerCase()!==root.toLowerCase())throw Error('root mismatch');
  directory(root);directory(path.join(root,'system'));
  const marker=fs.lstatSync(path.join(root,'system','AGENTS.md'));if(!marker.isFile()||marker.isSymbolicLink())throw Error('missing marker');
  let dir=root;for(const part of relative.split('/').slice(0,-1)){dir=path.join(dir,part);directory(dir);}
  return root;
}
function run(profile){
  if(process.platform!=='win32'||process.argv.length!==2)throw Error('fixed Windows station only');
  const commands={technical:[{command:'overview',args:[]},{command:'show',args:['technical:0']},{command:'show',args:['technical:1']}],business:[{command:'overview',args:[]},...['select','security','footprint','decision','proposed','needs_review','blocked'].map(id=>({command:'show',args:[`workflow:${id}`]}))]};
  if(!Object.hasOwn(commands,profile))throw Error('unknown profile');
  const root=resolveRoot(),file=path.join(root,relative),st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==SHA)throw Error('runtime pin mismatch');
  const sys=process.env.SystemRoot;if(!sys||!path.isAbsolute(sys))throw Error('missing system root');
  const child=spawnSync(process.execPath,[file],{input:JSON.stringify(commands[profile]),encoding:'utf8',timeout:300000,maxBuffer:1024*1024,windowsHide:true,env:{SystemRoot:sys,WINDIR:sys,PATH:path.join(sys,'System32')}});
  if(child.error||child.status!==0)throw Error('runtime unavailable');
  const result=JSON.parse(child.stdout);if(result.ok!==true||result.scope!=='approved-projection-query'||result.projection_sha256!=='929a8ddc4b2a66258df87477ecb6b190888584ac9a8ea8d394504a7d552c8e32'||!Array.isArray(result.results)||result.results.length!==commands[profile].length)throw Error('unexpected result');
  return {ok:true,profile,scope:result.scope,projection_sha256:result.projection_sha256,result_count:result.results.length,result_sha256:crypto.createHash('sha256').update(JSON.stringify(result.results)).digest('hex')};
}
module.exports={run};
