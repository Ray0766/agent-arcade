// Native DOM port of Bothouse ChannelsPage.Quote and Tinode handleQuoteClick.
// The server supplies a viewer-scoped preview. See THIRD_PARTY_NOTICES.md.
export function quoteThumbnail(url) {
  const image=document.createElement('img');
  image.className='reply-thumbnail';
  image.alt='';
  image.loading='lazy';
  image.decoding='async';
  image.addEventListener('error',()=>image.remove(),{once:true});
  image.src=url;
  return image;
}

export function quoteControl(quote, locate, thumbnail) {
  if(quote.unavailable){
    const label=document.createElement('p');
    label.className='message-quote minor';
    label.textContent='原消息已移除或不可查看';
    return label;
  }
  const control=document.createElement('button');
  control.type='button';
  control.className='message-quote';
  const author=document.createElement('strong');
  const search=quote.kind==='searchQuestion';
  author.textContent=search?'原提问 · '+quote.name:quote.name;
  const copy=document.createElement('span');
  copy.className='message-quote-copy';
  copy.append(author,document.createTextNode(quote.file?'文件 · '+quote.text:quote.text));
  if(thumbnail)control.append(quoteThumbnail(thumbnail));
  control.append(copy);
  control.title=search?'定位原提问':'定位原消息';
  control.addEventListener('click',()=>locate(quote.id));
  return control;
}

export function focusOriginal(target) {
  if(!target)return;
  target.scrollIntoView({block:'center',behavior:'instant'});
  target.focus({preventScroll:true});
}
