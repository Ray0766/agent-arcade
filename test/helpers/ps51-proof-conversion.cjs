'use strict';

const {execFile}=require('node:child_process');
const {join}=require('node:path');
const {createInterface}=require('node:readline');

// Keep the same PowerShell process for both phases. Only start the conversion
// clock once that process has initialized and can receive the go-ahead.
function runProofConversion(prepare,convert){
  const exe=join(process.env.SystemRoot||'C:\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const script=[
    "$ErrorActionPreference='Stop'",prepare,
    "[Console]::Error.WriteLine('proof-ready')",
    "if ([Console]::ReadLine() -ne 'convert') { exit 2 }",
    convert,
    "[Console]::Error.WriteLine('proof-converted')",
  ].join('\n');
  const args=['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')];
  return new Promise((resolve,reject)=>{
    let phase='startup',failure,timer;
    const child=execFile(exe,args,{windowsHide:true,encoding:'utf8',maxBuffer:65536},(error,stdout)=>{
      clearTimeout(timer);
      if(failure||error||phase!=='exit'){
        const reason=failure||error?.code||'missing phase marker';
        reject(new Error(`PS 5.1 proof fixture: ${phase}, ${reason} (pid=${child.pid??'none'}, exit=${child.exitCode}, signal=${child.signalCode})`));
      }else resolve(stdout);
    });
    function stop(reason){
      if(failure)return;
      failure=reason;
      child.kill();
    }
    function arm(ms){
      clearTimeout(timer);
      timer=setTimeout(()=>stop(`timeout after ${ms} ms`),ms);
    }
    arm(30000);
    child.stdin.on('error',error=>stop(error.code));
    createInterface({input:child.stderr}).on('line',line=>{
      if(failure)return;
      if(line==='proof-ready'&&phase==='startup'){
        phase='conversion';
        arm(10000);
        child.stdin.end('convert\n');
      }else if(line==='proof-converted'&&phase==='conversion'){
        phase='exit'; // Exiting and draining the pipes share the conversion deadline.
      }
    });
  });
}

module.exports={runProofConversion};
