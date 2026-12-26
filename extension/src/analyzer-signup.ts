import { allTexts, hiddenReason, ineligibleReason, isConcealed, labelledNodes, normalized, shownTexts } from './analyzer-dom.ts';
import { CHANGE, CHANGES, CONTROLS, HEADINGS, JP_CHANGE, NAV_FOOTER, NECESSITY, NOTE, PART_CAPTION, RESTORE, advertises, applicableForm, captionSubject, formHeadings, imagesOf, isAside, isData, isField, isIdleNote, isLinked,
  isRegistrationAction, isStepCaption, isTitle, joined, lastingTitles, legends, memo, opens, precedes, readPage, registers, registrationText, withoutNecessity } from './analyzer-headings.ts';
import { labelTexts, namesAround, namesOf, namesWithin, registersOther, tails, textKey } from './analyzer-ownership.ts';
import { autocompleteTokens, controlIneligibleReason, isScoped, resolveRole } from './analyzer-roles.ts';
import { controlFits, hintConstraint } from './analyzer-values.ts';
import type { FormAction, FormCache, FormContext, FormControl, GenerationOptions, PageRecord, PasswordSignals, ScopedHeadings, SignupContext } from './analyzer-types.ts';

// The label of a password that exists already, by its key. One that was not used before, or is another than that, is new.
const CURRENT = /^(?:please,?)?(?:enter|type|confirm)?(?:your|the)?(?:current|old|existing|previous)password|^password[(-](?:current|old|existing)|^(?:現|今(?!後|回|すぐ|から)|旧|古い|変更前|前回?の|以前|これまで)(?:(?!新|ない|異な|違う|別の).)*?パスワード(?!とは?(?:異|違|別))|^パスワード[(-]?(?:現|旧|古い|変更前)/;
// `fresh` are the new passwords of the registrant, `marked` all of them. One for shipping or billing tells nothing about the form.
export function passwordSignals(form: HTMLFormElement): PasswordSignals {
  let current = false;
  const marked: FormControl[] = [];
  for (const el of form.elements as Iterable<FormControl>) {
    if (el.localName !== 'input' || el.type !== 'password') continue;
    const tokens = autocompleteTokens(el) || [];
    if (tokens.includes('current-password') || namesOf(el).some((text) => CURRENT.test(textKey(text).replace(/^[^\p{L}]+/u, '')))) current = true;
    else if (tokens.includes('new-password')) marked.push(el);
  }
  return { current, marked, fresh: marked.filter((el) => !isScoped(el)) };
}

const JP_PAY = '(?:支払[いう]|決済|購入手続き)';
const NEGATIVE = new RegExp('^(?:(?:log|sign)[ -]?in\\b(?! (?:details|info|credentials|id\\b)(?!.*\\b' + CHANGE + '))|(?:アカウント[にへ]の?)?(?:ログ|サイン)イン(?! ?(?:情報|id|用|パスワード)(?!.*(?:' + JP_CHANGE + ')))|' +
  '(?:reset|change|update|edit|recover|forgot(?:ten)?)(?: (?!password)[\\w-]+){0,3} (?:(?:password|credentials)\\b|(?:log|sign)[ -]?in (?:details|info|credentials|id\\b))|create (?:a |your )?new password\\b|password (?:reset|recovery|change)\\b|' +
  '(?:新しい|(?:メールアドレス|id)[・と/])?パスワード[のを]?(?:再[設発登作通取]|変更|リセット|お?忘れ(?!な|ず)|(?:復旧|回復|復元)(?!用))|新しいパスワード[のを](?:設定|入力|登録)|[おご]?' + JP_PAY + '|checkout\\b|payment\\b|pay now\\b|' +
  '(?:(?:your|my) )?account (?:settings|preferences|security|recovery)\\b|security settings\\b|(?:edit|update|manage|delete|recover)(?: (?:your|the|my))?(?: (?:user|member|personal|security|log[ -]?in|sign[ -]?in))? (?:account|profile|password|credentials|settings|log[ -]?in|sign[ -]?in)\\b|(?:アカウント|会員|メンバー|ユーザー?|プロフィール)(?:登録)?(?:情報|内容)?(?:の?設定|[のを]?(?:編集|変更|更新|削除|復旧(?!用)))|(?:アカウント|会員)の?退会|アカウント[のを]?(?:回復|復元)(?!用)|' + RESTORE + '\\b|' +
  'ご?(?:登録|お客様|個人)(?:情報|内容)[のを]?ご?(?:編集|変更|更新)|退会の?お?手続)');

const MARKS = '[-–—:/|・., *※、。!&]*';
const BADGE = new RegExp(`^${MARKS}(?:${NECESSITY.source}${MARKS})*`);
// The notes a caption opens with, before any word of its own.
const LEADING = new RegExp(`^${MARKS}(?:[([【][^)\\]】]*[)\\]】]?${MARKS})*`);
// The parts of such a note, and one that says of all its words that a registration does not need them. What else is free or not needed waives none.
const PARTS = / ?(?:[・,.、。:;/|(!&–—]|-(?!\w)) ?| (?=[^ -~]|-)/;
// One that says of another that it is necessary, or comes first, waives nothing, and neither does a login that spares the registration.
const WAIVED = /^(?!.*(?:して(?!いただ|頂|おく|い)|(?<!今)後|の上|すると|すれば|インで(?!す)|イン(?! ?(?:情報|id)).{0,80}(?:登録|作成)|\b(?:log|sign)[ -]?in\b.{0,80}\b(?:regist|sign[ -]?up)|\b(?:then|but)\b|(?<!not )(?:required|needed|necessary|mandatory)\b))(?:[^必]*(?:(?<!送料|会員登録)(?:不要|[な無]し)|手数料無料|必要で?[はが]?(?:(?:あり|ござい)ません|[な無][しい]))(?:です)?|(?:\w|[ -](?=\w))* not (?:required|needed|necessary))$/;
// What a text only waives, or the login data it sets up for a registration.
const HARMLESS = /\b(?:no|without) (?:[\w-]+ ){0,4}?(?:payments?|purchases?|check[ -]?out)\b|(?:(?<!新しい)パスワード|イン ?(?:情報|id))[のを]?設定/g;
// The parts of a text that ask for something: none that is waived, and no advice for later.
const asking = (parts: string[]): string[] => parts.filter((said) => said && !WAIVED.test(said) && !isIdleNote(said)).map((said) => said.replace(HARMLESS, ''));
const LOGIN = /(?:log|sign)[ -]?in\b|(?:ログ|サイン)イン/;
const NEEDED = /必須(?!では)|必要(?!な|事項|.{0,8}ません)|(?<!\b(?:not|\w+n['’]t) (?:\w+ )?)\b(?:required|needed|necessary|mandatory)\b/;
const DENIED = /ません|な[いし]|不要|無料|任意|\b(?:no|not|never|free|optional)\b/;
const EXISTING = /\b(?:if|already|existing|members?)\b|(?:会員|お持ち|済み)の?方/;
// By which means one may pay, which asks nobody to.
const MEANS = /(?:(?:支払い?|決済)方法|\bpayment (?:methods?|options?)) ?[:は](?![^。)\]】]{0,80}(?:必須|必要|required))[^。)\]】]*/g;
const PAYING = new RegExp(`${JP_PAY}|\\b(?:payment|check[ -]?out)\\b|^pay\\b`);
// To pay now or a sum, and a text that is nothing but the caption of a payment. What makes one easier is none.
const EASE = '(?:fast|quick|eas|smooth|simpl)';
const PAY_NOW = 'pay (?:now\\b|[$€£¥]?\\d)';
const PAYS = new RegExp(`^pay\\b|\\b${PAY_NOW}|${JP_PAY}[^。、]{0,12}発生(?:(?:し|致し|いたし)ます|する$)|^(?:[^はがも]*${JP_PAY}(?:の?お?手続き?|の?(?:方法|情報|ページ|画面)|の?(?:入力|登録|選択|完了|お願い)|ください|下さい|[へにを]|お?進[むみ]|する|(?:いた|致)?します|です)*|` +
  `(?:(?:proceed|continue|go) to )?(?:(?!(?:to|for|at|with|during|before|after|by|and|or|save|skip|${EASE}\\w*)\\b)[\\w-]+ ){0,3}(?:check[ -]?out|payment)(?: (?:details|info(?:rmation)?|method|page|step|(?:is )?due|now|today|first))*)[ .!]*$`);
// To check out by some means, to place an order or to complete a purchase, which only a button does. A title may tell of these.
const BUYS = new RegExp('^(?:(?:secure|express|guest) )?(?:check[ -]?out|payment) (?:[\\w-]+ )?(?:with|via|using|by)\\b|^(?:(?:place|submit|complete|confirm|finish|finali[sz]e) (?:(?:your|my|the|an?) )?(?:order|purchase)|(?:buy|order|purchase) now)\\b|' +
  '(?:注文|購入)(?:内容)?[のを]?(?:(?:確定|完了)(?:する|します)?|する|します|[にへ]進む)$|^(?:今すぐ)?ご?(?:注文|購入)$');
// That an account or its data is needed in order to pay demands no payment, and what is needed in order to log in no login.
const TO_PAY = new RegExp(`${JP_PAY}[^がはも]{0,6}(?:に|際|時).{0,60}(?:登録|イン|アカウント|メール)|\\b(?:account|registration|e-?mail|log[ -]?in)\\b.{0,12}(?:required|needed|necessary) (?:for|to|at|when)\\b`);
const TO_LOG_IN = /イン(?:に(?:は|必要|使)|時|の?際|する(?:に|際|時|とき|ため))|\b(?:log|sign)[ -]?in (?:e-?mail|address|password|id|name|credentials|details|info)/;
// Whether something said beside a registration takes it back: a payment, unless it says that there is none, or a login that everybody needs.
const demands = (said: string): boolean => (NEEDED.test(said) && (PAYING.test(said) ? !TO_PAY.test(said) : NEGATIVE.test(said) && LOGIN.test(said) && !EXISTING.test(said) && !TO_LOG_IN.test(said))) || (PAYS.test(said) && !DENIED.test(said));
// What a change is about, or when it is one, said before what the note tells of it. To delete or to leave is no such topic.
const TOPIC = new RegExp(`^(?:(?:to|if|when(?:ever)?|or|you (?:can|may))\\b.*|.*(?:は|場合|際|時|とき)|変更|編集|更新|(?:edit|updat|chang)\\w*)$`);
// Expects a caption without its step number. A badge, as `(Required)`, says nothing, and a bracketed word before the caption is one of its own. A note beside the first words only counts when it
// speaks of a change: with these words, by itself, or on the account or the data they name, or when it demands a payment or a login. A login before something else, as `log in to update`, is none.
// To ask politely is to ask, unless it is for later.
function negativeText(text: string): boolean {
  let demanded = false;
  const notes: string[] = [], before = isIdleNote(text) ? [] : [text.replace(/^登録後に?、? ?/, '')];
  const badged = ` ${text.replace(BADGE, '')}`, caption = badged.replace(NOTE, ''), start = LEADING.exec(badged)![0].length;
  const bare = (part: string): string => {
    const said = captionSubject(joined(part).replace(BADGE, ''));
    return isIdleNote(said) ? said : said.replace(/^please,? /, '');
  };
  const whole = badged.replace(NOTE, (_, inner: string | undefined, behind: string | undefined, at: number) => {
    const note = captionSubject((inner ?? behind)!.replace(MEANS, ''));
    // To set up login data is part of a registration, but not to set up an account.
    if (note === '設定') return note;
    const parts = note.split(PARTS).filter(Boolean), asked = asking(parts);
    // Advice for later takes nothing back that another part of the note asks for.
    if (isIdleNote(note) && !asked.some((said) => (NEGATIVE.test(bare(said)) || CHANGES.test(said)) && !(TOPIC.test(said) && CHANGES.test(said)))) return '';
    demanded ||= asked.some((said) => demands(bare(said)));
    const changes = CHANGES.test(note);
    if (changes) notes.push(note, ...parts.length > 1 ? asked : []);
    // A request is one wherever it stands, but not one to those who have an account.
    else if (at < start || /^please\b(?!.*\b(?:if|already)\b)/.test(note)) before.push(...asked.length < parts.length ? [] : [note], ...asked);
    return changes ? ` ${note} ` : '';
  });
  const part = bare(withoutNecessity(joined(caption)));
  return demanded || [whole, ...before, ...notes.filter((note) => !/^(?:(?:log|sign)[ -]?in (?:to|and|or)|(?:ログ|サイン)イン[し後])/.test(note))].some((said) => NEGATIVE.test(bare(said))) ||
    (notes.length > 0 && (PART_CAPTION.test(part) || /^(?:(?:your|my) )?(?:account|password|profile|アカウント|パスワード|プロフィール)$/.test(part)));
}

const setsPassword = (text: string): boolean => /^(?:choose|set(?: up)?|enter|save)(?: (?:a|your|my))? new password\b/.test(text);

const HEADER = 'header, [role="banner"]';
const visibleTitles = (node: Element): HTMLElement[] => [...node.querySelectorAll<HTMLElement>(HEADINGS)].filter((heading) => isTitle(heading) && !ineligibleReason(heading));

// The headings a form opens with, before its first field. Menus, asides, offers and step captions in the form do not open it.
const openingTitles = (form: HTMLFormElement, cache: FormCache): HTMLElement[] => memo(cache, 'opening', form, () => visibleTitles(form).filter((heading) => opens(heading, form, cache) &&
  !heading.closest(NAV_FOOTER) && !isStepCaption(heading) && !isAside(heading, form) && !(registers(heading) && advertises(heading, form, cache))));

// Several headings in a header beside the form are a site menu when all are links, or when the form has a registration title of its own
// and they only name other pages, or come with links and do not open with another purpose. Any other header may be the title of the form.
function isMasthead(header: Element, form: HTMLFormElement, cache: FormCache): boolean {
  const titles = visibleTitles(header);
  const names = titles.map((title) => allTexts(title).map(captionSubject).some(negativeText));
  return titles.length > 1 && (titles.every(isLinked) || (openingTitles(form, cache).some(registers) &&
    (!!header.querySelector(`nav, [role="navigation"]${names[0] ? '' : ', a, [role="link"]'}`) || names.every(Boolean))));
}

// What a login may lead to that is no registration, wherever the name says so.
const BEYOND = /\b(?:pay(?:ing|ments?)?\b|check[ -]?out|purchas|billing|settings|preferences|security|withdraw|new password|reset|recover|restore|forgot|(?:close|cancel|deactivate) .{0,80}account)|支払|決済|購入|レジ[にへ]|会計|精算|設定|退会|解約|新しいパスワード|再[設発]|リセット|忘れ(?!な|ず)|(?:復旧|回復|復元)(?!用)/;
// What a name or a button asks for, part by part. Only its start is read, as a caption is no longer.
const NAME_LENGTH = 512;
const askedBy = (text: string): string[] => asking(text.slice(0, NAME_LENGTH).replace(MEANS, '').split(/[)\]】[【]/).flatMap((part) => part.split(PARTS)));
// Each of the steps that such a part joins, as `sign up or change your password` does, and of the things in these.
const steps = (said: string): string[] => said.split(/\b(?:and|or|to|then|before|after)\b|または|して|後に|と/).map(captionSubject);
const things = (said: string): string[] => steps(said).flatMap((step) => step.split(/\b(?:for|with)\b|[-–—・/|,、&:(]/)).map(captionSubject);
// Whether such a thing is no registration: a login that everybody needs or that changes an account, a payment, or a change or recovery of one. A login by itself is none.
const leadsAway = (thing: string): boolean => demands(thing) || (negativeText(thing) && (!LOGIN.test(thing) || CHANGES.test(thing)));
// Whether the name of what is around a registration leads elsewhere, in whatever order it says so.
const leadsBeyond = (text: string): boolean => askedBy(text).some((said) => BEYOND.test(said) || things(said).some(leadsAway));
// What an account is for, up to a login, a payment or a demand that is joined to it, and settings that nothing is said to change.
const PURPOSE = new RegExp(`\\b((?:sign[ -]?up|register|create (?:[\\w-]+ ){0,3}account)(?: (?!(?:or|and|log|sign|to|for)\\b)[\\w'’-]+){0,3}) (?:to (?!(?:continue|make|complete|proceed)\\b|${PAY_NOW})|for ${EASE})(?:(?!(?:,|\\band|\\bor) (?:then )?(?:pay (?:now|\\W?\\d)|(?:make|complete|proceed|log|sign)\\b|[\\w ]{0,40}(?:required|needed)))[^.!?;:(/|–—])*|((?:登録|作成)(?:すると|すれば|いただくと)).*`, 'g');
const SETTINGS = new RegExp(`^(?!新しい|.*(?:${JP_CHANGE}|${CHANGE}|manag)).*(?:設定|settings|preferences|security)$`);
// Whether a title registers and asks for something else as well, in any order. Its notes speak for themselves.
function isCompound(text: string): boolean {
  const parts = askedBy(text.slice(0, NAME_LENGTH).replace(NOTE, ' ').replace(PURPOSE, '$1$2 ')), said = parts.flatMap(things);
  return said.some(isRegistrationAction) && (said.some((thing) => !SETTINGS.test(thing) && leadsAway(thing)) || parts.some(demands));
}
// Such a name may offer a login too, but nothing that changes an account, and no login that everybody needs. One that is not read to its end offers nothing.
const offersLogin = (text: string): boolean => text.length <= NAME_LENGTH && LOGIN.test(text) && !askedBy(text).some((said) => CHANGES.test(said) || demands(said));
// Whether a button that registers takes a payment as well.
const paysToo = (text: string): boolean => askedBy(text).flatMap(steps).some((step) => demands(step) || BUYS.test(step));
const spaceless = (text: string): string => captionSubject(text).replace(/ /g, '');

// The headings before or in the form, and those the page names it by. Any may speak against a registration, but only a title that is seen for one.
// `own` is all that the titles say, which one that names the block around the form says there again.
// `outer` are the names of what is around the form, such as a dialog to log in or sign up, which may offer more than it.
function scopedHeadings(form: HTMLFormElement, page: PageRecord): ScopedHeadings {
  const cache: FormCache = { page };
  // The fields a form is about may only stand behind it, and what stands before those can speak against it.
  const fields = ([...form.elements] as FormControl[]).filter(isField), start = fields.find(isData) ?? fields[0] ?? form;
  const before = (heading: Element): boolean => memo(cache, 'before', heading, () => precedes(heading, form, cache));
  const leads = (heading: Element): boolean => {
    if (!before(heading) && !precedes(heading, start, cache)) return false;
    const header = heading.closest(HEADER);
    return !(header && !header.contains(form) && memo(cache, 'masthead', header, () => isMasthead(header, form, cache)));
  };
  const named = labelledNodes(form).filter((node) => node.matches?.(HEADINGS) && !ineligibleReason(node));
  const around = formHeadings(form, true, true, cache).filter((heading) => (form.contains(heading) || leads(heading)) && !ineligibleReason(heading));
  const lasting = lastingTitles(around.filter((heading) => !form.contains(heading) && before(heading) && !(registers(heading) && isConcealed(heading))).concat(openingTitles(form, cache)), form);
  const titles = formHeadings(form, false, false, cache).filter((heading) => registers(heading) && !ineligibleReason(heading) &&
    lasting.has(heading) && !advertises(heading, form, cache));
  const positive = titles.concat(named.filter((heading) => registers(heading) && !isConcealed(heading)));
  const texts = (names: string[]): string[] => [...new Set(names.map(normalized).filter(Boolean))];
  return { headings: texts([...around.concat(named).flatMap(allTexts), ...legends(form, page, true), ...namesOf(form, false), ...namesWithin(form)]),
    outer: texts(namesAround(form, page)), positiveHeadings: texts(positive.map((heading) => heading.textContent!)), own: new Set(positive.flatMap((heading) => [heading.textContent!, ...allTexts(heading)]).map(spaceless)) };
}

// The buttons of the form, wherever they stand, and the links in it, each with every name of it. `submits` tells those that send the form.
function formActions(form: HTMLFormElement, page: PageRecord): FormAction[] {
  return ([...form.elements, ...imagesOf(form, page), ...form.querySelectorAll('a')] as FormControl[])
    .filter((control) => control.matches('button, input[type=submit], input[type=button], input[type=image], a') && !ineligibleReason(control))
    .map((control) => ({ control, texts: allTexts(control), link: control.localName === 'a', submits: !!control.form && /^(?:submit|image)$/.test(control.type) }));
}

// The path of an address that the form or a button of it sends to. form.action would be the control in a form containing <input name="action">.
function actionPath(doc: Document, action: string | null): string {
  try { return new URL(action || doc.location.href, doc.baseURI).pathname; } catch { return ''; }
}

function confirmationPassword(control: FormControl): boolean {
  return labelTexts(control).some((text) => /(?:確認|再入力|confirm|repeat)/i.test(text)) ||
    /(?:^|[_\[.-])(?:password[_-]?)?(?:confirmation|confirm|repeat)(?:\]|$|[_-])/i.test(control.name) ||
    /password[_-](?:confirmation|confirm|repeat)/i.test(control.name);
}

function adjacentHint(control: FormControl): string {
  const hints: string[] = [];
  let container = control.parentElement;
  for (let depth = 0; depth < 2 && container && container !== control.form; depth++, container = container.parentElement) {
    if (container.querySelectorAll(CONTROLS).length !== 1) continue;
    let sibling = container.nextSibling;
    while (sibling && (sibling.nodeType === 8 || (sibling.nodeType === 3 && !sibling.textContent!.trim()))) sibling = sibling.nextSibling;
    if (!sibling) continue;
    const text = normalized(sibling.nodeType === 3 || (sibling.nodeType === 1 && !ineligibleReason(sibling as Element) &&
      !(sibling as Element).matches('script, style, template, input, select, textarea, button, a') && !(sibling as Element).children.length) ? sibling.textContent : '');
    if (text) hints.push(text);
  }
  return hints.length === 1 ? hints[0] : '';
}

function formContext(form: HTMLFormElement, forms: HTMLFormElement[], doc: Document, page: PageRecord): FormContext {
  const signals = passwordSignals(form);
  const controls = ([...form.elements] as FormControl[]).filter((control) => ['input', 'select', 'textarea'].includes(control.localName));
  const reasons = new Map(controls.map((control) => [control, controlIneligibleReason(control)]));
  const visible = controls.filter((control) => !reasons.get(control));
  const usernames = visible.filter((control) => controlFits(control, 'username') && resolveRole(control).role === 'username');
  const emails = visible.filter((control) => control.type === 'email' || autocompleteTokens(control)?.includes('email') ||
    resolveRole(control).emailLabel);
  const identityRoles = visible.map((control) => resolveRole(control).role);
  const identity = usernames.length > 0 || emails.length > 0 || identityRoles.includes('fullName') ||
    (identityRoles.includes('family') && identityRoles.includes('given'));
  const { headings, outer, positiveHeadings, own } = scopedHeadings(form, page);
  const evidence = formActions(form, page), submitters = evidence.filter((action) => action.submits);
  // A button that nobody sees registers nothing, but may speak against it.
  const seen = evidence.filter((action) => !isConcealed(action.control)).map((action) => ({ ...action, texts: shownTexts(action.control) }));
  const title = normalized(doc.title), pageSubject = captionSubject(title), unique = forms.length === 1;
  const pathname = doc.location.pathname;
  const paths = [form.getAttribute('action'), ...submitters.flatMap(({ control }) => control.getAttribute('formaction') ?? [])]
    .map((action) => actionPath(doc, action));
  const registerAction = seen.some((action) => !action.link && action.texts.some(isRegistrationAction));
  const nextAction = seen.some(({ link, texts }) => texts.some((text) => (!link || text === '次へ進む') && /^(?:次へ(?:進む)?|next|continue|認証コードを(?:送る|送信))$/.test(text)));
  const registrationHeading = positiveHeadings.length > 0;
  const purposes = headings.map(captionSubject);
  const registrationTitle = registrationText(pageSubject) && !/\b(?:log|sign)[ -]?in\b|(?:ログ|サイン)イン/.test(title);
  // The first part of the page title that says what the page is for, with what a colon adds to it. Of several forms it may be about any, and
  // of a titled form that registers it may be the name of the site.
  const titlePurpose = (unique && [pageSubject, ...title.split(/ ?\| ?| [-–—/] /).flatMap((part) => tails(part, / ?: ?/))]
    .find((text) => registrationText(text) || negativeText(text) || setsPassword(text))) || '';
  const submitted = submitters.flatMap((action) => action.texts).map(captionSubject);
  // What else a form offers does not speak against it when its submit button registers.
  const registersHere = seen.some((action) => action.submits && action.texts.map(captionSubject).some(isRegistrationAction));
  // The page may be about more than the form, as may a step that sets a password, and what is around the form may offer a login too.
  const registersBoth = registrationHeading && registersHere, around = outer.map(captionSubject);
  const payment = controls.some((control) => !hiddenReason(control) && autocompleteTokens(control)?.some((token) => token.startsWith('cc-')));
  const negative = signals.current || purposes.some((text) => negativeText(text) || isCompound(text)) ||
    (registersHere ? submitters : evidence).some(({ link, texts }) => texts.map(captionSubject).some((text) => negativeText(text) || (!link && paysToo(text)))) ||
    [title, ...evidence.flatMap((action) => action.link ? [] : action.texts)].some(registersOther) || payment ||
    around.some((text) => setsPassword(text) || isCompound(text) || (!own.has(spaceless(text)) && leadsBeyond(text)) || (negativeText(text) && !(registersBoth && offersLogin(text)))) ||
    (([titlePurpose, ...purposes, ...submitted].some(setsPassword) || negativeText(titlePurpose)) && !registersBoth) ||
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
  const generationOptions: GenerationOptions = {};
  if (usernames.length === 1 && hints.some((hint) => hint.control === usernames[0] && hint.constraint?.kind === 'username')) generationOptions.usernameSeparator = '_';
  const key = JSON.stringify({ title, pathname, paths, headings, outer, positiveHeadings, actions: evidence.map(({ link, texts }) => [link, texts]),
    explicit: signals.fresh.length > 0,
    controls: controls.map((control, index) => [control.localName, control.type, control.id, control.name,
      control.getAttribute('autocomplete'), labelTexts(control).map(normalized), reasons.get(control),
      control.type === 'password' || resolveRole(control).role === 'birthday' ? [control.getAttribute('minlength'), control.getAttribute('maxlength'), control.getAttribute('pattern'), control.getAttribute('passwordrules')] : null,
      hints[index].text]), generationOptions });
  return { form, negative, candidate: !negative && (signals.fresh.length > 0 || semantic),
    passwordControls, passwordSource: signals.fresh.length ? 'autocomplete' : 'signup-context', hints,
    formEvidenceKey: key, generationOptions: Object.freeze(generationOptions) };
}

export function signupContext(doc: Document): SignupContext {
  const forms = [...doc.forms].filter(applicableForm);
  const page = doc.forms.length > 1 ? readPage(doc) : {};
  const contexts = forms.map((form) => formContext(form, forms, doc, page));
  const candidates = contexts.filter((context) => context.candidate);
  if (candidates.length > 1) return { ok: false, reason: 'ambiguous-forms' };
  if (!candidates.length) return { ok: false, reason: contexts.some((context) => passwordSignals(context.form).current) ? 'login-form' : 'no-signup-form' };
  return { ok: true, ...candidates[0] };
}
