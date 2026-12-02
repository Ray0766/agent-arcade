export const originalPhotoFrame={turns:0,square:false,x:.5,y:.5};

export function photoCompositionEditor({el,button,composition,initial,onApply,onCancel}){
  let frame={...initial},drag,view;
  const panel=el('section',null,'photo-compose');
  const status=el('p','','minor photo-compose-status');
  status.setAttribute('role','status');
  const stage=el('canvas',null,'photo-compose-stage');
  stage.width=720;
  stage.height=600;
  stage.tabIndex=0;
  stage.setAttribute('aria-label','照片取景预览');
  const ctx=stage.getContext('2d');
  const tools=el('div',null,'photo-compose-tools');
  const ratios=el('div',null,'photo-compose-ratios');
  ratios.setAttribute('role','group');
  ratios.setAttribute('aria-label','裁剪比例');
  const full=button('原比例',()=>update({square:false}),'outline');
  const square=button('1∶1',()=>update({square:true}),'outline');
  ratios.append(full,square);
  const left=button('左转',()=>rotate(-1),'outline');
  const right=button('右转',()=>rotate(1),'outline');
  const restore=button('恢复原图',()=>update(originalPhotoFrame),'text-button');
  tools.append(left,right,ratios);
  const cancel=button('取消调整',onCancel,'outline');
  const apply=button('应用构图',async()=>{
    setBusy(true);
    status.textContent='正在生成发送预览…';
    try{await onApply({...frame},options());}
    catch(error){
      setBusy(false);
      status.textContent=error.message==='photo_copy_too_large'?
        '构图后的图片超过 4 MiB。可以恢复原图或重新选图。':'无法生成发送预览，请重试或取消调整。';
    }
  },'primary');
  const footer=el('div',null,'actions photo-compose-actions');
  footer.append(restore,cancel,apply);
  panel.append(el('h3','调整照片构图'),stage,tools,status,footer);
  function setBusy(busy){
    for(const control of [full,square,left,right,restore,apply])control.disabled=busy;
    stage.dataset.busy=String(busy);
  }
  function rotate(direction){
    const {x,y,turns}=frame;
    update({turns:(turns+direction+4)%4,x:direction===1?1-y:y,y:direction===1?x:1-x});
  }
  function options(){
    const {width,height}=composition.size(frame.turns);
    const size=Math.min(width,height);
    const x=Math.min(width-size,Math.max(0,Math.round(frame.x*width-size/2)));
    const y=Math.min(height-size,Math.max(0,Math.round(frame.y*height-size/2)));
    return {quarterTurns:frame.turns,...(frame.square&&{crop:{x,y,size}})};
  }
  let drawnTurn,preview;
  function update(changes){
    frame={...frame,...changes};
    const {width,height}=composition.size(frame.turns);
    const {crop}=options();
    if(crop)Object.assign(frame,{x:(crop.x+crop.size/2)/width,y:(crop.y+crop.size/2)/height});
    full.setAttribute('aria-pressed',String(!frame.square));
    square.setAttribute('aria-pressed',String(frame.square));
    status.textContent=frame.square?'拖动方框取景，也可聚焦照片后按方向键。':'应用后，发送预览会显示调整后的画面。';
    const scale=Math.min(stage.width/width,stage.height/height);
    const w=width*scale,h=height*scale,ox=(stage.width-w)/2,oy=(stage.height-h)/2;
    view={w,h};
    ctx.clearRect(0,0,stage.width,stage.height);
    if(drawnTurn!==frame.turns){
      preview=composition.preview({quarterTurns:frame.turns},720);
      drawnTurn=frame.turns;
    }
    ctx.drawImage(preview,ox,oy,w,h);
    if(!crop)return;
    const x=ox+crop.x*scale,y=oy+crop.y*scale,cw=crop.size*scale,ch=cw;
    ctx.fillStyle='rgba(20,12,26,.56)';
    ctx.fillRect(ox,oy,w,y-oy);
    ctx.fillRect(ox,y+ch,w,oy+h-y-ch);
    ctx.fillRect(ox,y,x-ox,ch);
    ctx.fillRect(x+cw,y,ox+w-x-cw,ch);
    ctx.strokeStyle='#fff';
    ctx.lineWidth=3;
    ctx.strokeRect(x,y,cw,ch);
    ctx.strokeStyle='rgba(255,255,255,.52)';
    ctx.lineWidth=1.5;
    ctx.beginPath();
    for(const part of [1/3,2/3]){
      ctx.moveTo(x+cw*part,y);ctx.lineTo(x+cw*part,y+ch);
      ctx.moveTo(x,y+ch*part);ctx.lineTo(x+cw,y+ch*part);
    }
    ctx.stroke();
  }
  stage.addEventListener('pointerdown',event=>{
    if(!view||!frame.square||stage.dataset.busy==='true'||drag)return;
    drag={id:event.pointerId,startX:event.clientX,startY:event.clientY,x:frame.x,y:frame.y};
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId||stage.dataset.busy==='true')return;
    const box=stage.getBoundingClientRect();
    update({x:drag.x+(event.clientX-drag.startX)*stage.width/(box.width*view.w),
      y:drag.y+(event.clientY-drag.startY)*stage.height/(box.height*view.h)});
  });
  stage.addEventListener('lostpointercapture',()=>{drag=undefined;});
  stage.addEventListener('keydown',event=>{
    if(!frame.square||stage.dataset.busy==='true')return;
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!delta)return;
    event.preventDefault();
    const step=event.shiftKey ? .08 : .025;
    update({x:frame.x+delta[0]*step,y:frame.y+delta[1]*step});
  });
  update({});
  return {panel,focus:()=>stage.focus({preventScroll:true}),cancel:onCancel};
}
