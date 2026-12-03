'use strict';

const {createHash}=require('node:crypto');
const {validateImage,maxImageBytes}=require('../image-upload.cjs');
const {validateAiVoice,MAX_AI_PCM_BYTES}=require('../voice-upload.cjs');

function mediaAttachment(frame){
  const image=frame.kind==='image';
  if(image ? !['image/png','image/jpeg'].includes(frame.mime) :
    frame.kind!=='audio'||!['wav','audio/wav'].includes(frame.mime))return null;
  const limit=image?maxImageBytes:44+MAX_AI_PCM_BYTES;
  if(typeof frame.data!=='string'||!frame.data.length||frame.data.length>4*Math.ceil(limit/3))return null;
  const bytes=Buffer.from(frame.data,'base64');
  if(bytes.length>limit||bytes.toString('base64')!==frame.data)return null;
  try{
    const properties=image?validateImage(bytes,frame.mime):validateAiVoice(bytes);
    return {...properties,bytes,mime:frame.mime,digest:createHash('sha256').update(bytes).digest('hex')};
  }catch(error){if(error.status)return null;throw error;}
}

// Called in the same transaction as the authorized chat insertion.
function turnMedia(store,turn,audit){
  const id=turn.messageId;
  function pending(){
    return store.all("SELECT media_id FROM bothouse_private_media WHERE message=? AND state='pending' ORDER BY media_id",id)
      .map(row=>row.media_id);
  }
  function matches(manifest){
    const ids=pending();
    return Array.isArray(manifest)&&manifest.length===ids.length&&new Set(manifest).size===ids.length&&
      manifest.every(item=>ids.includes(item));
  }
  function receive(frame,sealed){
    const {media_id:item,kind,media_event:event}=frame;
    if(!(Number.isSafeInteger(item)&&item>=1&&item<=32&&['image','audio'].includes(kind)))return audit();
    const row=store.one('SELECT kind,state,digest FROM bothouse_private_media WHERE message=? AND media_id=?',id,item);
    if(event==='accepted'){
      if(row){if(row.kind!==kind)audit();return;}
      const counts=store.one("SELECT COUNT(*) AS n, COUNT(CASE WHEN kind='audio' THEN 1 END) AS audio FROM bothouse_private_media WHERE message=?",id);
      if(sealed||item!==counts.n+1||(kind==='audio'&&counts.audio))return audit();
      store.run("INSERT INTO bothouse_private_media(message,media_id,kind,state) VALUES(?,?,?,'pending')",id,item,kind);
      return;
    }
    if(!row||row.kind!==kind)return audit();
    let state,digest=null;
    if(event==='end'&&['failed','cancelled'].includes(frame.outcome)){
      state=frame.outcome;
    }else if(event==='payload'){
      const asset=mediaAttachment(frame);
      if(asset){
        state='saved';
        digest=asset.digest;
        if(row.state==='pending'){
          const chat=store.access(turn.number,turn.chat);
          const nonce='bh-media-'+id+'-'+item;
          if(kind==='image')store.writeImage(turn.number,chat,nonce,asset,null);
          else store.writeVoice(turn.number,chat,nonce,asset,'');
        }
      }else{
        audit();
        state='unconfirmed';
      }
    }else return audit();
    if(row.state!=='pending'){
      if(row.state!==state||row.digest!==digest)audit();
      return;
    }
    store.run('UPDATE bothouse_private_media SET state=?,digest=? WHERE message=? AND media_id=?',state,digest,id,item);
  }
  return {receive,pending,matches};
}
module.exports={turnMedia,mediaAttachment};
