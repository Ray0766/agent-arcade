export type VisitPhotoResult = {ok:true} | {ok:false;reason:string};
export const CHAT_PHOTO_LIMIT=4*1024*1024;

/** The caller approves its current visit and work before submitting the captured PNG. */
export async function deliverVisitPng(blob:Blob,allowed:()=>boolean):Promise<VisitPhotoResult>{
  if(blob.size>CHAT_PHOTO_LIMIT)return {ok:false,reason:'too_large'};
  if(!blob.size||blob.type!=='image/png')return {ok:false,reason:'invalid_image'};
  try{
    const png=await blob.arrayBuffer();
    if(!allowed())return {ok:false,reason:'expired'};
    const host=window.arcadeVisitPhoto;
    if(typeof host?.bringBack!=='function')return {ok:false,reason:'unavailable'};
    return await host.bringBack(png);
  }catch{return {ok:false,reason:'unavailable'};}
}
