'use strict';

const {createHash} = require('node:crypto');
const path = require('node:path');
const {dimensions} = require('./static-image.cjs');
const {saveBytes} = require('./store-social-image-save.cjs');

// Construct once per trusted shutter dispatch, in the main process. Only the
// private renderer can supply pixels. The game page has no bytes or path argument.
function createGreenhouseShutter({current, readSnapshot, confirm, captureFirst,
  review, chooseFile, decodePng, signal}) {
  let used = false;
  const live = () => !signal.aborted && current();
  return async function save() {
    if (used || !live()) return {ok:false, reason:'expired'};
    used = true;
    try {
      const snapshot = await readSnapshot(signal);
      if (!snapshot || !live()) return {ok:false, reason:'expired'};
      const permitted = async () => live() && await confirm(snapshot, signal) === true && live();
      if (!await permitted()) return {ok:false, reason:'expired'};

      const raw = await captureFirst(snapshot, signal);
      if (!live()) return {ok:false, reason:'expired'};
      if (!(raw instanceof Uint8Array) || !raw.length || raw.byteLength > 8 * 1024 * 1024)
        return {ok:false, reason:'invalid_image'};
      // Keep a private copy even when the encoder retains or reuses its buffer.
      const bytes = Buffer.from(raw);
      const {width,height} = dimensions(bytes,'.png');
      if (!decodePng(bytes)) return {ok:false, reason:'invalid_image'};
      if (!await permitted()) return {ok:false, reason:'expired'};
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (!await review(Buffer.from(bytes),signal)) return {ok:false, reason:'cancelled'};
      if (!await permitted()) return {ok:false, reason:'expired'};
      const result = await chooseFile(signal);
      if (!live()) return {ok:false, reason:'expired'};
      if (result.canceled) return {ok:false, reason:'cancelled'};
      if (!result.filePath || !path.isAbsolute(result.filePath) || path.extname(result.filePath).toLowerCase() !== '.png')
        return {ok:false, reason:'unavailable'};
      if (!await permitted()) return {ok:false, reason:'expired'};
      if (!await saveBytes(result.filePath,bytes,live,permitted)) return {ok:false, reason:'expired'};
      return {ok:true,width,height,byteLength:bytes.length,sha256};
    } catch {
      return {ok:false, reason:live() ? 'unavailable' : 'expired'};
    }
  };
}

module.exports = {createGreenhouseShutter};
