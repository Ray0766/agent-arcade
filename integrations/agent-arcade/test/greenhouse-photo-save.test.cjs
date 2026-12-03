'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {createGreenhouseShutter} = require('../src/core/greenhouse-photo-save.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'arcade-greenhouse-photo-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const filePath = path.join(dir,'greenhouse.png');
  const original = await fs.readFile(require.resolve('../social/client/icon-192.png'));
  const encoderBuffer = Buffer.from(original);
  const shot = Object.freeze({id:'accepted-synthetic-exposure'});
  const events = [];
  const controller = new AbortController();
  const config = {
    signal:controller.signal, current:() => true, readSnapshot:async () => shot,
    confirm:async value => { assert.equal(value,shot); events.push('confirm'); return true; },
    captureFirst:async value => { assert.equal(value,shot); events.push('encode'); return encoderBuffer; },
    decodePng:() => true,
    review:async buffer => {
      assert.deepEqual(buffer,original);
      events.push('review');
      encoderBuffer.fill(0);
      buffer.fill(1);
      return true;
    },
    chooseFile:async () => { events.push('chooser'); return {canceled:false,filePath}; },
  };
  return {dir,filePath,original,config,controller,events};
}

test('one trusted encoding supplies the preview and exact file even if the renderer reuses its memory',async t => {
  const f = await fixture(t);
  const save = createGreenhouseShutter(f.config);
  const result = await Promise.all([save(),save()]);
  assert.equal(result[0].ok,true);
  assert.deepEqual(result[1],{ok:false,reason:'expired'});
  assert.deepEqual(await fs.readFile(f.filePath),f.original);
  assert.equal(result[0].sha256,createHash('sha256').update(f.original).digest('hex'));
  assert.deepEqual(f.events,['confirm','encode','confirm','review','confirm','chooser','confirm','confirm']);
});

test('cancelling the chooser keeps the old destination',async t => {
  const f = await fixture(t);
  await fs.writeFile(f.filePath,'old');
  f.config.chooseFile = async () => ({canceled:true,filePath:f.filePath});
  assert.deepEqual(await createGreenhouseShutter(f.config)(),{ok:false,reason:'cancelled'});
  assert.equal(await fs.readFile(f.filePath,'utf8'),'old');
});

for (const denied of [1,2,3,4,5]) {
  test('losing the original photo grant at check '+denied+' preserves the old file',async t => {
    const f = await fixture(t);
    await fs.writeFile(f.filePath,'old');
    let checks = 0;
    f.config.confirm = async () => ++checks !== denied;
    assert.deepEqual(await createGreenhouseShutter(f.config)(),{ok:false,reason:'expired'});
    assert.equal(await fs.readFile(f.filePath,'utf8'),'old');
    assert.deepEqual(await fs.readdir(f.dir),['greenhouse.png']);
    if (denied < 4) assert(!f.events.includes('chooser'));
  });
}

test('a document invalidated during encoding cannot show a preview',async t => {
  const f = await fixture(t);
  f.config.captureFirst = async () => { f.controller.abort(); return f.original; };
  assert.deepEqual(await createGreenhouseShutter(f.config)(),{ok:false,reason:'expired'});
  assert.deepEqual(f.events,['confirm']);
});
