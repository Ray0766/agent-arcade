import './cooperative-watering-hud.css';

interface WateringDisplay {
  id: number;
  phase: 'offered' | 'watering' | 'completed';
  residentName: string;
  residentDone: boolean;
  visitorDone: boolean;
}
interface WateringActions {
  answer(id: number, accept: boolean): boolean;
  stop(): void;
}

export function createCooperativeWateringHud(parent: HTMLElement, actions: WateringActions) {
  const root = document.createElement('section');
  root.id = 'cooperative-watering-hud';
  root.hidden = true;
  root.dataset.i18nVerbatim = '';
  const text = document.createElement('p');
  text.setAttribute('role', 'status');
  const controls = document.createElement('div');
  const yes = document.createElement('button'), no = document.createElement('button'), stop = document.createElement('button');
  for (const button of [yes,no,stop]) button.type = 'button';
  yes.id = 'cooperative-watering-accept';
  no.id = 'cooperative-watering-decline';
  stop.id = 'cooperative-watering-stop';
  yes.className = 'primary';
  controls.append(yes,no,stop);
  root.append(text,controls);
  parent.append(root);
  let current: WateringDisplay | null = null, last = '';
  const answer = (accept: boolean) => {
    if (current?.phase === 'offered' && actions.answer(current.id,accept)) frame(null);
  };
  yes.onclick = () => answer(true);
  no.onclick = () => answer(false);
  stop.onclick = () => { if (current?.phase === 'watering') { actions.stop();frame(null); } };
  function frame(value: WateringDisplay | null) {
    current = value;
    root.hidden = !value;
    if (!value) { last = '';return; }
    const zh = document.documentElement.lang.startsWith('zh');
    const {id,phase,residentName,residentDone,visitorDone} = value;
    const key = JSON.stringify([id,phase,residentName,residentDone,visitorDone,zh]);
    if (last === key) return;
    last = key;
    yes.hidden = no.hidden = phase !== 'offered';
    stop.hidden = phase !== 'watering';
    yes.textContent = zh ? '一起浇水' : 'Water together';
    no.textContent = zh ? '下次吧' : 'Maybe later';
    stop.textContent = zh ? '结束合浇' : 'Stop watering together';
    if (phase === 'offered') text.textContent = zh ? residentName+'想和你各浇一盆花。' : residentName+' would like to water a pot each with you.';
    else if (phase === 'completed') text.textContent = zh ? residentName+'谢谢你一起浇完两盆花。' : residentName+' thanks you for watering both pots together.';
    else text.textContent = zh
      ? residentName+'：'+(residentDone?'已浇好':'浇标给居民的盆')+' · 你：'+(visitorDone?'已浇好':'浇标给你的盆')
      : residentName+': '+(residentDone?'done':'their marked pot')+' · You: '+(visitorDone?'done':'your marked pot');
  }
  return { frame };
}
