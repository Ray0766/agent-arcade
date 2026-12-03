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

const surfaceVertex = `
  varying vec2 surface;
  void main() {
    surface = (modelMatrix * vec4(position, 1.0)).xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const softShadow = `
  uniform vec2 awayFromKey;
  varying vec2 surface;
  float softEllipse(vec2 point, vec2 radii) {
    vec2 across = vec2(-awayFromKey.y, awayFromKey.x);
    vec2 local = vec2(dot(point, awayFromKey), dot(point, across)) / radii;
    return exp(-dot(local, local));
  }
`;

function addSurface(scene: T.Scene, size: number, y: number, material: T.ShaderMaterial, renderOrder = 0) {
  const surface = new T.Mesh(new T.PlaneGeometry(size, size), material);
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = y;
  surface.renderOrder = renderOrder;
  scene.add(surface);
}

function addStudioSurfaces(scene: T.Scene, key: T.DirectionalLight, pot: T.Object3D) {
  const awayFromKey = new T.Vector2(-key.position.x, -key.position.z).normalize();
  addSurface(scene, 8, -.0245, new T.ShaderMaterial({
    // The studio floor is a backdrop and has no inked contour.
    depthWrite: false,
    uniforms: {
      awayFromKey: { value: awayFromKey },
      linen: { value: new T.Color('#e3e5d9') },
      sage: { value: new T.Color('#acb8a8') },
    },
    vertexShader: surfaceVertex,
    fragmentShader: `
      ${softShadow}
      uniform vec3 linen;
      uniform vec3 sage;
      void main() {
        float pool = softEllipse(surface + awayFromKey * 0.16, vec2(0.91, 0.53));
        vec3 color = mix(sage, linen, pool);
        float castShade = softEllipse(surface - awayFromKey * 0.093, vec2(0.205, 0.127));
        float contact = softEllipse(surface, vec2(0.169, 0.155));
        gl_FragColor = vec4(color * (1.0 - 0.27 * castShade - 0.35 * contact), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }), -1);

  // Follow the real lathed foot as the belly changes.
  if (!(pot instanceof T.Mesh)) return;
  const vertices = pot.geometry.getAttribute('position');
  let foot = 0;
  for (let i = 0; i < vertices.count; i++) {
    if (Math.abs(vertices.getY(i)) < .002) {
      foot = Math.max(foot, Math.hypot(vertices.getX(i), vertices.getZ(i)));
    }
  }
  addSurface(scene, .324, -.0014, new T.ShaderMaterial({
    uniforms: {
      awayFromKey: { value: awayFromKey },
      foot: { value: foot },
      shade: { value: new T.Color('#382820') },
    },
    transparent: true,
    depthWrite: false,
    vertexShader: surfaceVertex,
    fragmentShader: `
      ${softShadow}
      uniform float foot;
      uniform vec3 shade;
      void main() {
        float contact = softEllipse(surface, vec2(foot * 1.12));
        float castShade = softEllipse(surface - awayFromKey * 0.039, vec2(foot * 1.40, foot * 1.10));
        float edge = 1.0 - smoothstep(0.149, 0.160, length(surface));
        gl_FragColor = vec4(shade, edge * (0.44 * contact + 0.35 * castShade));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
}

function stagePottery(scene: T.Scene, pottery: Readonly<HomePottery>) {
  scene.background = new T.Color('#acb8a8');
  const key = new T.DirectionalLight('#fff0dc', 2.15);
  key.position.set(-1.10, 1.24, 1.45);
  const fill = new T.DirectionalLight('#edf3ff', .53);
  fill.position.set(1.65, .88, -.15);
  const ambient = new T.HemisphereLight('#fff5e8', '#697d75', 1.32);
  const plate = new T.Mesh(new T.CylinderGeometry(.162, .15, .022, 32),
    new T.MeshStandardMaterial({ color: '#876d59', roughness: .9 }));
  plate.position.y = -.013;
  const notch = new T.Mesh(new T.BoxGeometry(.028, .002, .005),
    new T.MeshStandardMaterial({ color: '#d9c6a7', roughness: 1 }));
  notch.position.set(.145, -.001, 0);
  const pot = buildHomePottery(pottery);
  addStudioSurfaces(scene, key, pot);
  scene.add(plate, notch, ambient, key, fill, pot);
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
