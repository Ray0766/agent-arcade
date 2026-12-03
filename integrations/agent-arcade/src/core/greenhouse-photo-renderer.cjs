'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');

const origin = 'https://greenhouse-photo.invalid';
const documentURL = origin + '/';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const validPath = name => typeof name === 'string' && name.split('/').every(part =>
  part !== '.' && part !== '..' && /^[a-zA-Z0-9_.-]+$/.test(part));

// The main process supplies the expected manifest hash from its pinned release.
// No path, resource URL, code or image comes from the ordinary game document.
async function readGreenhouseBundle(root, manifestPath, expectedSHA256) {
  const contents = await fs.readFile(manifestPath);
  if (digest(contents) !== expectedSHA256) throw Error('Greenhouse manifest mismatch');
  const {entry,assets} = JSON.parse(contents);
  if (!validPath(entry) || !Array.isArray(assets)) throw Error('Invalid greenhouse bundle');
  const files = new Map();
  for (const {file,sha256,mime} of assets) {
    if (!validPath(file) || !/^[a-f0-9]{64}$/.test(sha256) || typeof mime !== 'string' || files.has('/'+file))
      throw Error('Invalid greenhouse asset');
    files.set('/'+file,{sha256,mime});
  }
  if (!files.has('/'+entry)) throw Error('Missing greenhouse entry');
  return {
    entry,
    async asset(pathname) {
      const item = files.get(pathname);
      if (!item) return new Response(null,{status:404});
      const data = await fs.readFile(path.join(root,pathname.slice(1)));
      if (digest(data) !== item.sha256) throw Error('Greenhouse asset mismatch');
      return new Response(data,{headers:{'Content-Type':item.mime,'X-Content-Type-Options':'nosniff'}});
    },
  };
}

// This hidden surface has no player session, preload or app IPC handlers.
// Main alone invokes the pinned module, once, and destroys the surface on exit.
async function captureGreenhouseFirst({bundle,snapshot,signal}, electron=require('electron')) {
  signal.throwIfAborted();
  const session = electron.session.fromPartition('greenhouse-photo-'+randomUUID(),{cache:false});
  const wcView = new electron.WebContentsView({webPreferences:{
    session, sandbox:true, contextIsolation:true, nodeIntegration:false, devTools:false,
    webSecurity:true, webviewTag:false, backgroundThrottling:false,
  }});
  const wc = wcView.webContents;
  const stop = () => { if (!wc.isDestroyed()) wc.close({waitForBeforeUnload:false}); };
  const allowed = url => new URL(url).origin === origin;
  let installed = false;
  try {
    wcView.setBounds({x:0,y:0,width:2048,height:1280});
    wc.setWindowOpenHandler(() => ({action:'deny'}));
    wc.on('will-navigate',event => event.preventDefault());
    session.setPermissionCheckHandler(() => false);
    session.setPermissionRequestHandler((_wc,_name,reply) => reply(false));
    session.on('will-download',event => event.preventDefault());
    session.webRequest.onBeforeRequest((details,reply) => reply({cancel:!allowed(details.url)}));
    session.protocol.handle('https',async request => {
      if (!allowed(request.url) || request.method !== 'GET') return new Response(null,{status:403});
      const url = new URL(request.url);
      if (url.search || url.username || url.password) return new Response(null,{status:403});
      if (request.url === documentURL) return new Response('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',{headers:{
        'Content-Type':'text/html',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'",
      }});
      try { return await bundle.asset(url.pathname); }
      catch { return new Response(null,{status:403}); }
    });
    installed = true;
    signal.addEventListener('abort',stop,{once:true});
    await wc.loadURL(documentURL);
    signal.throwIfAborted();
    const entry = JSON.stringify(origin+'/'+bundle.entry);
    const data = JSON.stringify(JSON.stringify(snapshot));
    const pixels = await wc.executeJavaScript(`(async () => {
      const {renderNellDoorPhoto} = await import(${entry});
      const png = await renderNellDoorPhoto(JSON.parse(${data}));
      if (!(png instanceof Blob) || png.type !== 'image/png' || !png.size || png.size > 8388608)
        throw Error('Invalid greenhouse image');
      return new Uint8Array(await png.arrayBuffer());
    })()`);
    signal.throwIfAborted();
    return pixels;
  } finally {
    signal.removeEventListener('abort',stop);
    stop();
    if (installed) session.protocol.unhandle('https');
    session.webRequest.onBeforeRequest(null);
  }
}

module.exports = {readGreenhouseBundle,captureGreenhouseFirst};
