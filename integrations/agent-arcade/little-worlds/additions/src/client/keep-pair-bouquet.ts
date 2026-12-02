export class KeepPairBouquet {
  readonly button = document.createElement('button');
  private choice?: {id:string; self:string; borrowed:boolean};
  private busy=false;
  private cancelPrompt?:()=>void;
  private confirm(text:string):Promise<boolean> {
    const group=document.createElement('div'), label=document.createElement('p');
    label.textContent=text;
    group.append(label);
    this.button.after(group);
    return new Promise(resolve=>{
      const finish=(value:boolean)=>{group.remove();this.cancelPrompt=undefined;resolve(value);};
      this.cancelPrompt=()=>finish(false);
      for(const [value,caption] of [[true,'确认留存'],[false,'取消留存']] as const) {
        const button=document.createElement('button');
        button.className=value?"primary":"secondary";button.textContent=caption;button.onclick=()=>finish(value);group.append(button);
      }
    });
  }
  constructor(panel:HTMLElement, private notice:(text:string)=>void) {
    this.button.id='keep-study-bouquet';this.button.className='primary';
    this.button.textContent='留在我的书房';
    this.button.hidden=true;
    panel.append(this.button);
    this.button.onclick=()=>void this.keep();
  }
  frame(id:string|undefined,self:string,borrowed:boolean) {
    if(this.choice?.id!==id || this.choice?.self!==self)this.cancelPrompt?.();
    this.choice=id?{id,self,borrowed}:undefined;
    this.button.hidden=!id;
    this.button.disabled=this.busy;
  }
  private async keep() {
    const choice=this.choice;
    if(!choice||this.busy)return;
    this.busy=true;
    const request=async(extra:Record<string,unknown>)=>{
      const response=await fetch('/api/study-bouquet',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:choice.id,self:choice.self,...extra})});
      if(!response.ok)throw Error();
      return response.json();
    };
    try {
      const {previous}=await request({});
      if(this.choice?.id!==choice.id || this.choice.self!==choice.self)return;
      const prompt=[choice.borrowed?'留存后将结束这束花的借用。':'',
        previous?'将替换书房里原有的花束。':'','把手中的花束留在我的书房？'].join('');
      if(!await this.confirm(prompt))return;
      await request({previous});
      this.notice('这束花已留在你的书房。');
    } catch {this.notice('当前花束、持有人或书房已变化，请重新查看。');}
    finally {this.busy=false;}
  }
}
