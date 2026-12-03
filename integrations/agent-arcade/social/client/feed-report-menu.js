let nextMenuId = 0;

export function createFeedReportMenu(openReport,saveBookmark,askPrivately) {
  const root = document.createElement('div');
  root.className = 'feed-report-menu';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'feed-report-menu__trigger';
  trigger.textContent = '⋯';
  trigger.setAttribute('aria-label', '动态操作');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');

  const menu = document.createElement('div');
  menu.className = 'feed-report-menu__options';
  menu.id = 'feed-report-menu-' + ++nextMenuId;
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', '动态操作');
  trigger.setAttribute('aria-controls', menu.id);

  const report = document.createElement('button');
  report.type = 'button';
  report.textContent = '举报动态';
  report.setAttribute('role', 'menuitem');
  report.tabIndex = -1;
  const items=[report];
  if(saveBookmark){
    const save=document.createElement('button');
    save.type='button';
    save.textContent='收藏动态';
    save.setAttribute('role','menuitem');
    save.tabIndex=-1;
    save.addEventListener('click',()=>{closeAndFocus();saveBookmark();});
    items.unshift(save);
  }
  if(askPrivately){
    const ask=document.createElement('button');
    ask.type='button';
    ask.textContent='就这条动态私聊';
    ask.setAttribute('role','menuitem');
    ask.tabIndex=-1;
    ask.addEventListener('click',()=>{closeAndFocus();askPrivately();});
    items.unshift(ask);
  }
  menu.append(...items);
  root.append(trigger, menu);

  const isOpen = () => menu.matches(':popover-open');
  function closeAndFocus() {
    menu.hidePopover();
    trigger.focus({ preventScroll: true });
  }

  function open(last=false) {
    if (isOpen()) return;
    menu.showPopover({ source: trigger });
    const anchor = trigger.getBoundingClientRect();
    const bounds = menu.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const margin = 8;
    const left = Math.max(margin, Math.min(anchor.right - bounds.width, clientWidth - bounds.width - margin));
    const below = anchor.bottom + 4;
    const top = below + bounds.height <= clientHeight - margin ? below : anchor.top - bounds.height - 4;
    menu.style.left = left + 'px';
    menu.style.top = Math.max(margin, top) + 'px';
    items[last?items.length-1:0].focus({ preventScroll: true });
  }

  trigger.addEventListener('click', () => {
    if (isOpen()) closeAndFocus();
    else open();
  });
  trigger.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    open(event.key==='ArrowUp');
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAndFocus();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const index=items.indexOf(document.activeElement);
      const target=event.key==='Home'?0:event.key==='End'?items.length-1:
        (index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items[target].focus({ preventScroll: true });
    }
  });
  root.addEventListener('focusout', event => {
    if (event.relatedTarget && !root.contains(event.relatedTarget) && isOpen()) menu.hidePopover();
  });
  menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(isOpen())));
  report.addEventListener('click', () => {
    closeAndFocus();
    openReport();
  });
  return root;
}
