import type { LeafPrint } from '../shared/home-leaf-print.ts';

const text={
  zh:{save:'留到我的书房', replace:'替换书房拓片', confirm:'确认替换', cancel:'保留书房原作',
    ask:'书房只留一张。用这张替换原作吗？', saved:'已留到你的书房。', loading:'正在查看书房收藏位…',
    failed:'暂时无法留存。你可以重试，或收纸拿回金叶。', retry:'重试'},
  en:{save:'Keep in my study', replace:'Replace study rubbing', confirm:'Confirm replacement', cancel:'Keep the original',
    ask:'Your study holds one rubbing. Replace it with this one?', saved:'Kept in your study.', loading:'Checking your study…',
    failed:'Could not keep the rubbing. Retry or put away the paper.', retry:'Retry'},
};

export class KeepLeafPrint {
  readonly root=document.createElement('section');
  private readonly status=document.createElement('p');
  private readonly action=document.createElement('button');
  private readonly cancel=document.createElement('button');
  private request?:AbortController;
  private version?:number;
  private confirming=false;
  private saved=false;

  constructor(){
    this.root.className='leaf-print-keep';
    this.root.hidden=true;
    this.status.setAttribute('role','status');
    this.action.type=this.cancel.type='button';
    this.action.className='primary';
    this.root.append(this.status,this.action,this.cancel);
  }

  async open(scope:string,print:LeafPrint){
    this.close();
    const request=this.request=new AbortController();
    const [planetId,epoch]=scope.split('/');
    const visit={planetId,visitEpoch:Number(epoch)};
    const words=document.documentElement.lang.startsWith('zh')?text.zh:text.en;
    const render=(status='')=>{
      this.root.hidden=false;
      this.status.hidden=!status;
      this.status.textContent=status;
      this.action.hidden=this.saved;
      this.action.textContent=this.version===undefined?words.retry:
        this.confirming?words.confirm:this.version?words.replace:words.save;
      this.cancel.hidden=!this.confirming;
      this.cancel.textContent=words.cancel;
    };
    const read=async()=>{
      this.action.disabled=true;
      render(words.loading);
      try {
        const reply=await fetch('/api/leaf-print-slot?'+new URLSearchParams({planetId,visitEpoch:epoch}),
          {cache:'no-store',signal:request.signal});
        if(!reply.ok)throw Error('Leaf print slot unavailable');
        const {version}=await reply.json();
        if(this.request!==request)return;
        if(!Number.isSafeInteger(version)||version<0)throw Error('Invalid leaf print slot');
        this.version=version;
        render();
      }catch{
        if(this.request===request)render(words.failed);
      }finally{if(this.request===request)this.action.disabled=false;}
    };
    this.action.onclick=async()=>{
      if(this.request!==request||this.action.disabled||this.saved)return;
      if(this.version===undefined){await read();return;}
      if(this.version&&!this.confirming){this.confirming=true;render(words.ask);return;}
      this.action.disabled=true;
      this.cancel.disabled=true;
      try{
        const reply=await fetch('/api/leaf-print-slot',{method:'POST', signal:request.signal,
          headers:{'Content-Type':'application/json'},body:JSON.stringify({...visit,...print,expectedVersion:this.version})});
        if(this.request!==request)return;
        if(reply.status===409){this.confirming=false;this.version=undefined;await read();return;}
        if(!reply.ok)throw Error('Leaf print could not be saved');
        this.saved=true;
        this.confirming=false;
        render(words.saved);
      }catch{if(this.request===request)render(words.failed);}
      finally{if(this.request===request)this.action.disabled=this.cancel.disabled=false;}
    };
    this.cancel.onclick=()=>{this.confirming=false;render();this.action.focus({preventScroll:true});};
    await read();
  }

  close(){
    this.request?.abort();
    this.request=undefined;
    this.version=undefined;
    this.saved=this.confirming=false;
    this.root.hidden=true;
    this.action.disabled=this.cancel.disabled=false;
  }
}
