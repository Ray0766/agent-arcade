'use strict';

const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {createGreenhouseShutter} = require('./greenhouse-photo-save.cjs');
const {readGreenhouseBundle,captureGreenhouseFirst} = require('./greenhouse-photo-renderer.cjs');
const {readGreenhouseSnapshot,sameGreenhouseExposure} = require('./greenhouse-photo-authority.cjs');

const manifestSHA256 = '814a7a9c4f0bd2a3ca5189959daeca3931e65e41cb0caba6a6416b7f52fce453';

// A launcher can provision only its own private loopback world. Read and clear
// the process credential before constructing game windows; it never goes into
// a URL, renderer argument, web page, evidence record or preload.
function takeGreenhouseConfig(env) {
  const key = env.LW_HOST_PHOTO_KEY;
  const origin = env.LW_HOST_PHOTO_ORIGIN;
  const root = env.LW_HOST_PHOTO_BUNDLE;
  delete env.LW_HOST_PHOTO_KEY;
  if (!key || !/^[a-f0-9]{64}$/.test(key) || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
      !root || !path.isAbsolute(root)) return;
  return {key,origin,root};
}

async function reviewGreenhousePhoto({window,gameView,bytes,signal,WebContentsView}) {
  const view = new WebContentsView({webPreferences:{partition:'greenhouse-review-'+randomUUID(),
    sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false,webSecurity:true}});
  const wc = view.webContents;
  const close = () => { if (!wc.isDestroyed()) wc.close({waitForBeforeUnload:false}); };
  let attached = false;
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort',close,{once:true});
    wc.setWindowOpenHandler(() => ({action:'deny'}));
    wc.on('will-navigate',event => event.preventDefault());
    const html = '<!doctype html><html lang="zh"><meta charset="utf-8">'+
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">'+
      '<title>温室门前合影</title><style>body{color:white;background:#202824;margin:0;height:100vh;display:grid;grid-template-rows:minmax(0,1fr) auto;font:16px system-ui}img{width:100%;height:100%;object-fit:contain}footer{display:flex;gap:1em;align-items:center;justify-content:center;padding:10px}button{font:inherit;padding:.35em .8em}</style>'+
      '<img alt="本次温室门前合影" src="data:image/png;base64,'+bytes.toString('base64')+'">'+
      '<footer><button id="cancel">取消</button><button id="save">选择保存位置</button></footer></html>';
    await wc.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
    signal.throwIfAborted();
    view.setBounds(gameView.getBounds());
    window.contentView.addChildView(view);
    attached = true;
    wc.focus();
    return await wc.executeJavaScript(`new Promise(resolve=>{
      document.addEventListener('click',event=>{
        if(event.isTrusted && event.target instanceof HTMLButtonElement)
          resolve(event.target.id==='save');
      });
      document.addEventListener('keydown',event=>{if(event.isTrusted && event.key==='Escape') resolve(false);});
      document.getElementById('save').focus();
    })`);
  } finally {
    signal.removeEventListener('abort',close);
    if (attached && !window.isDestroyed()) window.contentView.removeChildView(view);
    close();
  }
}

function installGreenhouseHost({wc,window,gameView,desktop,session,config,observer,current,page}) {
  const frame = wc.mainFrame;
  const documentLife = new AbortController();
  const valid = () => !documentLife.signal.aborted && current() && !wc.isDestroyed() &&
    wc.mainFrame === frame && frame.url === page;
  wc.once('destroyed',() => documentLife.abort());
  wc.on('did-start-navigation',(_event,_url,_inPlace,main) => {if(main) documentLife.abort();});
  let busy = false;
  wc.ipc.handle('arcade:captureGreenhousePhoto',async (event,...args) => {
    if (args.length || !valid() || event.sender !== wc || event.senderFrame !== frame)
      return {ok:false,reason:'expired'};
    if (busy) return {ok:false,reason:'unavailable'};
    const binding = observer.binding();
    if (!binding) return {ok:false,reason:'expired'};
    busy = true;
    const signal = AbortSignal.any([documentLife.signal,AbortSignal.timeout(60000)]);
    const readSnapshot = () => readGreenhouseSnapshot({...config,session,binding,signal});
    try {
      const shutter = createGreenhouseShutter({
        current:() => valid() && binding.current(), readSnapshot, signal,
        confirm:async previous => sameGreenhouseExposure(previous,await readSnapshot()),
        captureFirst:async snapshot => {
          const bundle = await readGreenhouseBundle(config.root,path.join(config.root,'manifest.json'),manifestSHA256);
          return captureGreenhouseFirst({bundle,snapshot,signal},desktop);
        },
        decodePng:bytes => {
          const image = desktop.nativeImage.createFromBuffer(bytes);
          const size = image.getSize();
          return !image.isEmpty() && size.width === 2048 && size.height === 1280;
        },
        review:bytes => reviewGreenhousePhoto({window,gameView,bytes,signal,WebContentsView:desktop.WebContentsView}),
        chooseFile:() => desktop.dialog.showSaveDialog(window,{title:'保存温室门前合影',
          defaultPath:'温室门前合影.png',filters:[{name:'PNG 图片',extensions:['png']}]}),
      });
      return await shutter();
    } finally { busy = false; }
  });
}

module.exports = {takeGreenhouseConfig,installGreenhouseHost};
