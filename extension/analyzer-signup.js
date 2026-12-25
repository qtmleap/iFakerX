import { autocompleteTokens, controlIneligibleReason, formHeadings, headingRank, hiddenReason, ineligibleReason, labelTexts, resolveRole, textKey } from './analyzer-roles.js';
import { controlFits, hintConstraint } from './analyzer-values.js';

export function passwordSignals(form) {
  let current = false;
  const fresh = [];
  for (const el of form.elements) {
    if (el.localName !== 'input' || el.type !== 'password') continue;
    const tokens = autocompleteTokens(el) || [];
    if (tokens.includes('current-password') || labelTexts(el).some((text) => ['currentpassword', '現在のパスワード'].includes(textKey(text)))) current = true;
    else if (tokens.includes('new-password')) fresh.push(el);
  }
  return { current, fresh };
}

function semanticText(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function registrationText(text) {
  return /^(?:(?:新規)?(?:会員|メンバー|ユーザー|ユーザ|アカウント)(?:の)?登録|新規登録|sign[ -]?up\b|create (?:an? )?account\b|register(?: an? account)?\b)/.test(text);
}

function negativeText(text) {
  return /^(?:log[ -]?in\b|sign[ -]?in\b|ログイン|(?:reset|change|forgot)(?: your)? password\b|password (?:reset|recovery|change)\b|パスワード(?:の)?(?:再設定|変更|リセット)|(?:お)?支払い|決済|購入手続き|checkout\b|payment\b|pay now\b|支払う)/.test(text) ||
    /^(?:account (?:settings|preferences|security)\b|(?:edit|update|manage)(?: your)? (?:account|profile)\b|(?:アカウント|会員|メンバー|ユーザー)(?:情報)?(?:の)?(?:設定|編集|変更))/.test(text);
}

function applicableForm(form) {
  return !ineligibleReason(form) && [...form.elements].some((control) =>
    ['text', 'email', 'password', 'tel'].includes(control.type) && !ineligibleReason(control));
}

const TITLES = 'h1, h2, h3, [role=heading]';
const visibleTitles = (node) => [...node.querySelectorAll(TITLES)].filter((heading) => !ineligibleReason(heading));
const isLinked = (heading) => !!heading.closest('a, [role=link]') || !!heading.querySelector('a, [role=link]');
const registers = (heading) => !heading.closest('nav, footer') && !isLinked(heading) && registrationText(semanticText(heading.textContent));

// Several headings in a header beside the form are a site menu when all are links, or when the form has a registration title of its own
// and they come with links or only name other pages. Any other header may be the title of the form.
function inMasthead(heading, form) {
  const header = heading.closest('header, [role=banner]');
  if (!header || header.contains(form)) return false;
  const titles = visibleTitles(header);
  return titles.length > 1 && (titles.every(isLinked) || (visibleTitles(form).some(registers) &&
    (!!header.querySelector('nav, a, [role=link]') || titles.every((title) => negativeText(semanticText(title.textContent))))));
}

// A header with several headings and a link to the registration advertises it instead of being its title.
function advertises(heading, form) {
  const header = heading.closest('header, [role=banner]');
  return !!header && !header.contains(form) && visibleTitles(header).length > 1 &&
    [...header.querySelectorAll('a, [role=link]')].some((link) => registrationText(semanticText(link.textContent)));
}

// The heading a form opens with, unless others of its rank make it the caption of a part.
function openingTitle(form) {
  const [first, ...others] = visibleTitles(form);
  const control = form.querySelector('input:not([type=hidden]), select, textarea');
  return first && !(control && control.compareDocumentPosition(first) & 4) &&
    others.every((other) => headingRank(other) > headingRank(first)) ? [first] : [];
}

// A later heading of a higher rank, or of the same rank outside the block of this one, starts a part that this one does not cover.
const isShadowed = (heading, later) => later.some((other) => headingRank(other) < headingRank(heading) ||
  (headingRank(other) === headingRank(heading) && !heading.parentElement.contains(other)));

// The headings before or in the form, and those the page names it by. Any may speak against a registration, but only a title for one.
function scopedHeadings(form) {
  const precedes = (heading) => heading.compareDocumentPosition(form) & 4 && !inMasthead(heading, form);
  const texts = (list) => [...new Set(list.filter((heading) => heading?.matches(TITLES) && !ineligibleReason(heading))
    .map((heading) => semanticText(heading.textContent)).filter(Boolean))];
  const named = (form.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => form.ownerDocument.getElementById(id));
  const titles = formHeadings(form).filter((heading) => !ineligibleReason(heading));
  const before = titles.filter(precedes);
  const chain = [...before, ...openingTitle(form)];
  const covering = before.filter((heading, index) => !advertises(heading, form) && !isShadowed(heading, chain.slice(index + 1)));
  return { headings: texts([...formHeadings(form, true).filter((heading) => form.contains(heading) || precedes(heading)), ...named]),
    positiveHeadings: texts([...covering, ...titles.filter((heading) => form.contains(heading)), ...named]
      .filter((heading) => heading && !heading.closest('nav, footer') && !isLinked(heading))) };
}

function formActions(form) {
  return [...form.querySelectorAll('button, input[type=submit], input[type=button], a')]
    .filter((control) => !ineligibleReason(control))
    .map((control) => ({ text: semanticText(control.localName === 'input' ? control.value : control.textContent),
      kind: control.localName === 'a' ? 'link' : 'control' })).filter((action) => action.text);
}

function formActionPath(form) {
  // form.action would be the control in a form containing <input name="action">.
  const action = form.getAttribute('action') || '';
  try { return new URL(action, action ? form.ownerDocument.baseURI : form.ownerDocument.location.href).pathname; } catch { return ''; }
}

function confirmationPassword(control) {
  return labelTexts(control).some((text) => /(?:確認|再入力|confirm|repeat)/i.test(text)) ||
    /(?:^|[_\[.-])(?:password[_-]?)?(?:confirmation|confirm|repeat)(?:\]|$|[_-])/i.test(control.name) ||
    /password[_-](?:confirmation|confirm|repeat)/i.test(control.name);
}

function adjacentHint(control) {
  const hints = [];
  let container = control.parentElement;
  for (let depth = 0; depth < 2 && container && container !== control.form; depth++, container = container.parentElement) {
    if (container.querySelectorAll('input:not([type=hidden]), select, textarea').length !== 1) continue;
    let sibling = container.nextSibling;
    while (sibling && (sibling.nodeType === 8 || (sibling.nodeType === 3 && !sibling.textContent.trim()))) sibling = sibling.nextSibling;
    if (!sibling) continue;
    let text;
    if (sibling.nodeType === 3) text = sibling.textContent;
    else if (sibling.nodeType === 1 && !ineligibleReason(sibling) &&
      !sibling.matches('script, style, template, input, select, textarea, button, a') && !sibling.children.length) text = sibling.textContent;
    if (text && semanticText(text)) hints.push(semanticText(text));
  }
  return hints.length === 1 ? hints[0] : '';
}

function formContext(form, forms, doc) {
  const signals = passwordSignals(form);
  const controls = [...form.elements].filter((control) => ['input', 'select', 'textarea'].includes(control.localName));
  const reasons = new Map(controls.map((control) => [control, controlIneligibleReason(control)]));
  const visible = controls.filter((control) => !reasons.get(control));
  const usernames = visible.filter((control) => controlFits(control, 'username') && resolveRole(control).role === 'username');
  const emails = visible.filter((control) => control.type === 'email' || autocompleteTokens(control)?.includes('email') ||
    resolveRole(control).emailLabel);
  const identityRoles = visible.map((control) => resolveRole(control).role);
  const identity = usernames.length > 0 || emails.length > 0 || identityRoles.includes('fullName') ||
    (identityRoles.includes('family') && identityRoles.includes('given'));
  const { headings, positiveHeadings } = scopedHeadings(form);
  const actionEvidence = formActions(form);
  const actions = actionEvidence.map((action) => action.text);
  const registrationActions = actionEvidence.filter((action) => action.kind === 'control').map((action) => action.text);
  const continuationActions = actionEvidence.filter((action) => action.kind === 'control' || action.text === '次へ進む').map((action) => action.text);
  const title = semanticText(doc.title);
  const pathname = doc.location.pathname;
  const actionPath = formActionPath(form);
  const registerAction = registrationActions.some((text) => registrationText(text) || /(?:^|\s|&)sign[ -]?up$/.test(text) || text === '登録');
  const nextAction = continuationActions.some((text) => /^(?:次へ(?:進む)?|next|continue|認証コードを(?:送る|送信))$/.test(text));
  const registrationHeading = positiveHeadings.some(registrationText);
  const registrationTitle = registrationText(title) && !/(?:\blog[ -]?in\b|\bsign[ -]?in\b|ログイン)/.test(title);
  const credentialSetup = headings.some((text) => /^(?:choose|set|enter)(?: (?:a|your))? new password\b/.test(text));
  const payment = controls.some((control) => !hiddenReason(control) && autocompleteTokens(control)?.some((token) => token.startsWith('cc-')));
  const negative = signals.current || headings.some(negativeText) || actions.some(negativeText) ||
    payment || (credentialSetup && !(registrationHeading && registerAction)) ||
    /(?:^|\/)(?:log[_-]?in|sign[_-]?in|checkout|payments?|reset[_-]?password|password[_-]?reset)(?:[/.]|$)|\/passwords?\/(?:reset|change)(?:[/.]|$)/i.test(actionPath) ||
    (forms.length === 1 && !registrationText(title) && negativeText(title));
  const passwords = controls.filter((control) => control.type === 'password');
  const paired = passwords.length === 2 && !confirmationPassword(passwords[0]) && confirmationPassword(passwords[1]);
  const unique = forms.length === 1;
  const semantic = identity && ((registrationHeading || (unique && registrationTitle)) && (registerAction || nextAction) ||
    (unique && /(?:^|\/)sign[_-]?up(?:\/|$)/i.test(pathname) && usernames.length === 1 && emails.length === 2 && paired && registerAction));
  const inferred = !signals.fresh.length && semantic && (passwords.length === 1 || paired);
  const passwordControls = signals.fresh.length ? signals.fresh : inferred ? passwords : [];
  const hints = controls.map((control) => {
    const role = usernames.includes(control) ? 'username' : control.type === 'password' ? 'newPassword' : null;
    const text = role ? adjacentHint(control) : '';
    return { control, text, constraint: hintConstraint(text, role) };
  });
  const generationOptions = {};
  if (usernames.length === 1 && hints.some((hint) => hint.control === usernames[0] && hint.constraint?.kind === 'username')) generationOptions.usernameSeparator = '_';
  const key = JSON.stringify({ title, pathname, actionPath, headings, positiveHeadings, actions, registrationActions, continuationActions,
    explicit: signals.fresh.length > 0,
    controls: controls.map((control, index) => [control.localName, control.type, control.id, control.name,
      control.getAttribute('autocomplete'), labelTexts(control).map(semanticText), reasons.get(control),
      control.type === 'password' || resolveRole(control).role === 'birthday' ? [control.getAttribute('minlength'), control.getAttribute('maxlength'), control.getAttribute('pattern'), control.getAttribute('passwordrules')] : null,
      hints[index].text]), generationOptions });
  return { form, negative, candidate: !negative && (signals.fresh.length > 0 || semantic),
    passwordControls, passwordSource: signals.fresh.length ? 'autocomplete' : 'signup-context', hints,
    formEvidenceKey: key, generationOptions: Object.freeze(generationOptions) };
}

export function signupContext(doc) {
  const forms = [...doc.forms].filter(applicableForm);
  const contexts = forms.map((form) => formContext(form, forms, doc));
  const candidates = contexts.filter((context) => context.candidate);
  if (candidates.length > 1) return { ok: false, reason: 'ambiguous-forms' };
  if (!candidates.length) return { ok: false, reason: contexts.some((context) => passwordSignals(context.form).current) ? 'login-form' : 'no-signup-form' };
  return { ok: true, ...candidates[0] };
}
