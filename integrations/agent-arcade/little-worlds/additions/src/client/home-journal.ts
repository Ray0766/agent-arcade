import dock from '../assets/home-journal-dock.webp';
import courtyard from '../assets/courtyard-inspiration.webp';
import flowers from '../assets/home-journal-flower-corner.webp';
import { HomeWorkshopPhoto } from './home-workshop-photo.ts';
import './home-journal.css';

const pages = [
  {
    image: dock,
    zh: { heading: '码头边的名字', caption: '刚靠岸，从码头就能念出木牌上的星球名字。',
      text: ['飞船落稳了，我还扶着舱门，听风从码头那边吹过来。把这颗星球的名字念了两遍，第二遍已经没有刚才那样生疏。',
        '在星图上看，哪一颗都是绿的。站到这里才发觉，小屋的屋顶会替石板遮住一截太阳。'] },
    en: { heading: 'A name at the dock', caption: 'From the dock, I could read the planet’s name on the wooden sign.',
      text: ['The ship settled. I held the hatch open and felt the wind come over the dock. I said the planet’s name twice. It sounded less strange the second time.',
        'They all look green on the star map. Only here could I see where the roofs cast their shadows across the paving.'] },
  },
  {
    image: courtyard,
    zh: { heading: '等她把册子合上', caption: '两间屋子之间的石板路，拐过去就是院落。',
      text: ['我到院落时，岚汐还捧着册子，低着头，一页看了很久。我把那声招呼咽回去，坐到长椅的另一头。',
        '等花盆的影子挪到椅脚，她才抬起头，把册子合上。先挥手的是她。'] },
    en: { heading: 'When she closed the ledger', caption: 'The paving between the houses leads to the courtyard.',
      text: ['Lanxi was still bent over her ledger when I arrived. She stayed on one page a long time. I kept my greeting to myself and sat at the far end of the bench.',
        'The flowerpot’s shadow had reached the bench leg by the time she looked up and closed the ledger. She waved first.'] },
  },
  {
    image: flowers,
    zh: { heading: '把长椅留一半', caption: '回码头前，又经过了花角。',
      text: ['龙娘后来也过来了。我们挨着坐了一会儿，说了两句，又各自看花。小路上偶尔有人经过，踩得石板轻轻一响。',
        '回书房时天还亮着。我把这几句记在这里。下回有人收工，我还想在长椅上给她留一半。'] },
    en: { heading: 'Half a bench', caption: 'I passed the flower corner again on the way to the dock.',
      text: ['Dragon came by later. We sat together and talked a little, then turned back to the flowers. Every so often someone set the paving stones ticking as they walked past.',
        'It was still light when I got back to the study. I wrote this down so I’d remember to leave half the bench free next time.'] },
  },
];

export class HomeJournal {
  private readonly dialog = document.createElement('dialog');
  private readonly title = document.createElement('h2');
  private readonly heading = document.createElement('h3');
  private readonly image = document.createElement('img');
  private readonly caption = document.createElement('figcaption');
  private readonly prose = document.createElement('div');
  private readonly pageNumber = document.createElement('output');
  private readonly closeButton = document.createElement('button');
  private readonly previous = document.createElement('button');
  private readonly next = document.createElement('button');
  private readonly spread = document.createElement('div');
  private readonly controls = document.createElement('div');
  private readonly studyPhoto = new HomeWorkshopPhoto();
  private readonly photoPage = document.createElement('button');
  private page = 0;
  private locale: 'zh' | 'en' = 'en';

  constructor() {
    this.dialog.id = 'home-journal';
    this.dialog.dataset.i18nVerbatim = '';
    this.dialog.setAttribute('aria-labelledby', 'home-journal-title');
    this.title.id = 'home-journal-title';
    this.closeButton.id = 'home-journal-close';
    this.previous.id = 'home-journal-previous';
    this.next.id = 'home-journal-next';
    for (const button of [this.closeButton, this.previous, this.next]) button.type = 'button';
    this.closeButton.autofocus = true;
    this.image.alt = ''; // The adjacent caption describes each game view.
    this.pageNumber.setAttribute('aria-live', 'polite');
    const header = document.createElement('header');
    const spread = this.spread;
    spread.className = 'home-journal-spread';
    const figure = document.createElement('figure');
    const entry = document.createElement('article');
    const controls = this.controls;
    controls.className = 'home-journal-controls';
    header.append(this.title, this.closeButton);
    figure.append(this.image, this.caption);
    entry.append(this.heading, this.prose);
    spread.append(figure, entry);
    controls.append(this.previous, this.pageNumber, this.next);
    this.photoPage.id = 'home-journal-photo';
    this.photoPage.type = 'button';
    this.photoPage.onclick = () => this.togglePhoto();
    this.dialog.append(header, spread, controls, this.photoPage, this.studyPhoto.root);
    this.dialog.addEventListener('close', () => { if (!this.active) this.studyPhoto.close(); });
    this.closeButton.onclick = () => this.close();
    this.previous.onclick = () => this.turn(-1);
    this.next.onclick = () => this.turn(1);
    this.dialog.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      this.turn(event.key === 'ArrowLeft' ? -1 : 1);
    });
    document.body.append(this.dialog);
  }

  get active() { return this.dialog.open; }

  open() {
    if (this.active) return;
    this.locale = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
    const zh = this.locale === 'zh';
    this.studyPhoto.close();
    this.spread.hidden = this.controls.hidden = this.photoPage.hidden = false;
    this.photoPage.textContent = zh ? '我的工坊照片' : 'My workshop photo';
    this.title.textContent = zh ? '院落手记' : 'Courtyard Journal';
    this.closeButton.textContent = zh ? '合上' : 'Close book';
    this.previous.textContent = zh ? '上一页' : 'Previous page';
    this.next.textContent = zh ? '下一页' : 'Next page';
    this.page = 0;
    this.render();
    this.dialog.showModal();
  }

  get inStudyPhoto() { return this.active && !this.studyPhoto.root.hidden; }

  openStudyPhoto() {
    if (this.active) return;
    this.open();
    this.togglePhoto();
    this.photoPage.hidden = true;
  }

  close() { this.studyPhoto.close(); if (this.active) this.dialog.close(); }
  dispose() { this.close(); this.dialog.remove(); }

  private togglePhoto() {
    const zh = this.locale === 'zh';
    const viewing = this.studyPhoto.root.hidden;
    this.spread.hidden = this.controls.hidden = viewing;
    this.title.textContent = viewing ? (zh ? '我的工坊照片' : 'My workshop photo') : (zh ? '院落手记' : 'Courtyard Journal');
    this.photoPage.textContent = viewing ? (zh ? '返回手记' : 'Back to journal') : (zh ? '我的工坊照片' : 'My workshop photo');
    if (viewing) void this.studyPhoto.open(zh); else this.studyPhoto.close();
  }

  private turn(step: number) {
    const index = this.page + step;
    if (!this.active || this.inStudyPhoto || index < 0 || index >= pages.length) return;
    this.page = index;
    this.render();
  }

  private render() {
    const page = pages[this.page], entry = page[this.locale];
    this.image.src = page.image;
    this.heading.textContent = entry.heading;
    this.caption.textContent = entry.caption;
    this.prose.replaceChildren(...entry.text.map(line => {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      return paragraph;
    }));
    this.pageNumber.textContent = `${this.page + 1} / ${pages.length}`;
    this.previous.disabled = this.page === 0;
    this.next.disabled = this.page === pages.length - 1;
  }
}
