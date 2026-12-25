import { CONTROLS, HEADINGS, NAV_FOOTER, blockBeside, formHeadings, headingRank, hiddenReason, ineligibleReason, isStepCaption, memo,
  normalized, precedes, registrationText } from './analyzer-headings.js';
import { autocompleteTokens, controlIneligibleReason, labelTexts, resolveRole, textKey } from './analyzer-roles.js';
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

function negativeText(text) {
  return /^(?:log[ -]?in\b|sign[ -]?in\b|ログイン|(?:reset|change|forgot)(?: your)? password\b|password (?:reset|recovery|change)\b|パスワード(?:の)?(?:再設定|変更|リセット)|(?:お)?支払い|決済|購入手続き|checkout\b|payment\b|pay now\b|支払う)/.test(text) ||
    /^(?:account (?:settings|preferences|security)\b|(?:edit|update|manage)(?: your)? (?:account|profile)\b|(?:アカウント|会員|メンバー|ユーザー)(?:情報)?(?:の)?(?:設定|編集|変更))/.test(text);
}

function applicableForm(form) {
  return !ineligibleReason(form) && [...form.elements].some((control) =>
    ['text', 'email', 'password', 'tel'].includes(control.type) && !ineligibleReason(control));
}

// Only the upper native headings may title a registration, while any heading may speak against it.
const TITLES = 'h1, h2, h3, [role="heading"]';
const LINKS = 'a, [role="link"]';
const HEADER = 'header, [role="banner"]';
const visibleTitles = (node) => [...node.querySelectorAll(TITLES)].filter((heading) => !ineligibleReason(heading));
const isLinked = (heading) => !!heading.closest(LINKS) || !!heading.querySelector(LINKS);
const registers = (heading) => registrationText(normalized(heading.textContent)) && !heading.closest(NAV_FOOTER) && !isLinked(heading);

function headerBeside(heading, form) {
  const header = heading.closest(HEADER);
  return header && !header.contains(form) ? header : null;
}

// Several headings in a header beside the form are a site menu when all are links, or when the form has a registration title of its own
// and they come with links or only name other pages. Any other header may be the title of the form.
function isMasthead(header, form, cache) {
  const titles = visibleTitles(header);
  return titles.length > 1 && (titles.every(isLinked) || (memo(cache, form, () => visibleTitles(form).some(registers)) &&
    (!!header.querySelector(`nav, ${LINKS}`) || titles.every((title) => negativeText(normalized(title.textContent))))));
}

// A block beside the form with a link to the registration advertises it instead of being its title. A site menu in the block does not count.
function advertises(heading, form, cache) {
  const header = headerBeside(heading, form);
  return [header, blockBeside(heading, form)].some((block) => block && memo(cache, block, () => [...block.querySelectorAll(LINKS)].some((link) =>
    registrationText(normalized(link.textContent)) && (block === header || !link.closest(NAV_FOOTER)) && !ineligibleReason(link))));
}

// The heading a form opens with, unless others of its rank make it the caption of a part.
function openingTitle(form) {
  const [first, ...others] = visibleTitles(form).filter((heading) => !heading.closest(NAV_FOOTER));
  const control = form.querySelector(CONTROLS);
  return first && !(control && precedes(control, first)) &&
    others.every((other) => headingRank(other) > headingRank(first)) ? [first] : [];
}

// A caption of the registrant's own data divides a registration instead of replacing its title.
const PART_CAPTION = /^(?:(?:your|account|basic|personal|user|member) )+(?:details|info(?:rmation)?|profile)$|^(?:お客様|会員|基本|個人|登録|アカウント)の?(?:情報|プロフィール)(?:の?ご?(?:入力|登録))?$/;
// A later heading of the same or a higher rank starts a part that this one does not cover, unless it only counts or divides the steps.
const isShadowedBy = (heading, other) => headingRank(other) <= headingRank(heading) && !isStepCaption(other) &&
  !(headingRank(other) === headingRank(heading) && heading.parentElement.contains(other) && PART_CAPTION.test(normalized(other.textContent)));

// The headings before or in the form, and those the page names it by. Any may speak against a registration, but only a title for one.
function scopedHeadings(form) {
  const mastheads = new Map(), offers = new Map();
  const leads = (heading) => {
    if (!precedes(heading, form)) return false;
    const header = headerBeside(heading, form);
    return !(header && memo(mastheads, header, () => isMasthead(header, form, mastheads)));
  };
  const named = (form.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => form.ownerDocument.getElementById(id))
    .filter((heading) => heading?.matches(HEADINGS) && !ineligibleReason(heading));
  const around = formHeadings(form, true).filter((heading) => (form.contains(heading) || leads(heading)) && !ineligibleReason(heading));
  const chain = [...around.filter((heading) => !form.contains(heading)), ...openingTitle(form)];
  const covers = (heading) => form.contains(heading) || (leads(heading) && !advertises(heading, form, offers) &&
    !chain.some((other) => precedes(heading, other) && isShadowedBy(heading, other)));
  const titles = [...formHeadings(form).filter((heading) => registers(heading) && !ineligibleReason(heading) && covers(heading)), ...named.filter(registers)];
  const texts = (list) => [...new Set(list.map((heading) => normalized(heading.textContent)).filter(Boolean))];
  return { headings: texts([...around, ...named]), positiveHeadings: texts(titles.filter((heading) => heading.matches(TITLES))) };
}

function formActions(form) {
  return [...form.querySelectorAll('button, input[type=submit], input[type=button], a')]
    .filter((control) => !ineligibleReason(control))
    .map((control) => ({ text: normalized(control.localName === 'input' ? control.value : control.textContent),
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
    if (container.querySelectorAll(CONTROLS).length !== 1) continue;
    let sibling = container.nextSibling;
    while (sibling && (sibling.nodeType === 8 || (sibling.nodeType === 3 && !sibling.textContent.trim()))) sibling = sibling.nextSibling;
    if (!sibling) continue;
    let text;
    if (sibling.nodeType === 3) text = sibling.textContent;
    else if (sibling.nodeType === 1 && !ineligibleReason(sibling) &&
      !sibling.matches('script, style, template, input, select, textarea, button, a') && !sibling.children.length) text = sibling.textContent;
    if (text && normalized(text)) hints.push(normalized(text));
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
  const title = normalized(doc.title);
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
      control.getAttribute('autocomplete'), labelTexts(control).map(normalized), reasons.get(control),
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
