import * as T from 'three';
import { disposeObject3D } from '../assets/claude-geometry/core/dispose.ts';
import type { HomePottery } from '../shared/home.ts';
import { buildHomePottery } from './home-furniture-models.ts';
import type { PhotoMode, PhotoView } from './photo-mode.ts';

type PotteryPhotoSource = {
  readonly work: { readonly pottery: Readonly<HomePottery> };
  allowed():boolean;
  approve():Promise<boolean>;
  close():void;
};

function stagePottery(scene:T.Scene,pottery:Readonly<HomePottery>){
  scene.background=new T.Color('#d8dbce');
  const sunlight=new T.DirectionalLight('#fff0d7',2);
  sunlight.position.set(1,1.8,1.4);
  const plate=new T.Mesh(new T.CylinderGeometry(.162,.15,.022,32),
    new T.MeshStandardMaterial({color:'#876d59',roughness:.9}));
  plate.position.y=-.013;
  scene.add(plate);
  const notch=new T.Mesh(new T.BoxGeometry(.028,.002,.005),
    new T.MeshStandardMaterial({color:'#d9c6a7',roughness:1}));
  notch.position.set(.145,-.001,0);
  // Same model, light and wheel dimensions as the shaping preview. It stays still for repeatable exports.
  scene.add(notch,new T.HemisphereLight('#fff5e8','#697d75',2),sunlight);
  scene.add(buildHomePottery(pottery));
}

export async function openPotteryPhoto(mode:PhotoMode|undefined,session:PotteryPhotoSource){
  if(!mode){session.close();return;}
  let scene:T.Scene|undefined;
  let closed=false;
  const zh=document.documentElement.lang.startsWith('zh');
  await mode.openSubject({
    title:zh?'定稿陶罐作品照':'Finished pottery photo',
    allowed:()=>!closed&&session.allowed(),
    approve:()=>session.approve(),
    close:()=>{
      if(closed)return;
      closed=true;
      try{if(scene){disposeObject3D(scene);scene.clear();scene=undefined;}}
      finally{session.close();}
    },
    view:(width,height):PhotoView=>{
      if(!scene){scene=new T.Scene();stagePottery(scene,session.work.pottery);}
      const aspect=width/Math.max(1,height),vertical=Math.max(.265,.205/Math.max(.1,aspect));
      const camera=new T.OrthographicCamera(-vertical*aspect,vertical*aspect,vertical,-vertical,.01,5);
      const target=new T.Vector3(0,.10,0);
      camera.position.set(.35,.345,.62);
      camera.lookAt(target);
      return {scene,camera,target,fixedAngle:true,
        fixedLabel:zh?'可保存 PNG 或带回私聊。':'Save the PNG or bring it back to chat.'};
    },
  });
}
