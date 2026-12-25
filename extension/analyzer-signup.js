import { CONTROLS, HEADINGS, NAV_FOOTER, advertises, callTexts, captionSubject, formHeadings, headingRank, hiddenReason, imagesOf, ineligibleReason, isAside, isLinked,
  isRegistrationAction, isSearch, isStepCaption, isTitle, lastingTitles, memo, normalized, opens, precedes, readPage, registers, registrationText } from './analyzer-headings.js';
import { autocompleteTokens, controlIneligibleReason, isScoped, labelTexts, registersOther, resolveRole, textKey } from './analyzer-roles.js';
import { controlFits, hintConstraint } from './analyzer-values.js';

// `fresh` are the new passwords of the registrant, `marked` all of them. One for shipping or billing tells nothing about the form.
export function passwordSignals(form) {
  let current = false;
  const marked = [];
  for (const el of form.elements) {
    if (el.localName !== 'input' || el.type !== 'password') continue;
    const tokens = autocompleteTokens(el) || [];
    if (tokens.includes('current-password') || labelTexts(el).some((text) => ['currentpassword', '現在のパスワード'].includes(textKey(text)))) current = true;
    else if (tokens.includes('new-password')) marked.push(el);
  }
  return { current, marked, fresh: marked.filter((el) => !isScoped(el)) };
}

// Expects a caption without its step number. Japanese words of a name in several parts are joined without the spaces between them.
function negativeText(text) {
  return /^(?:(?:log|sign)[ -]?in\b(?! (?:details|info(?:rmation)?|credentials|id)\b(?!.*\b(?:reset|chang|updat|edit|recover|forgot|delet)))|ログイン(?! ?(?:情報|id|用|パスワード)(?!.*(?:変更|編集|更新|再設定|再発行|再登録|リセット|忘れ|削除|解除|退会)))|(?:reset|change|update|recover|forgot(?:ten)?)(?: (?!password)\w+){0,3} password\b|create (?:a |your )?new password\b|password (?:reset|recovery|change)\b|(?:新しい)?パスワード[のを]?(?:再設定|再発行|再登録|変更|リセット)|新しいパスワード[のを](?:設定|入力|登録)|お?支払[いう]|決済|購入手続き|checkout\b|payment\b|pay now\b|account (?:settings|preferences|security)\b|(?:edit|update|manage|delete)(?: (?:your|my))? (?:account|profile)\b|(?:アカウント|会員|メンバー|ユーザー?|プロフィール)(?:登録)?(?:情報|内容)?の?(?:設定|編集|変更|更新|削除)|ご?(?:登録|お客様|個人)(?:情報|内容)の?ご?(?:編集|変更|更新)|退会の?お?手続)/.test(text.replace(/([ぁ-ヿ一-鿿]) (?=[ぁ-ヿ一-鿿])/g, '$1'));
}

const setsPassword = (text) => /^(?:choose|set(?: up)?|enter|save)(?: (?:a|your|my))? new password\b/.test(text);

// A form that only searches the site is none of those that the page may be about.
function applicableForm(form) {
  return !ineligibleReason(form) && [...form.elements].some((control) =>
    ['text', 'email', 'password', 'tel'].includes(control.type) && !isSearch(control) && !ineligibleReason(control));
}

const HEADER = 'header, [role="banner"]';
const visibleTitles = (node) => [...node.querySelectorAll(HEADINGS)].filter((heading) => isTitle(heading) && !ineligibleReason(heading));

// The headings a form opens with, before its first field. Menus, asides, offers and step captions in the form do not open it.
const openingTitles = (form, cache) => memo(cache, 'opening', form, () => visibleTitles(form).filter((heading) => opens(heading, form, cache) &&
  !heading.closest(NAV_FOOTER) && !isStepCaption(heading) && !isAside(heading, form) && !(registers(heading) && advertises(heading, form, cache))));

// Several headings in a header beside the form are a site menu when all are links, or when the form has a registration title of its own
// and they only name other pages, or come with links and do not open with another purpose. Any other header may be the title of the form.
function isMasthead(header, form, cache) {
  const titles = visibleTitles(header);
  const names = titles.map((title) => negativeText(captionSubject(title.textContent)));
  return titles.length > 1 && (titles.every(isLinked) || (openingTitles(form, cache).some(registers) &&
    (!!header.querySelector(`nav, [role="navigation"]${names[0] ? '' : ', a, [role="link"]'}`) || names.every(Boolean))));
}

// The legends of the groups in the form, and of those around it or a control of it elsewhere, unless such a group has another form.
function groupLegends(form, page) {
  const groups = new Set(form.querySelectorAll('fieldset'));
  for (const start of [form, ...[...form.elements].filter((control) => !form.contains(control) && !ineligibleReason(control))]) {
    for (let group = start.closest('fieldset'); group && !groups.has(group); group = group.parentElement.closest('fieldset')) {
      if (memo(page, 'grouped', group, () => [...group.querySelectorAll('form')].filter(applicableForm)).every((other) => other === form)) groups.add(group);
    }
  }
  return [...groups].map((group) => group.querySelector(':scope > legend')).filter((legend) => legend && !ineligibleReason(legend));
}

// The headings before or in the form, and those the page names it by. Any may speak against a registration, but only a title for one.
function scopedHeadings(form, page) {
  const cache = { page };
  const leads = (heading) => {
    if (!precedes(heading, form, cache)) return false;
    const header = heading.closest(HEADER);
    return !(header && !header.contains(form) && memo(cache, 'masthead', header, () => isMasthead(header, form, cache)));
  };
  const named = (form.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => form.ownerDocument.getElementById(id))
    .filter((heading) => heading?.matches(HEADINGS) && !ineligibleReason(heading));
  const around = formHeadings(form, true, true, cache).filter((heading) => (form.contains(heading) || leads(heading)) && !ineligibleReason(heading));
  const lasting = lastingTitles([...around.filter((heading) => !form.contains(heading)), ...openingTitles(form, cache)], form);
  const titles = formHeadings(form, false, false, cache).filter((heading) => registers(heading) && !ineligibleReason(heading) &&
    lasting.has(heading) && !advertises(heading, form, cache));
  const texts = (list, names = []) => [...new Set([...list.map((heading) => heading.textContent), ...names].map(normalized).filter(Boolean))];
  return { headings: texts([...around, ...named, ...groupLegends(form, page)], labelTexts(form, false)), positiveHeadings: texts([...titles, ...named.filter(registers)]) };
}

// The buttons of the form, wherever they stand, and the links in it, each with every name of it. `submits` tells those that send the form.
function formActions(form, page) {
  return [...form.elements, ...imagesOf(form, page), ...form.querySelectorAll('a')]
    .filter((control) => control.matches('button, input[type=submit], input[type=button], input[type=image], a') && !ineligibleReason(control))
    .map((control) => ({ control, texts: callTexts(control), link: control.localName === 'a', submits: !!control.form && /^(?:submit|image)$/.test(control.type) }));
}

// The path of an address that the form or a button of it sends to. form.action would be the control in a form containing <input name="action">.
function actionPath(doc, action) {
  try { return new URL(action || doc.location.href, doc.baseURI).pathname; } catch { return ''; }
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

function formContext(form, forms, doc, page) {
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
  const { headings, positiveHeadings } = scopedHeadings(form, page);
  const evidence = formActions(form, page), submitters = evidence.filter((action) => action.submits);
  const actions = evidence.flatMap((action) => action.texts);
  const registrationActions = evidence.filter((action) => !action.link).flatMap((action) => action.texts);
  const continuationActions = evidence.flatMap(({ link, texts }) => texts.filter((text) => !link || text === '次へ進む'));
  const title = normalized(doc.title), pageSubject = captionSubject(title), unique = forms.length === 1;
  const pathname = doc.location.pathname;
  const paths = [form.getAttribute('action'), ...submitters.map(({ control }) => control.getAttribute('formaction')).filter((action) => action !== null)]
    .map((action) => actionPath(doc, action));
  const registerAction = registrationActions.some(isRegistrationAction);
  const nextAction = continuationActions.some((text) => /^(?:次へ(?:進む)?|next|continue|認証コードを(?:送る|送信))$/.test(text));
  const registrationHeading = positiveHeadings.length > 0;
  const purposes = headings.map(captionSubject);
  const registrationTitle = registrationText(pageSubject) && !/(?:\blog[ -]?in\b|\bsign[ -]?in\b|ログイン)/.test(title);
  // The first part of the page title that says what the page is for. Of several forms it may be about any, and of a titled form that registers
  // it may be the name of the site.
  const titlePurpose = (unique && [pageSubject, ...title.split(/ ?[|:] ?| [-–—/] /).map(captionSubject)]
    .find((text) => registrationText(text) || negativeText(text) || setsPassword(text))) || '';
  const submitted = submitters.flatMap((action) => action.texts).map(captionSubject);
  // What else a form offers does not speak against it when its submit button registers.
  const registersHere = submitted.some(isRegistrationAction);
  const credentialSetup = [...purposes, ...submitted, titlePurpose].some(setsPassword);
  const payment = controls.some((control) => !hiddenReason(control) && autocompleteTokens(control)?.some((token) => token.startsWith('cc-')));
  const negative = signals.current || purposes.some(negativeText) || (registersHere ? submitted : actions.map(captionSubject)).some(negativeText) ||
    [title, ...registrationActions].some(registersOther) || payment ||
    ((credentialSetup || negativeText(titlePurpose)) && !(registrationHeading && registersHere)) ||
    paths.some((path) => /(?:^|\/)(?:log[_-]?in|sign[_-]?in|checkout|payments?|reset[_-]?password|password[_-]?reset)(?:[/.]|$)|\/passwords?\/(?:reset|change)(?:[/.]|$)/i.test(path));
  const passwords = controls.filter((control) => control.type === 'password');
  const paired = passwords.length === 2 && !confirmationPassword(passwords[0]) && confirmationPassword(passwords[1]);
  const semantic = identity && ((registrationHeading || (unique && registrationTitle)) && (registerAction || nextAction) ||
    (unique && /(?:^|\/)sign[_-]?up(?:\/|$)/i.test(pathname) && usernames.length === 1 && emails.length === 2 && paired && registerAction));
  const inferred = !signals.fresh.length && semantic && (passwords.length === 1 || paired);
  const passwordControls = signals.fresh.length ? signals.marked : inferred ? passwords : [];
  const hints = controls.map((control) => {
    const role = usernames.includes(control) ? 'username' : control.type === 'password' ? 'newPassword' : null;
    const text = role ? adjacentHint(control) : '';
    return { control, text, constraint: hintConstraint(text, role) };
  });
  const generationOptions = {};
  if (usernames.length === 1 && hints.some((hint) => hint.control === usernames[0] && hint.constraint?.kind === 'username')) generationOptions.usernameSeparator = '_';
  const key = JSON.stringify({ title, pathname, paths, headings, positiveHeadings, actions, registrationActions, continuationActions,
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
  const page = doc.forms.length > 1 ? readPage(doc) : {};
  const contexts = forms.map((form) => formContext(form, forms, doc, page));
  const candidates = contexts.filter((context) => context.candidate);
  if (candidates.length > 1) return { ok: false, reason: 'ambiguous-forms' };
  if (!candidates.length) return { ok: false, reason: contexts.some((context) => passwordSignals(context.form).current) ? 'login-form' : 'no-signup-form' };
  return { ok: true, ...candidates[0] };
}
