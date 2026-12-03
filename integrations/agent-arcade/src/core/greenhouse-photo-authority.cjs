'use strict';

const http = require('node:http');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const revision = '49b4c0d4ebf3d2eddeacfd193f70fd65d310536a';

// Learn the window's client from its own first flight request. A later request
// cannot switch the binding to a different player's client or different frame.
function observeGreenhouseWindow({wc,page,origin,current}) {
  let client, photoId, navigated = false;
  wc.on('did-start-navigation',(_event,url,inPlace,main) => {
    if (main && !inPlace) {
      if (client || url !== page) navigated = true;
      photoId = undefined;
    }
  });
  const live = () => !navigated && current() && !wc.isDestroyed() && wc.mainFrame.url === page;
  return {
    observe(details) {
      if (!live() || details.webContentsId !== wc.id || details.frame !== wc.mainFrame ||
        details.url !== origin+'/api/paired-public-flight' || details.method !== 'POST') return;
      const uploads = details.uploadData;
      if (uploads?.length !== 1 || !Buffer.isBuffer(uploads[0].bytes) || uploads[0].bytes.length > 4096) return;
      let body;
      try { body=JSON.parse(uploads[0].bytes.toString('utf8')); } catch { return; }
      if (!body || !/^[a-f0-9]{32}$/.test(body.client)) return;
      client ??= body.client;
      if (client !== body.client) return;
      const cmd = body.command;
      if (cmd?.action !== 'nellPhoto' || !uuid.test(cmd.id)) return;
      if (['invite','accept','confirm'].includes(cmd.move)) photoId = cmd.id;
      if (['close','decline'].includes(cmd.move)) photoId = undefined;
    },
    binding() {
      if (!live() || !client || !photoId) return;
      const id = photoId;
      return {client,photoId:id,current:() => live() && photoId === id};
    },
  };
}

// Direct local HTTP, with no agent, redirect or proxy. Only the current game
// session cookie and the launcher-provisioned secret are sent to the fixed port.
async function readGreenhouseSnapshot({origin,key,session,binding,signal}) {
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
    !url.port || !/^[a-f0-9]{64}$/.test(key) || !binding.current()) return;
  const cookies = await session.cookies.get({url:origin,name:'little_post'});
  if (!binding.current() || cookies.length !== 1 || cookies[0].httpOnly !== true ||
    !/^[a-f0-9]{64}$/.test(cookies[0].value)) return;
  const body = JSON.stringify({client:binding.client,photoId:binding.photoId});
  const boundedSignal = AbortSignal.any([signal,AbortSignal.timeout(7000)]);
  const value = await new Promise((resolve,reject) => {
    const req = http.request({hostname:'127.0.0.1',port:url.port,path:'/api/host/nell-photo-snapshot',
      method:'POST',agent:false,signal:boundedSignal,headers:{
        'content-type':'application/json','content-length':Buffer.byteLength(body),
        'x-lw-host-photo-key':key,cookie:'little_post='+cookies[0].value,
      }},res => {
      if (res.statusCode !== 200) { res.destroy(); resolve(undefined); return; }
      const chunks = [];
      let total = 0;
      res.on('error',reject);
      res.on('aborted',() => reject(Error('Snapshot interrupted')));
      res.on('data',chunk => {
        total += chunk.length;
        if (total > 16384) res.destroy(Error('Snapshot too large'));
        else chunks.push(chunk);
      });
      res.on('end',() => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (error) { reject(error); }
      });
    });
    req.on('error',reject);
    req.end(body);
  });
  if (binding.current() && value?.version === 1 && value.scene === 'hub/nell-door' &&
    value.sceneRevision === revision && value.photoId === binding.photoId && uuid.test(value.roundId) &&
    typeof value.peerId === 'string' && value.peerId.length && Number.isSafeInteger(value.displayRevision) &&
    typeof value.sunseedBloom === 'boolean' && typeof value.pots?.left === 'string' &&
    typeof value.pots.right === 'string' && value.actors?.length === 2) return value;
}

function sameGreenhouseExposure(a,b) {
  return !!a && !!b && a.sceneRevision === b.sceneRevision && a.roundId === b.roundId &&
    a.photoId === b.photoId && a.peerId === b.peerId && a.displayRevision === b.displayRevision &&
    typeof a.sunseedBloom === 'boolean' && a.sunseedBloom === b.sunseedBloom &&
    a.pots.left === b.pots.left && a.pots.right === b.pots.right;
}

module.exports={observeGreenhouseWindow,readGreenhouseSnapshot,sameGreenhouseExposure};
