'use strict';
// A real manager process, exited explicitly after durable runtime proof.
const fs=require('node:fs'),{load,waitNative}=require('./qq-shell-owner-live-fixture.cjs');
let stage;
function progress(name){stage=name;process.stderr.write('fixture stage: '+name+'\n');}
async function main(){
  progress('load original installation');
  const config=JSON.parse(fs.readFileSync(process.argv[2]));
  const r=load(config,{detached:process.argv[3]==='detached'});
  progress('start original manager');
  await r.manager.start(config.expectedQQ);
  progress('observe native launcher and child');
  const rows=await waitNative(r);
  progress('discover original manager');
  await r.manager.discover();
  progress('read durable lease');
  const lease=JSON.parse(fs.readFileSync(r.leasePath));
  if(!lease.runtime||lease.runtimeTree.length<2)throw Error('complete runtime proof required');
  progress('publish ready');
  process.stdout.write(JSON.stringify({rows,leaseVersion:lease.version})+'\n');
  process.stdin.once('data',()=>process.exit(86));
}
main().catch(error=>{
  // Keep repository call sites without printing process rows, account data or absolute paths.
  const frames=String(error.stack||'').split('\n').slice(1).map(line=>
    /[\\/]((?:qq-[\w-]+)\.cjs:\d+:\d+)\)?$/.exec(line.trim())?.[1]
  ).filter(Boolean);
  process.stderr.write([stage,error.code||error.message,...frames].join(' | ')+'\n');
  process.exitCode=1;
});
