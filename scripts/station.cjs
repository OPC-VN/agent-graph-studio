'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync,spawnSync}=require('node:child_process');
const SHA='78c756bfa0cf4a5062078ad852047f1058a254dd4bf255c38734292e6535021b';
const repoKey='agent-graph-studio';
const manifest=path.resolve(__dirname,'..','workspace.station.json');

function configuredRoot() {
  if (process.env.OPCOS_ROOT) return path.resolve(process.env.OPCOS_ROOT);
  if (process.env.OPCOS_WORKSPACES) return path.dirname(path.resolve(process.env.OPCOS_WORKSPACES));
}

function badConfig(detail) {
  const message = `WS_BAD_CONFIG: ${detail}`;
  process.stderr.write(`${message}\n`);
  return new Error(message);
}

function resolveStation() {
  const root = configuredRoot();
  if (!root) return undefined;
  const resolver = path.join(root, 'system', 'operations', 'lib', 'ws_resolve.py');
  let resolverInfo;
  try {
    resolverInfo = fs.statSync(resolver);
  } catch {
    throw badConfig(`cannot access station resolver: ${resolver}`);
  }
  if (!resolverInfo.isFile()) {
    throw badConfig(`missing station resolver: ${resolver}`);
  }
  let stdout;
  try {
    // The receipt entrypoints mask exceptions, so pass resolver diagnostics straight through.
    stdout = execFileSync('python', [resolver, 'station', repoKey, '--manifest', manifest], {
      encoding: 'utf8',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw badConfig('python unavailable');
    throw new Error('station resolver failed', { cause: error });
  }
  const station = stdout.replace(/\r?\n$/, '');
  if (!path.isAbsolute(station) || /[\r\n]/.test(station)) {
    throw badConfig('station resolver did not return one absolute path');
  }
  return station;
}

function directory(dir){const s=fs.lstatSync(dir);if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(dir).toLowerCase()!==path.resolve(dir).toLowerCase())throw Error('invalid root');}
function resolveRoot(){
  let x=__dirname,anchor;
  for(;;){if(fs.existsSync(path.join(x,'system','AGENTS.md'))){anchor=x;break;}const p=path.dirname(x);if(p===x)break;x=p;}
  const supplied=configuredRoot();
  if(!anchor&&!supplied)throw Error('missing root');
  const root=supplied||anchor;
  if(anchor&&path.resolve(anchor).toLowerCase()!==root.toLowerCase())throw Error('root mismatch');
  try {
    directory(root);directory(path.join(root,'system'));
    const marker=fs.lstatSync(path.join(root,'system','AGENTS.md'));
    if(!marker.isFile()||marker.isSymbolicLink())throw Error('missing marker');
  } catch (error) {
    if (supplied) throw badConfig('invalid OpcOS root or missing system marker');
    throw error;
  }
  const station = resolveStation();
  let dir = station || root;
  if (station) directory(station);
  const parts = station ? ['_dev', 'install-local', 'query-v1'] : ['workspaces', repoKey, 'install-local', 'query-v1'];
  for (const part of parts) {
    dir = path.join(dir, part);
    directory(dir);
  }
  return dir;
}
function run(profile){
  if(process.platform!=='win32'||process.argv.length!==2)throw Error('fixed Windows station only');
  const commands={technical:[{command:'overview',args:[]},{command:'show',args:['technical:0']},{command:'show',args:['technical:1']}],business:[{command:'overview',args:[]},...['select','security','footprint','decision','proposed','needs_review','blocked'].map(id=>({command:'show',args:[`workflow:${id}`]}))]};
  if(!Object.hasOwn(commands,profile))throw Error('unknown profile');
  const runnerDir=resolveRoot(),file=path.join(runnerDir,'run-batch.cjs'),st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==SHA)throw Error('runtime pin mismatch');
  const sys=process.env.SystemRoot;if(!sys||!path.isAbsolute(sys))throw Error('missing system root');
  const child=spawnSync(process.execPath,[file],{input:JSON.stringify(commands[profile]),encoding:'utf8',timeout:300000,maxBuffer:1024*1024,windowsHide:true,env:{SystemRoot:sys,WINDIR:sys,PATH:path.join(sys,'System32')}});
  if(child.error||child.status!==0)throw Error('runtime unavailable');
  const result=JSON.parse(child.stdout);if(result.ok!==true||result.scope!=='approved-projection-query'||result.projection_sha256!=='929a8ddc4b2a66258df87477ecb6b190888584ac9a8ea8d394504a7d552c8e32'||!Array.isArray(result.results)||result.results.length!==commands[profile].length)throw Error('unexpected result');
  return {ok:true,profile,scope:result.scope,projection_sha256:result.projection_sha256,result_count:result.results.length,result_sha256:crypto.createHash('sha256').update(JSON.stringify(result.results)).digest('hex')};
}
module.exports={run,resolveStation};
