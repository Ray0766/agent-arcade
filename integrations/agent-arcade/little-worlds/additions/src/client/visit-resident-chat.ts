import type { NearbyResidentAction } from './nearby-resident-actions.ts';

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

export function visitResidentChat(current: () => NearbyResidentChat | null) {
  const buttons = new Map<string, HTMLButtonElement>();
  let scope = '', generation = 0;
  let pending: string | undefined, failed: string | undefined;
  const bridge = () => typeof window.arcadeVisitResident?.openChat === 'function' ? window.arcadeVisitResident : undefined;
  const matches = (view: NearbyResidentChat | null, expected: string, id: string) =>
    view?.scope === expected && view.residents.some(row => row.id === id);

  function clear() {
    if (scope) generation++;
    scope = '';
    pending = failed = undefined;
    buttons.clear();
  }

  async function open(expected: string, id: string) {
    const api = bridge(), view = current();
    if (pending || !api || !/^bh_[a-f0-9]{21}$/.test(id) || !matches(view, expected, id)) return;
    const token = ++generation;
    pending = id;
    failed = undefined;
    let ok = false;
    try { ok = (await api.openChat(id))?.ok === true; } catch { /* Keep exploration open on failure. */ }
    if (token !== generation) return;
    pending = undefined;
    if (!ok && matches(current(), expected, id)) failed = id;
  }

  return {
    actions(): NearbyResidentAction[] {
      const view = bridge() ? current() : null;
      if ((view?.scope ?? '') !== scope) clear();
      if (!view) return [];
      scope = view.scope;
      if (pending && !matches(view, scope, pending)) {
        generation++;
        pending = undefined;
      }
      if (failed && !matches(view, scope, failed)) failed = undefined;
      const active = new Set(view.residents.map(row=>row.id));
      for (const id of buttons.keys()) if (!active.has(id)) buttons.delete(id);
      const label = document.documentElement.lang.startsWith('zh') ? '私聊' : 'Private chat';
      return view.residents.map(row => {
        let button = buttons.get(row.id);
        if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'primary';
          button.dataset.residentId = row.id;
          button.dataset.residentAction = 'chat';
          button.onclick = () => void open(view.scope, row.id);
          buttons.set(row.id, button);
        }
        const disabled = String(!!pending);
        if (button.getAttribute('aria-disabled') !== disabled) button.setAttribute('aria-disabled', disabled);
        if (button.textContent !== label) button.textContent = label;
        return {...row, button};
      });
    },
    get feedback() { return failed ?? null; },
    clear,
  };
}
