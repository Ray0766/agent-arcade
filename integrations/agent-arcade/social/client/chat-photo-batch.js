const maxImageBytes=4*1024*1024;

// files are the final copies the sender reviewed, including any metadata removal.
export async function sendChatPhotoBatch(api,{account,chatId,revision,clientId,photos}){
  if(!account||!chatId||!revision)throw Error('file_session');
  if(!Array.isArray(photos)||photos.length<2||photos.length>3||!/^[a-f0-9]{32}$/u.test(clientId))
    throw Error('image_batch');
  const form=new FormData(),captions=[];
  form.set('revision',revision);
  form.set('clientId',clientId);
  for(const {file,caption=''} of photos){
    if(!(file instanceof Blob)||!['image/png','image/jpeg'].includes(file.type))throw Error('image_format');
    if(!file.size)throw Error('image_invalid');
    if(file.size>maxImageBytes)throw Error('image_too_large');
    if(typeof caption!=='string'||caption.includes('\0')||caption.trim().length>500)throw Error('image_caption');
    captions.push(caption.trim());
    form.append('photos',file,file.type==='image/png'?'photo.png':'photo.jpg');
  }
  form.set('captions',JSON.stringify(captions));
  return api('/conversations/'+encodeURIComponent(chatId)+'/image-batches',form,{expectedAccount:account,timeoutMs:60000});
}

export function chatPhotoBatchError(error){
  switch(error.message){
    case 'image_batch':return '请选择 2 至 3 张照片再发送。';
    case 'image_format':case 'image_invalid':return '请为每张照片选择可打开的静态 PNG 或 JPEG。';
    case 'image_too_large':return '照片尺寸过大或超过 4 MB，请换一张较小的图片。';
    case 'image_caption':return '每张照片的配文最多 500 字。';
    case 'image_busy':return '图片上传正忙，请稍后重试。';
    case 'file_session':return '会话成员已变化，请重新打开会话并核对照片。';
    case 'image_session':case 'session_changed':case 'login_required':return '登录状态已变化，请重新打开原会话。';
    case 'message_conflict':return '这次重试与已发送的一组照片不同，请回原会话核对。';
    case 'image_human_only':case 'friend_removed':case 'unknown_chat':return '当前会话已无法发送这组照片。';
    default:return '暂时无法确认发送结果，请用原来的照片和配文重试。';
  }
}
