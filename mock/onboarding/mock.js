const stepLabels = ['はじめる', '次へ', '完了'];
const names = ['intro', 'home', 'sites', 'settings', 'about', 'anonymous-email', 'behavior', 'defaults'];
const state = { name: 'intro', step: 0, selfReport: false, excluded: false, perm: false, masterOn: false, homeNote: '', permNote: '', siteNote: '' };
const root = document.documentElement;
const byId = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const dialogs = all('dialog');
const gates = () => state.selfReport && state.perm;
const isOpen = (dialog) => dialog.hasAttribute('open');
let closingDialog = null;
const anyOpen = () => Boolean(closingDialog) || dialogs.some(isOpen);
const firstMissingStep = () => (state.selfReport ? 2 : 1);
let opener = null;
let choice = 'cancel';
let guideReturn = 'home';
let guideActivates = true;
const initialBehavior = () => ({ trigger: 'load', mode: 'confirm', nameStyle: 'any', fillPassword: false, fillTel: false,
  passwordPolicy: { length: 32, digits: true, lowercase: true, uppercase: true, symbols: true } });
let defaultBehavior = initialBehavior();
let draftMode = 'confirm';
const passwordFields = { digits: 'defaultDigits', lowercase: 'defaultLowercase', uppercase: 'defaultUppercase', symbols: 'defaultSymbols' };

function renderPasswordPolicy() {
  const policy = defaultBehavior.passwordPolicy;
  const count = Object.keys(passwordFields).filter(key => policy[key]).length;
  for (const [key, identifier] of Object.entries(passwordFields)) {
    byId(identifier).checked = policy[key];
    byId(identifier).disabled = count === 1 && policy[key];
  }
  byId('defaultLength').value = String(policy.length);
}

function editDefaults() {
  byId('defaultTrigger').value = defaultBehavior.trigger;
  byId('defaultMode').value = defaultBehavior.mode;
  byId('defaultName').value = defaultBehavior.nameStyle;
  byId('defaultPassword').checked = defaultBehavior.fillPassword;
  byId('defaultPhone').checked = defaultBehavior.fillTel;
  renderPasswordPolicy();
  draftMode = defaultBehavior.mode;
  go('defaults');
}

function saveDefaults() {
  const passwordPolicy = { length: Number(byId('defaultLength').value),
    ...Object.fromEntries(Object.entries(passwordFields).map(([key, identifier]) => [key, byId(identifier).checked])) };
  if (!Number.isInteger(passwordPolicy.length) || passwordPolicy.length < 8 || passwordPolicy.length > 128 ||
      !Object.keys(passwordFields).some(key => passwordPolicy[key])) { renderPasswordPolicy(); return; }
  defaultBehavior = {
    trigger: byId('defaultTrigger').value, mode: draftMode, nameStyle: byId('defaultName').value,
    fillPassword: byId('defaultPassword').checked, fillTel: byId('defaultPhone').checked, passwordPolicy,
  };
  renderPasswordPolicy();
}

function homeTitle() {
  if (!gates()) return '未設定';
  return state.masterOn ? '有効' : '無効';
}

function renderHome() {
  const missing = !gates();
  byId('homeTitle').textContent = homeTitle();
  const protectedHome = gates() && state.masterOn;
  byId('homePrivacyStatus').textContent = protectedHome ? 'あなたのプライバシーは保護されています' : '';
  byId('homePrivacyStatus').hidden = !protectedHome;
  byId('masterToggle').setAttribute('aria-checked', String(state.masterOn));
  byId('homeStatus').textContent = state.homeNote || (state.excluded ? 'demo.exampleは停止中。' : '');
  byId('reqList').hidden = !missing;
  all('[data-req]').forEach((row) => {
    const done = state[row.dataset.req];
    row.dataset.done = String(done);
    row.querySelector('.mark').textContent = done ? '済' : '未';
  });
}

function render() {
  names.forEach((name) => { byId(`view-${name}`).hidden = state.name !== name; });
  all('[data-step]').forEach((el) => { el.toggleAttribute('hidden', Number(el.dataset.step) !== state.step); });
  all('.dot').forEach((dot) => {
    if (Number(dot.dataset.go) === state.step) dot.setAttribute('aria-current', 'step');
    else dot.removeAttribute('aria-current');
  });
  const nextBtn = byId('nextBtn');
  nextBtn.textContent = stepLabels[state.step];
  nextBtn.dataset.compactIntro = String(state.step === 0);
  nextBtn.disabled = (state.step === 1 && !state.selfReport) || (state.step === 2 && !gates());
  byId('tabs').hidden = state.name === 'intro';
  const current = ['about', 'anonymous-email', 'behavior', 'defaults'].includes(state.name) ? 'settings' : state.name;
  all('.tab').forEach((tab) => {
    if (tab.dataset.route === current) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  byId('selfReport').checked = state.selfReport;
  byId('siteState').textContent = state.excluded ? '停止中' : '実行可';
  byId('addExclBtn').hidden = state.excluded;
  byId('removeExclBtn').hidden = !state.excluded;
  byId('siteNote').textContent = state.siteNote;
  byId('permState').textContent = state.perm ? '許可済み' : '未許可';
  byId('permBtn').hidden = state.perm;
  byId('revokeBtn').hidden = !state.perm;
  byId('permNote').textContent = state.permNote;
  renderHome();
}

function focusHeading() {
  const heading = all(`#view-${state.name} h1`).find((el) => !el.closest('[hidden]'));
  if (heading) heading.focus();
}

function go(name, step = 0) {
  Object.assign(state, { name, step, homeNote: '', permNote: '' });
  render();
  focusHeading();
}

function next() {
  if (state.step === 1 && !state.selfReport) return;
  if (state.step === 2) {
    if (!gates()) return;
    if (guideActivates) state.masterOn = true;
    go(guideReturn);
    return;
  }
  go('intro', state.step + 1);
}

function toggleMaster() {
  if (state.masterOn) {
    state.masterOn = false;
    state.homeNote = '';
  } else if (gates()) {
    state.masterOn = true;
    state.homeNote = '';
  } else {
    state.homeNote = '手順が未完了です。';
  }
  render();
}

function setExcluded(on) {
  state.excluded = on;
  state.siteNote = on ? 'ホワイトリストで停止中。' : '解除済み。ページを再読み込み。';
  byId('siteState').focus();
  render();
}

function revokePerm() {
  Object.assign(state, { perm: false, masterOn: false, permNote: '取り消しました。' });
  byId('permState').focus();
  render();
}

function openDialog(dialog, from) {
  if (anyOpen()) return;
  opener = from;
  choice = 'cancel';
  dialog.showModal();
  dialog.querySelector('[data-close="cancel"]').focus();
}

function closeDialog(dialog, result) {
  if (!isOpen(dialog)) return;
  choice = result;
  closingDialog = dialog;
  dialog.close();
}

const outcomes = {
  permDialog: {
    ok: () => {
      state.perm = true;
      state.permNote = '';
      return 'permState';
    },
    cancel: () => { state.permNote = '許可しませんでした。'; }
  },
  privacyDialog: { ok: () => null, cancel: () => {} },
  autoDialog: {
    ok: () => { draftMode = 'auto'; byId('defaultMode').value = draftMode; saveDefaults(); },
    cancel: () => { byId('defaultMode').value = draftMode; }
  }
};

function settle(dialog) {
  if (closingDialog === dialog) closingDialog = null;
  const confirmed = choice === 'ok';
  choice = 'cancel';
  const config = outcomes[dialog.id];
  let stable = null;
  if (confirmed) stable = config.ok();
  else config.cancel();
  const target = (stable && byId(stable)) || opener;
  if (target) target.focus();
  render();
}

function reset() {
  guideReturn = 'home';
  guideActivates = true;
  Object.assign(state, { selfReport: false, excluded: false, perm: false, masterOn: false, siteNote: '' });
  defaultBehavior = initialBehavior();
  go('intro', 0);
}

function setTheme(dark) {
  root.dataset.theme = dark ? 'dark' : 'light';
  byId('themeBtn').setAttribute('aria-pressed', String(dark));
}

const actions = {
  introBack: () => (state.step > 0 ? go('intro', state.step - 1) : go(guideReturn)),
  introClose: () => go(guideReturn),
  nextBtn: next,
  guideBtn: () => { guideReturn = 'settings'; guideActivates = false; go('intro', 0); },
  masterToggle: toggleMaster,
  setupBtn: () => { guideReturn = 'home'; guideActivates = !gates(); go('intro', gates() ? 1 : firstMissingStep()); },
  permBtn: (el) => openDialog(byId('permDialog'), el),
  revokeBtn: revokePerm,
  addExclBtn: () => setExcluded(true),
  removeExclBtn: () => setExcluded(false),
  aboutBtn: () => go('about'),
  aboutBack: () => go('settings'),
  hmeBtn: () => go('anonymous-email'),
  hmeBack: () => go('settings'),
  behaviorBtn: () => go('behavior'),
  behaviorBack: () => go('settings'),
  defaultsBtn: editDefaults,
  defaultsBack: () => go('behavior'),
  privacyBtn: (el) => openDialog(byId('privacyDialog'), el),
  themeBtn: () => setTheme(root.dataset.theme !== 'dark'),
  hmeToggle: (el) => el.setAttribute('aria-checked', String(el.getAttribute('aria-checked') !== 'true')),
  resetBtn: reset
};

dialogs.forEach((dialog) => dialog.addEventListener('close', () => settle(dialog)));

document.addEventListener('click', (event) => {
  if (closingDialog) return;
  const el = event.target.closest('button');
  if (!el || el.disabled) return;
  if (el.dataset.close) closeDialog(el.closest('dialog'), el.dataset.close);
  else if (el.dataset.go !== undefined) go('intro', Number(el.dataset.go));
  else if (el.dataset.route) go(el.dataset.route);
  else if (actions[el.id]) actions[el.id](el);
});

document.addEventListener('keydown', (event) => {
  const { key, target } = event;
  const open = dialogs.find(isOpen);
  if (key === 'Escape' && open) {
    event.preventDefault();
    closeDialog(open, 'cancel');
    return;
  }
  if (key !== 'Enter' && key !== ' ') return;
  if (event.repeat && (open || target.closest('button'))) {
    event.preventDefault();
    return;
  }
});

document.addEventListener('change', (event) => {
  if (event.target.id === 'defaultMode') {
    if (event.target.value === 'auto' && draftMode !== 'auto') {
      event.target.value = draftMode;
      openDialog(byId('autoDialog'), event.target);
    } else { draftMode = event.target.value; saveDefaults(); }
    return;
  }
  if (event.target.id.startsWith('default')) { saveDefaults(); return; }
  if (event.target.id !== 'selfReport') return;
  state.selfReport = event.target.checked;
  if (!state.selfReport) state.masterOn = false;
  render();
});

setTheme(window.matchMedia('(prefers-color-scheme: dark)').matches);
render();

