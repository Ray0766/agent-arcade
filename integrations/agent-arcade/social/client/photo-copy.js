// The Friends attachment rules accept static PNG and JPEG up to 4 MiB.
// Match static-image.cjs's pixel bounds and exclude animated PNG before drawing.
function staticPhoto(bytes,mime){
  if(mime==='image/jpeg')return bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217;
  if(mime!=='image/png'||bytes.length<8)return false;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a)return false;
  for(let offset=8;offset+12<=bytes.length;){
    const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
    const end=offset+12+view.getUint32(offset);
    if(end>bytes.length||['acTL','fcTL','fdAT'].includes(type))return false;
    if(type==='IEND')return end===bytes.length;
    offset=end;
  }
  return false;
}

export async function cleanPhotoCopy(file,url){
  try{
    if(!staticPhoto(new Uint8Array(await file.arrayBuffer()),file.type))
      throw Error('format');
    const image=new Image();
    image.src=url;
    await image.decode();
    const {naturalWidth:width,naturalHeight:height}=image;
    if(!width||!height||width>8192||height>8192||width*height>16*1024*1024)throw Error('size');
    // Draw in the browser's display orientation. Start with transparent pixels
    // and encode only this canvas; no source EXIF, comments or text chunks cross.
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    canvas.getContext('2d').drawImage(image,0,0);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,file.type,0.95));
    if(!blob?.size||blob.type!==file.type)throw Error('encode');
    if(blob.size>4*1024*1024)throw Error('size');
    return new File([blob],file.type==='image/png'?'photo.png':'photo.jpg',{type:blob.type});
  }catch(error){
    throw Error(error.message==='size'?'photo_copy_too_large':'photo_copy_failed');
  }
}
