import atlas from '../assets/nature/leaves-twistedtree-c.webp';
import { GOLDEN_LEAF_CUTOUT } from './nature-art.ts';
import { LEAF_PRINT_DIRECTIONS, type LeafPrint } from '../shared/home-leaf-print.ts';

export const LEAF_PRINT_WIDTH = 420, LEAF_PRINT_HEIGHT = 350;
const WIDTH=LEAF_PRINT_WIDTH, HEIGHT=LEAF_PRINT_HEIGHT, STAMP=182;
const inks={
  ochre:{ink:'#945336', vein:'#f1c197'},
  pine:{ink:'#355f53', vein:'#caddb1'},
  amber:{ink:'#866025', vein:'#f3d598'},
};

let image: Promise<HTMLImageElement> | undefined;
export function loadLeafPrintAtlas() {
  return image ??= new Promise<HTMLImageElement>((resolve,reject)=>{
    const atlasImage=new Image();
    atlasImage.onload=()=>resolve(atlasImage);
    atlasImage.onerror=()=>{image=undefined;reject(new Error('Leaf texture unavailable'));};
    atlasImage.src=atlas;
  });
}

export function leafPrintCanvas() {
  const surface=document.createElement('canvas');
  surface.width=WIDTH; surface.height=HEIGHT;
  return surface.getContext('2d',{willReadFrequently:true})!;
}

export function renderLeafPrint(image:HTMLImageElement, print:LeafPrint,
    impression:CanvasRenderingContext2D, silhouette=leafPrintCanvas()) {
  const angle=LEAF_PRINT_DIRECTIONS.indexOf(print.direction)*Math.PI/2;
  const tone=inks[print.color];
  const {x,y,width,height}=GOLDEN_LEAF_CUTOUT;
  silhouette.clearRect(0,0,WIDTH,HEIGHT);
  impression.clearRect(0,0,WIDTH,HEIGHT);
  silhouette.save();
  silhouette.translate(WIDTH/2,HEIGHT/2);
  silhouette.rotate(angle);
  silhouette.drawImage(image,x,y,width,height,-STAMP/2,-STAMP/2,STAMP,STAMP);
  silhouette.restore();
  impression.drawImage(silhouette.canvas,0,0);
  impression.globalCompositeOperation='source-in';
  impression.fillStyle=tone.ink;
  impression.fillRect(0,0,WIDTH,HEIGHT);
  impression.globalCompositeOperation='source-atop';
  veins(impression,angle,tone.vein);
  impression.globalCompositeOperation='source-over';
}

function veins(relief:CanvasRenderingContext2D, angle:number, color:string) {
  relief.save();
  relief.translate(WIDTH/2,HEIGHT/2);
  relief.rotate(angle);
  relief.translate(-STAMP/2,-STAMP/2);
  relief.scale(STAMP/100,STAMP/100);
  relief.strokeStyle=color;
  relief.lineCap='round';
  relief.lineWidth=1.4;
  relief.beginPath();
  relief.moveTo(86,96);
  relief.bezierCurveTo(72,76,55,49,17,17);
  relief.stroke();
  relief.lineWidth=.75;
  for (const [x,y,leftX,leftY,rightX,rightY] of [
    [29,29,9,37,33,9],[42,42,15,54,52,18],[53,53,25,69,69,30],
    [64,66,45,81,83,48],[74,79,62,88,91,66],
  ]) {
    relief.beginPath();
    relief.moveTo(leftX,leftY); relief.quadraticCurveTo(leftX+4,leftY-7,x,y);
    relief.quadraticCurveTo(rightX-5,rightY+1,rightX,rightY);
    relief.stroke();
  }
  relief.restore();
}
