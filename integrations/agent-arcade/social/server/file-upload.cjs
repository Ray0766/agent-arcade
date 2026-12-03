'use strict';

const {fail}=require('./store.cjs');
const {createHash}=require('node:crypto');
const {readAttachment,attachmentBytes}=require('./image-upload.cjs');

function checkedFileName(name){
  if(!name || Buffer.byteLength(name)>240 || /[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
     /[. ]$/u.test(name) || /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/iu.test(name))
    fail(400,'file_name','文件名含不支持的字符，请重命名后再发送');
  return name;
}

function uploadFileName(req){
  let name;
  try{name=decodeURIComponent(req.headers['x-social-file-name']||'');}catch{}
  return checkedFileName(name);
}

function readFileUpload(req){
  const name=uploadFileName(req);
  return readAttachment(req,{kind:'file',formats:['application/octet-stream'],maxBytes:maxFileBytes,
    sizeError:'文件不能超过 16 MiB',formatError:'请重新选择文件',validate:()=>({name})});
}
const maxFileBytes=16*1024*1024;
const maxBatchBytes=32*1024*1024;
let readingBatches=0;

async function readFileBatch(req){
  if(readingBatches>=2)fail(429,'file_busy','文件正在上传，请稍后重试');
  readingBatches++;
  try{
    const tooLarge=()=>fail(413,'file_batch_size','每份文件最多 16 MiB，每批合计最多 32 MiB');
    const bytes=await attachmentBytes(req,maxBatchBytes+65536,tooLarge);
    let form;
    try{form=await new Response(bytes,{headers:{'Content-Type':req.headers['content-type']}}).formData();}
    catch{fail(400,'file_batch_form','请重新选择这批文件');}
    const items=[];
    let size=0;
    for(const [key,value] of form){
      if(key!=='files'||typeof value==='string'||items.length>=8)
        fail(400,'file_batch_form','请选择 2 至 8 份文件');
      size+=value.size;
      if(value.size>maxFileBytes||size>maxBatchBytes)tooLarge();
      items.push({part:value,name:checkedFileName(value.name)});
    }
    if(items.length<2)fail(400,'file_batch_form','请选择 2 至 8 份文件');
    const files=[];
    for(const {part,name} of items){
      const bytes=Buffer.from(await part.arrayBuffer());
      files.push({name,bytes,digest:createHash('sha256').update(bytes).digest('hex')});
    }
    return files;
  }finally{readingBatches--;}
}
module.exports={readFileBatch,readFileUpload};
