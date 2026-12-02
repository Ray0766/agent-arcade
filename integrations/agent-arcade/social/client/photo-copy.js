import {readImageData} from './avatar-image.js';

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

const maxPhotoBytes=4*1024*1024;
const maxPhotoEdge=8192;
const maxPhotoPixels=16*1024*1024;

async function decodePhoto(file,url){
  if(!staticPhoto(new Uint8Array(await file.arrayBuffer()),file.type))throw Error('photo_copy_failed');
  const image=new Image();
  image.src=url;
  try{
    await image.decode();
    const {naturalWidth:width,naturalHeight:height}=image;
    if(!width||!height||width>maxPhotoEdge||height>maxPhotoEdge||width*height>maxPhotoPixels)
      throw Error('photo_copy_too_large');
    return image;
  }catch(error){
    image.removeAttribute('src');
    if(error.message==='photo_copy_too_large')throw error;
    throw Error('photo_copy_failed');
  }
}

async function encodePhoto(canvas,mime){
  // Encoding a fresh canvas leaves source metadata behind and keeps PNG alpha.
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime,0.95))
    .catch(()=>{throw Error('photo_copy_failed');});
  if(!blob?.size||blob.type!==mime)throw Error('photo_copy_failed');
  if(blob.size>maxPhotoBytes)throw Error('photo_copy_too_large');
  return new File([blob],mime==='image/png'?'photo.png':'photo.jpg',{type:mime});
}

export async function cleanPhotoCopy(file,url){
  let image;
  try{
    image=await decodePhoto(file,url);
    const canvas=document.createElement('canvas');
    canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    canvas.getContext('2d').drawImage(image,0,0);
    return await encodePhoto(canvas,file.type);
  }catch(error){
    if(error.message==='photo_copy_too_large')throw error;
    throw Error('photo_copy_failed');
  }finally{image?.removeAttribute('src');}
}

export async function createPhotoComposition(file){
  if(!(file instanceof Blob)||!file.size)throw Error('photo_copy_failed');
  if(file.size>maxPhotoBytes)throw Error('photo_copy_too_large');
  let image;
  try{
    image=await decodePhoto(file,await readImageData(file));
  }catch(error){
    if(error.message==='photo_copy_too_large')throw error;
    throw Error('photo_copy_failed');
  }
  const {naturalWidth:sourceWidth,naturalHeight:sourceHeight}=image;
  const transforms=[
    [1,0,0,1,0,0],
    [0,1,-1,0,sourceHeight,0],
    [-1,0,0,-1,sourceWidth,sourceHeight],
    [0,-1,1,0,0,sourceWidth],
  ];

  function size(quarterTurns=0){
    if(!image)throw Error('photo_copy_closed');
    if(!Number.isInteger(quarterTurns)||quarterTurns<0||quarterTurns>3)
      throw Error('photo_copy_invalid_transform');
    return quarterTurns%2?{width:sourceHeight,height:sourceWidth}:{width:sourceWidth,height:sourceHeight};
  }

  function render(options={},maxEdge=maxPhotoEdge){
    if(!options||typeof options!=='object')throw Error('photo_copy_invalid_transform');
    const {quarterTurns=0,crop}=options;
    const full=size(quarterTurns);
    if(!Number.isInteger(maxEdge)||maxEdge<1)throw Error('photo_copy_invalid_transform');
    let {width,height}=full,x=0,y=0;
    if(crop!==undefined){
      if(!crop||![crop.x,crop.y,crop.size].every(Number.isInteger)||crop.x<0||crop.y<0||crop.size<1||
        crop.x+crop.size>full.width||crop.y+crop.size>full.height)
        throw Error('photo_copy_invalid_transform');
      ({x,y}=crop);
      width=height=crop.size;
    }
    const scale=Math.min(1,maxEdge/Math.max(width,height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('photo_copy_failed');
    ctx.scale(canvas.width/width,canvas.height/height);
    ctx.translate(-x,-y);
    ctx.transform(...transforms[quarterTurns]);
    ctx.drawImage(image,0,0);
    return canvas;
  }

  return {
    size,
    preview(options,maxEdge=640){return render(options,maxEdge);},
    async export(options){return encodePhoto(render(options),file.type);},
    close(){
      image?.removeAttribute('src');
      image=undefined;
    },
  };
}
