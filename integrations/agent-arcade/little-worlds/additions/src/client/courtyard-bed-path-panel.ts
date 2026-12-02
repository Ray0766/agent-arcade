import { setText } from './i18n.ts';
import type { HomeBedPathPreview } from '../shared/home-paths.ts';

type Status = HomeBedPathPreview['status'] | 'loading' | 'saving' | 'stale' | 'failed';

const messages = {
  loading: 'Checking the old path and the flower bed’s stopping point…',
  saving: 'Laying the stone slabs…',
  covered: 'The old stone path already reaches the flower-arranging spot.',
  blocked: 'There is no safe link from the dock path. Try moving the flower bed to clear ground.',
  capacity: 'There is not enough space in the building kit for all the slabs this link needs.',
  stale: 'The planet changed. Close this view and preview the branch again.',
  failed: 'The route could not be checked. Close this view and try again.',
} satisfies Record<Exclude<Status, 'ready'>, string>;

export function createCourtyardBedPathPanel(save: () => void, close: () => void) {
  const root = document.createElement('section');
  root.id = 'courtyard-bed-path-preview';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-labelledby', 'courtyard-bed-path-title');
  const title = document.createElement('h2');
  title.id = 'courtyard-bed-path-title';
  setText(title, 'Stone branch to the flower bed');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const buttons = document.createElement('div');
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.id = 'confirm-courtyard-bed-path';
  confirm.className = 'primary';
  setText(confirm, 'Lay these slabs');
  confirm.onclick = save;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'quiet';
  cancel.id = 'cancel-courtyard-bed-path';
  cancel.onclick = close;
  buttons.append(confirm, cancel);
  root.append(title, status, buttons);
  document.body.append(root);

  return {
    show(mode: Status, count = 0) {
      if (!root.hidden && root.dataset.status === mode) return;
      root.hidden = false;
      root.dataset.status = mode;
      const chinese = document.documentElement.lang.startsWith('zh');
      if (mode === 'ready') {
        setText(status, chinese
          ? `试铺 ${count} 块石板。金圈是访客停下搭花的位置。`
          : `${count} slabs in preview. The gold ring marks where visitors can stop to arrange flowers.`, true);
      } else setText(status, messages[mode]);
      confirm.hidden = mode !== 'ready' && mode !== 'saving';
      confirm.disabled = mode !== 'ready';
      cancel.disabled = mode === 'saving';
      setText(cancel, mode === 'ready' || mode === 'loading' || mode === 'saving' ? 'Cancel' : 'Close');
    },
    hide() { root.hidden = true; },
    focusConfirm() { confirm.focus({ preventScroll: true }); },
    focusCancel() { cancel.focus({ preventScroll: true }); },
  };
}
