import './nearby-resident-actions.css';

export interface NearbyResidentAction {
  id: string;
  name: string;
  button: HTMLButtonElement;
}

/** The action owners still validate their own target at click time. */
export function nearbyResidentActions(host: HTMLElement) {
  const panel = document.createElement('div');
  panel.id = 'nearby-resident-actions';
  panel.dataset.i18nVerbatim = '';
  panel.hidden = true;
  const groups = new Map<string, {
    root: HTMLElement; name: HTMLElement; actions: HTMLElement; feedback: HTMLElement;
  }>();
  host.append(panel);

  return { frame(actions: readonly (NearbyResidentAction | null)[], failed: string | null) {
    const groupsNow = new Map<string, NearbyResidentAction[]>();
    for (const action of actions) {
      if (!action) continue;
      const row = groupsNow.get(action.id);
      if (row) row.push(action);
      else groupsNow.set(action.id, [action]);
    }
    panel.hidden = !groupsNow.size;
    host.toggleAttribute('data-nearby-resident-actions', !!groupsNow.size);
    const focused = document.activeElement;
    const inside = focused instanceof HTMLButtonElement && panel.contains(focused);
    for (const [id, group] of groups) {
      if (!groupsNow.has(id)) {
        group.root.remove();
        groups.delete(id);
      }
    }
    const zh = document.documentElement.lang.startsWith('zh');
    let previous: HTMLElement | null = null;
    for (const [id, row] of groupsNow) {
      let group = groups.get(id);
      if (!group) {
        const root = document.createElement('section'), name = document.createElement('strong');
        const actions = document.createElement('div'), feedback = document.createElement('div');
        root.className = 'nearby-resident';
        name.id = 'nearby-resident-name-' + id;
        root.setAttribute('role', 'group');
        root.setAttribute('aria-labelledby', name.id);
        actions.className = 'nearby-resident-buttons';
        feedback.setAttribute('role','status');
        root.append(name, actions, feedback);
        group = {root,name,actions,feedback};
        groups.set(id, group);
      }
      const {name} = row[0];
      const twins = [...groupsNow].filter(([, peers]) => peers[0].name === name);
      const position = twins.length > 1 ? (zh ? ' · 左起' : ' · from left ') + (twins.findIndex(([key])=>key===id)+1) : '';
      if (group.name.textContent !== name + position) group.name.textContent = name + position;
      if ((previous ? previous.nextElementSibling : panel.firstElementChild) !== group.root)
        panel.insertBefore(group.root, previous ? previous.nextElementSibling : panel.firstElementChild);
      previous = group.root;
      const buttons = row.map(action=>action.button);
      if (buttons.length !== group.actions.children.length ||
          buttons.some((button,index)=>group.actions.children[index]!==button))
        group.actions.replaceChildren(...buttons);
      const notice = failed === id ? (zh ? '暂时无法打开这位居民的私聊' : 'This resident’s chat is unavailable right now.') : '';
      if (group.feedback.textContent !== notice) group.feedback.textContent = notice;
    }
    if (inside && focused.isConnected && !focused.hidden && document.activeElement !== focused)
      focused.focus({preventScroll:true});
  }};
}
