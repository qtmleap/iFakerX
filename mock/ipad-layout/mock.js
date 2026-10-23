(() => {
  'use strict';
  const byId = identifier => document.getElementById(identifier);
  const SIZES = { portrait: [1024, 1366], landscape: [1366, 1024] };
  const FILES = { intro: '01-guide-intro', setup: '02-guide-settings', permission: '03-guide-permissions', home: '04-home-inactive', whitelist: '10-excluded-empty' };
  const GUIDE = ['intro', 'setup', 'permission'];
  const PATH = 'アプリ → Safari → 機能拡張';
  const icon = paths => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
  const ICONS = {
    gear: icon('<path d="m9 3 .6-1h4.8l.6 1 .3 2 1.5.9 1.9-.8 1.2.5 2.4 4.2-.2 1.3-1.6 1.2v1.8l1.6 1.2.2 1.3-2.4 4.2-1.2.5-1.9-.8-1.5.9-.3 2-.6 1H9.6L9 21l-.3-2-1.5-.9-1.9.8-1.2-.5-2.4-4.2.2-1.3L3.5 12v-1.8l-1.6-1.2-.2-1.3 2.4-4.2 1.2-.5 1.9.8L8.7 3z" transform="translate(0 1) scale(1 .9)"/><circle cx="12" cy="12" r="3.5"/>'),
    globe: icon('<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>'),
    power: icon('<path d="M12 3v9m-6.4-6.4a9 9 0 1 0 12.8 0"/>'),
    check: icon('<circle cx="12" cy="12" r="9"/><path d="m7.5 12 3 3 6-6"/>'),
    checking: icon('<circle cx="12" cy="12" r="9"/><path d="M7 12h.01M12 12h.01M17 12h.01"/>'),
    unknown: icon('<circle cx="12" cy="12" r="9"/><path d="M9.5 8.5a2.5 2.5 0 1 1 4 2L12 12v1m0 3h.01"/>')
  };
  const SAFARI_STATES = {
    disabled: { title: '無効', glyph: 'power' }, enabled: { title: '有効', glyph: 'check' },
    checking: { title: '確認中', glyph: 'checking' }, unknown: { title: 'Safariの設定を確認', glyph: 'unknown' }, failed: { title: 'Safariの設定を確認', glyph: 'unknown' }
  };
  const SCREENS = {
    intro: { title: '必要のない情報を、\n渡さない。', lead: '名前や住所をダミーで入力。', dot: 0, visual: 'logo', align: 'center', primary: 'はじめる', go: 'setup' },
    setup: { title: '機能拡張をオン', dot: 1, glyph: 'gear', steps: ['設定を開く', PATH, 'iFakerXをオン'], note: '「すべてのWebサイト」へのアクセスを許可。', primary: '設定を開く', settings: true, secondary: '次へ', next: 'permission', back: 'intro' },
    permission: { title: 'すべてのサイトで有効', lead: '使わないサイトはホワイトリストに追加。', dot: 2, glyph: 'globe', align: 'center', primary: 'ホームへ', go: 'home', back: 'setup' },
    home: { title: 'iFakerX', visual: 'logo', align: 'center', primary: '設定を開く', settings: true },
    whitelist: { title: 'ホワイトリスト' }
  };
  const device = byId('device'), prototype = byId('prototype'), select = byId('screenSelect'), stage = byId('stage'), frame = byId('frame');
  const primary = byId('primaryAction'), secondary = byId('secondaryAction'), panel = byId('panel');
  const state = { orientation: 'portrait', version: 'proposed', screen: 'home', safariStatus: 'disabled', completed: true, sheet: false, origin: 'home', fit: true, excluded: [] };
  let opener = null, activeDialog = null;
  const isGuide = name => GUIDE.includes(name);

  function show(name, focusTitle) {
    state.screen = name;
    if (!isGuide(name)) { state.sheet = false; state.completed = true; state.origin = name; }
    else if (state.completed) state.sheet = true;
    render();
    if (focusTitle && name !== 'whitelist') byId('title').focus();
  }

  function render() {
    const screen = SCREENS[state.screen];
    const guide = isGuide(state.screen), home = state.screen === 'home', whitelist = state.screen === 'whitelist';
    const safari = SAFARI_STATES[state.safariStatus];
    const proposed = state.version === 'proposed';
    select.value = state.screen;
    prototype.hidden = !proposed;
    byId('referenceImage').hidden = proposed;
    byId('versionLabel').textContent = proposed ? '表示中:改訂案(Webモック・操作できます)' + (state.sheet ? ' — 再表示はシート' : '') : '表示中:修正前(Simulator実画面・操作できません)';
    if (!proposed) {
      byId('referenceImage').setAttribute('src', 'assets/current/' + state.orientation + '/' + FILES[state.screen] + '.png');
      byId('referenceImage').alt = '修正前のSimulator実画面: ' + select.selectedOptions[0].textContent;
    }
    prototype.dataset.presentation = state.sheet ? 'sheet' : 'screen';
    panel.dataset.home = String(home);
    const content = byId('content');
    content.hidden = whitelist;
    content.dataset.layout = home ? 'portrait' : state.orientation;
    content.dataset.align = screen.align || 'start';
    byId('barTitle').textContent = guide ? '' : screen.title;
    byId('backAction').disabled = !screen.back;
    byId('guideAction').hidden = !home;
    byId('closeAction').hidden = !(guide && state.completed);
    byId('addExcludedAction').hidden = !whitelist;
    byId('addExcludedAction').disabled = state.excluded.length >= 100;
    byId('logo').hidden = screen.visual !== 'logo';
    byId('glyph').hidden = !guide || !screen.glyph;
    byId('glyph').innerHTML = ICONS[screen.glyph] || '';
    byId('homeStatus').hidden = !home;
    byId('homeStatus').innerHTML = home ? ICONS[safari.glyph] : '';
    byId('homeStatus').dataset.state = state.safariStatus;
    byId('homeStatus').dataset.glyph = safari.glyph;
    byId('visual').hidden = !screen.glyph && !screen.visual;
    byId('dots').hidden = screen.dot === undefined;
    [...byId('dots').children].forEach((dot, index) => dot.classList.toggle('on', index === screen.dot));
    byId('title').textContent = screen.title;
    byId('status').textContent = home ? safari.title : '';
    byId('status').hidden = !home;
    const protectedHome = home && state.safariStatus === 'enabled';
    byId('homePrivacyStatus').textContent = protectedHome ? 'あなたのプライバシーは保護されています' : '';
    byId('homePrivacyStatus').hidden = !protectedHome;
    byId('lead').textContent = screen.lead || '';
    byId('note').textContent = screen.note || '';
    byId('note2').textContent = '';
    const steps = byId('steps');
    steps.replaceChildren(...(screen.steps || []).map(text => Object.assign(document.createElement('li'), { textContent: text })));
    steps.hidden = !screen.steps;
    primary.parentElement.hidden = whitelist;
    primary.textContent = screen.primary || '';
    primary.disabled = false;
    secondary.textContent = screen.secondary || '';
    secondary.hidden = !screen.secondary;
    secondary.classList.toggle('ghost', !screen.secondary);
    secondary.tabIndex = screen.secondary ? 0 : -1;
    secondary.setAttribute('aria-hidden', String(!screen.secondary));
    byId('whitelistContent').hidden = !whitelist;
    renderExcluded();
    fit();
  }

  function renderExcluded() {
    const list = byId('excludedList');
    list.replaceChildren();
    if (!state.excluded.length) list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: '登録されたサイトはありません。' }));
    for (const origin of state.excluded) {
      const row = document.createElement('li');
      const label = Object.assign(document.createElement('span'), { textContent: origin });
      const remove = Object.assign(document.createElement('button'), { type: 'button', textContent: '削除' });
      remove.setAttribute('aria-label', origin + 'を削除');
      remove.addEventListener('click', () => { state.excluded = state.excluded.filter(item => item !== origin); render(); byId('addExcludedAction').focus(); });
      row.append(label, remove);
      list.append(row);
    }
  }

  function fit() {
    const [width, height] = SIZES[state.orientation];
    let scale = 1;
    if (state.fit) {
      const style = window.getComputedStyle(stage);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      scale = Math.max(0.1, Math.min(1, ((stage.clientWidth || window.innerWidth || width) - padX) / width, ((stage.clientHeight || window.innerHeight || height) - padY) / height));
    }
    device.style.width = width + 'px';
    device.style.height = height + 'px';
    device.style.transform = 'scale(' + scale + ')';
    frame.style.width = Math.round(width * scale) + 'px';
    frame.style.height = Math.round(height * scale) + 'px';
    byId('fitToggle').setAttribute('aria-pressed', String(state.fit));
    byId('fitToggle').textContent = state.fit ? '画面に合わせる(切替で100%)' : '100%表示(切替で画面に合わせる)';
    document.querySelectorAll('button[data-orientation]').forEach(control => control.setAttribute('aria-pressed', String(control.dataset.orientation === state.orientation)));
    document.querySelectorAll('button[data-version]').forEach(control => control.setAttribute('aria-pressed', String(control.dataset.version === state.version)));
    device.dataset.orientation = state.orientation;
  }

  function dialogControls() { return [...activeDialog.querySelectorAll('input, button')].filter(element => !element.disabled); }
  function openDialog(dialog, from) {
    closeDialog(false);
    opener = from;
    activeDialog = dialog;
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('open', '');
    byId('scrim').hidden = false;
    panel.inert = true;
    byId('viewer').inert = true;
    dialogControls()[0].focus();
  }
  function closeDialog(restore) {
    if (!activeDialog) return;
    activeDialog.removeAttribute('open');
    activeDialog = null;
    byId('scrim').hidden = true;
    panel.inert = false;
    byId('viewer').inert = false;
    if (restore && opener && opener.isConnected) opener.focus();
  }
  function closeGuide() { state.sheet = false; show(state.origin, false); byId('guideAction').focus(); }
  function proposedOrigin() {
    try {
      const url = new URL(byId('excludedOrigin').value.trim());
      if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || state.excluded.includes(url.origin)) return null;
      return url.origin;
    } catch { return null; }
  }

  primary.addEventListener('click', () => {
    const screen = SCREENS[state.screen];
    if (screen.go) show(screen.go, true);
    else if (screen.settings) openDialog(byId('settingsDialog'), primary);
  });
  secondary.addEventListener('click', () => {
    const screen = SCREENS[state.screen];
    if (screen.next) show(screen.next, true);
    else if (screen.guideStep) { state.completed = true; show(screen.guideStep, true); }
  });
  byId('backAction').addEventListener('click', () => { const target = SCREENS[state.screen].back; if (target) show(target, true); });
  byId('guideAction').addEventListener('click', () => { state.completed = true; show('intro', true); });
  byId('closeAction').addEventListener('click', closeGuide);
  byId('settingsClose').addEventListener('click', () => closeDialog(true));
  byId('addExcludedAction').addEventListener('click', () => {
    byId('excludedOrigin').value = '';
    byId('excludedSave').disabled = true;
    openDialog(byId('excludedDialog'), byId('addExcludedAction'));
  });
  byId('excludedOrigin').addEventListener('input', () => { byId('excludedSave').disabled = !proposedOrigin(); });
  byId('excludedCancel').addEventListener('click', () => closeDialog(true));
  byId('excludedSave').addEventListener('click', () => {
    const origin = proposedOrigin();
    if (!origin || state.excluded.length >= 100) return;
    state.excluded.push(origin);
    closeDialog(false);
    render();
    byId('addExcludedAction').focus();
  });
  select.addEventListener('change', () => { closeDialog(false); state.sheet = false; state.completed = !isGuide(select.value); show(select.value, false); });
  byId('safariState').addEventListener('change', event => { if (Object.hasOwn(SAFARI_STATES, event.target.value)) { state.safariStatus = event.target.value; render(); } });
  document.querySelectorAll('button[data-orientation]').forEach(control => control.addEventListener('click', () => { state.orientation = control.dataset.orientation; render(); }));
  document.querySelectorAll('button[data-version]').forEach(control => control.addEventListener('click', () => { closeDialog(false); state.version = control.dataset.version; render(); }));
  byId('fitToggle').addEventListener('click', () => { state.fit = !state.fit; fit(); });
  document.addEventListener('keydown', event => {
    if (!activeDialog) {
      if (event.key === 'Escape' && state.sheet && state.version === 'proposed') { event.preventDefault(); closeGuide(); }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); closeDialog(true); return; }
    if (event.key !== 'Tab') return;
    const controls = dialogControls(), first = controls[0], last = controls[controls.length - 1];
    if (!activeDialog.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
    else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  window.addEventListener('resize', fit);
  if (typeof window.ResizeObserver === 'function') new window.ResizeObserver(fit).observe(stage);
  render();
})();
