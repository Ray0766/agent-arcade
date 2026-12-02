import './visit-resident-chat.css';

interface ResidentChatBridge {
  openChat(residentId: string): Promise<{ok: boolean}>;
}
declare global {
  interface Window { arcadeVisitResident?: ResidentChatBridge }
}
export interface NearbyResidentChat {
  scope: string;
  residents: { id: string; name: string }[]; // ordered left to right in the current view
}

export function visitResidentChat(host: HTMLElement, current: () => NearbyResidentChat | null) {
  const panel = document.createElement('div'), feedback = document.createElement('span');
  panel.id = 'visit-resident-chat';
  panel.dataset.i18nVerbatim = '';
  feedback.setAttribute('role','status');
  panel.hidden = true;
  host.append(panel);
  let scope = '', contents = '', generation = 0;
  let pending: string | undefined, failed: string | undefined;
  const bridge = () => typeof window.arcadeVisitResident?.openChat === 'function' ? window.arcadeVisitResident : undefined;
  const matches = (view: NearbyResidentChat | null, expected: string, id: string) =>
    view?.scope === expected && view.residents.some(row => row.id === id);

  function update(view: NearbyResidentChat | null) {
    if ((view?.scope ?? '') !== scope || pending && !matches(view, scope, pending)) {
      generation++;
      pending = undefined;
    }
    if (!view || scope !== view.scope || failed && !matches(view, scope, failed)) failed = undefined;
    scope = view?.scope ?? '';
    const rows = view?.residents ?? [];
    const zh = document.documentElement.lang.startsWith('zh');
    const key = JSON.stringify([scope, rows, pending, failed, zh]);
    if (key === contents) return;
    contents = key;
    panel.hidden = !rows.length;
    host.toggleAttribute('data-visit-resident-chat', !!rows.length);
    const buttons = rows.map(row => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'primary';
      const group = rows.filter(r=>r.name===row.name);
      const position = group.length > 1 ? (zh ? ' · 左起' : ' · from left ') + (group.findIndex(r=>r.id===row.id)+1) : '';
      button.textContent = (zh ? '与' + row.name + '私聊' : 'Chat with ' + row.name) + position;
      button.dataset.residentId = row.id;
      button.disabled = !!pending;
      button.onclick = () => void open(view!.scope, row.id);
      return button;
    });
    feedback.textContent = failed ? (zh ? '暂时无法打开这位居民的私聊' : 'This resident’s chat is unavailable right now.') : '';
    panel.replaceChildren(...buttons, feedback);
  }

  async function open(expected: string, id: string) {
    const api = bridge(), view = current();
    if (pending || !api || !/^bh_[a-f0-9]{21}$/.test(id) || !matches(view, expected, id)) return;
    const token = ++generation;
    pending = id;
    failed = undefined;
    update(view);
    let ok = false;
    try { ok = (await api.openChat(id))?.ok === true; } catch { /* Generic feedback keeps the visit open. */ }
    if (token !== generation) return;
    pending = undefined;
    const latest = current();
    if (!ok && matches(latest, expected, id)) failed = id;
    update(latest);
    if (!ok && matches(latest, expected, id)) panel.querySelector<HTMLButtonElement>('button[data-resident-id="' + id + '"]')?.focus({preventScroll:true});
  }
  return {
    frame() { if (bridge()) update(current()); else if (scope) update(null); },
    clear() { if (scope) update(null); },
  };
}
