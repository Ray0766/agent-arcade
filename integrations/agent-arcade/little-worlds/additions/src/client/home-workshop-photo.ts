export function workshopPhotoSlot(scope: string) {
  const [planetId, visitEpoch] = scope.split('/');
  return '/api/workshop-photo-slot?' + new URLSearchParams({ planetId, visitEpoch });
}

export class HomeWorkshopPhoto {
  readonly root = document.createElement('section');
  private readonly image = document.createElement('img');
  private readonly status = document.createElement('p');
  private request: AbortController | null = null;
  private url: string | null = null;

  constructor() {
    this.root.id = 'home-workshop-photo';
    this.root.hidden = true;
    this.image.hidden = true;
    this.status.setAttribute('role', 'status');
    this.root.append(this.status, this.image);
  }

  async open(zh: boolean) {
    this.close();
    const request = this.request = new AbortController();
    this.root.hidden = false;
    this.status.hidden = false;
    this.status.textContent = zh ? '正在打开你的工坊照片…' : 'Opening your workshop photo…';
    try {
      const reply = await fetch('/api/home/workshop-photo', { cache: 'no-store', signal: request.signal });
      if (this.request !== request) return;
      if (reply.status === 204) {
        this.status.textContent = zh ? '这里还没有照片。访友拍下工坊后，可以从照片大图留一张。'
          : 'No photo yet. After photographing the workshop on a visit, you can keep one from the full photo view.';
        return;
      }
      if (!reply.ok || reply.headers.get('content-type') !== 'image/png') throw Error('Photo unavailable');
      const photo = await reply.blob();
      if (this.request !== request) return;
      this.url = URL.createObjectURL(photo);
      this.image.alt = zh ? '我留在书房的工坊照片' : 'The workshop photo I kept in my study';
      this.image.src = this.url;
      this.image.hidden = false;
      this.status.hidden = true;
    } catch {
      if (this.request === request)
        this.status.textContent = zh ? '暂时打不开照片。合上手记后可重试。' : 'The photo could not be opened. Reopen the journal to try again.';
    }
  }

  close() {
    this.request?.abort();
    this.request = null;
    this.root.hidden = this.image.hidden = true;
    this.image.removeAttribute('src');
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }
}
