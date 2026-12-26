// Whose data a control asks for, said by its labels, the groups around it and the heading over it.
import { allTexts, callTexts, ineligibleReason, isUnseen, labelledNames, shownTexts } from './analyzer-dom.ts';
import { CONTROLS, NECESSITY, PLACE, blockBeside, captionSubject, formHeadings, hasFields, headingRank, holdsOnly, isBrand, isDataField, isPartCaption, isRegistrationCaption, isStepCaption, joined, legends, memo,
  precedes, readPage, takesData } from './analyzer-headings.ts';
import type { CellPlace, FormCache, FormControl, HeadingRecord, OwnershipScan, OwnershipScope, PageRecord, PageText, TableRecord } from './analyzer-types.ts';

// Only annotations made up entirely of these format words are dropped; the script they ask for (カナ, ふりがな, 漢字) stays.
const NEED = '(?:必須|任意)';
const HYPHEN = 'ハイフン(?:なし|無し|不要)';
const FORMAT_NOTE = new RegExp(`^(?:${NEED}[・、,/]?)?(?:全角(カタカナ|カナ|フリガナ|ひらがな|ふりがな|かな|漢字)?|半角(?:英数字?|英字|数字)?(?:[・、,/]?${HYPHEN})?|${HYPHEN})` +
  `(?:で)?(?:入力|のみ)?(?:[・、,/]?${NEED})?$`);
const SCRIPTS: Record<string, string> = { カタカナ: '(カナ)', カナ: '(カナ)', フリガナ: '(カナ)', ひらがな: '(ふりがな)', ふりがな: '(ふりがな)', かな: '(ふりがな)', 漢字: '(漢字)' };
export function textKey(text: PageText): string {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    .replace(/[(\[【]([^()[\]【】]*)[)\]】]/g, (whole, note: string) => {
      const match = FORMAT_NOTE.exec(note.replace(/[*※]/g, ''));
      return match ? SCRIPTS[match[1]] || '' : whole;
    })
    .replace(NECESSITY, '')
    .replace(/[*＊※:：]/g, '');
}

// The choices of a select wrapped in its own label are not part of the label.
function labelText(node: Element): string {
  if (!node.querySelector('select, datalist')) return node.textContent!;
  const copy = node.cloneNode(true) as Element;
  for (const choices of copy.querySelectorAll('select, datalist')) choices.remove();
  return copy.textContent!;
}

// The labels of a control. A form has none, but calls its own controls by their names, such as one named `labels`.
const labelsOf = (el: Element): HTMLLabelElement[] => el.localName !== 'form' && typeof (el as FormControl).labels?.[Symbol.iterator] === 'function' ? [...(el as FormControl).labels!] : [];

export function labelTexts(el: Element, includePlaceholder = true): string[] {
  const out = labelsOf(el).map(labelText);
  const aria = el.getAttribute('aria-label');
  if (aria) out.push(aria);
  out.push(...labelledNames(el, labelText));
  const placeholder = el.getAttribute('placeholder');
  if (includePlaceholder && placeholder) out.push(placeholder);
  return out;
}

// A registration title never makes these the registrant's own.
const PARTY_NOUN = "(?:address(?:es)?|details|info(?:rmation)?|contact|name|first|last|e-?mail|phone|post(?:al| ?code)|country|zip|city)";
const JP_DESTINATION = '(?:緊急(?:時の?|の)?ご?連絡|配送|届け?|送[付り]|請求|勤務)先|受取人';
const JP_DATA = '(?:配送|請求)(?:情報|住所)';
const JP_KIN = '保護者|親権者|両親|家族|配偶者|子(?:供|ども|様|さ[まん])';
const JP_FOR = '様?(?:の方|用)?';
const JP_PARALLEL = '(?:配送情報|配送住所|請求情報|請求住所|電話番号|お?名前|氏名|メールアドレス)';
// Data that the title says is not needed is not asked for. A waiver of only a part of it (建物名のみ不要) still asks for the rest.
const JP_WAIVED = `(?!(?:情報|id|名)?(?:・${JP_PARALLEL})?(?:の?ご?(?:入力|登録|作成))?[はがの]?不要)`;
// An account that may be created, here, later or elsewhere, or need not be, is an offer. The clause about it must say so, and none may ask for it.
const JP_MAKE = '(?:作成|登録|追加|設定|発行|利用)';
const JP_APART = `別途、?ご?${JP_MAKE}`;
const JP_NOT = 'では?(?:(?:あり|ござい)ません|な)';
const JP_MUST = `必要(?:で[すごあ]|と|にな)|必須(?!${JP_NOT})`;
// That the registration itself has to be made may be said in more ways.
const JP_NEEDED = `(?:登録|作成|入力)(?:する|し|の)?[はが]?(?:${JP_MUST}|必要(?:が(?:(?:あり|ござい)ま(?!せん)|ある)|[)\\]】、。,.!?]|$)|な(?:ければ(?=[ない]|.{0,12}(?:ません|(?:でき|出来|使え)ない))|いと))`;
// That the account may be changed offers none.
const JP_EDIT = '(?:変更|編集|更新)';
const JP_OFFER = `(?<!${JP_EDIT}(?:する(?:こと|事)|して)?[がはも]?)(?:(?:でき|出来)(?!ません|な)|いただけ|頂け)|${JP_MAKE}(?:[・や]${JP_EDIT})?[はがも]?(?:でき|出来|不?可)|作れ|不要|任意|無料|対象外|必須${JP_NOT}|必要[はが]?(?:な[いし]|ありません)|[要い]り?ません|` +
  `${JP_APART}|(?:登録後(?!の)|マイページ[かでに])(?![^追作。]{0,24}${JP_EDIT})|こちら(?:から)?(?:[)\\]】]|$)`;
// A later clause asks for it when it opens with the registration itself, which is that of the account.
const JP_OFFERED = `(?![もは](?!(?:(?!${JP_APART})[^。.!はも]){0,40}(?:${JP_MUST}|(?<![のを員])${JP_NEEDED}|入力(?!は?(?:不要|任意))))(?![^)\\]】]{0,60}(?<=[、。,.!がは]|アカウントの?)(?<!別途、)ご?${JP_NEEDED})、?(?:(?!(?<=す|る|だ|い)が)[^、。,.!?;]){0,40}(?:${JP_OFFER}))`;
const JP_ALWAYS = new RegExp(`${JP_DESTINATION}|${JP_DATA}${JP_WAIVED}|(?:${JP_KIN})様?の?(?:ご?(?:連絡先|住所|(?:基本|個人|会員|登録|ユーザー?|アカウント|ログイン)?情報)|アカウント${JP_OFFERED}|(?:ログイン|ユーザー?)?(?:id|名(?![義札入簿]))|プロフィール|生年月日|(?:ログイン)?パスワード|暗証番号|ニックネーム|お?(?:氏名|名前|電話(?:番号)?)|メール(?:アドレス)?)${JP_WAIVED}|` +
  `(?:[([【/:]|[-–—])[おご]?(?:${JP_KIN})${JP_FOR}(?=[)\\]】]|$)`);
// Whose data a field asks for. These only count as a scope: a registration title may mention them for other reasons.
const OTHER_PARTY = new RegExp(`${JP_DESTINATION}|${JP_DATA}|${JP_KIN}`);
const PARTY = '(?:shipping|billing|delivery|recipient)';
const WARD = '(?:child(?:ren)?|guardian|spouse)';
const RELATIVE = `(?:(?:legal )?${WARD}|parent)`;
const ANYONE = `(?:${PARTY}|${RELATIVE})`;
const DETERMINERS = '(?:(?:an?|the|your|my|new|another) )*';
const SECRETS = '(?:(?:log|sign)[ -]?in|password|credential|dob|pin)s?';
const OWNED = `\\b${ANYONE}(?:['’]?s)? ${PARTY_NOUN}\\b|\\b${WARD}(?:['’]?s)? (?:profile|account|birth(?:day|date)?(?! cent)|date[ -]of[ -]birth|(?:full|legal|user|given|family|middle|nick) ?name|(?:user ?)?id|${SECRETS})\\b|\\bemergency[- ]contacts?\\b`;
// Stated ownership, which a registration title does not override: any possessive, or a party that ends it after a delimiter.
const OWNED_PHRASE = new RegExp(`${OWNED}|\\b${ANYONE}['’]s\\b|[-–—:(/] ?${ANYONE}s?(?: ?(?:and|or|&|/) ?${ANYONE}s?)?[ *]*(?:[()]|$)`);
// A possessive with what belongs to its owner, which speaks of someone else wherever a registration names it.
const OWNED_DATA = new RegExp(`\\b${ANYONE}(?:['’]s|s['’]) (?:[\\w-]+ )?(?:${PARTY_NOUN}|(?:account|profile|date|birth(?:day)?|(?:user|nick) ?name)s?|${SECRETS})\\b`);
const REGISTERING = /\b(?:regist(?:er|ration)|sign[ -]?up|enroll?(?:ment)?|create (?:[\w-]+ ){0,3}(?:account|profile))\b/;
// The name of a place for children, with or without a brand or a city before it, is no owner.
const PLACES = new RegExp(PLACE, 'g');
// A registration title may offer or waive these without asking for them, or say that a parent registers: `Register (Parent)`.
const PROMO = new RegExp(`\\b(?:free|no|without|save) (?:shipping|billing|delivery)(?: (?:info|information|details|address(?:es)?))?\\b|(?:\\(|\\bregister ?[-–—]) ?parents?\\b\\)?$`, 'g');
// In order: the caption's subject, what it registers, a trailing shipping/billing, a possessive or noun phrase, an owner named after of/for or a delimiter.
const PARTY_PHRASE = new RegExp(`^(?:(?:your|the) )?${ANYONE}\\b|^register ${DETERMINERS}${ANYONE}\\b|\\b${PARTY}[^a-z]*$|` +
  `${OWNED}|(?:\\b(?:of|for)\\b|[(\\[【/:]|[-–—])\\s*(?:(?:your|the|an?)\\s+)?${RELATIVE}(?:['’]?s)?\\b`);
const PARTY_ATTRIBUTE = new RegExp(`(?:^|[^a-z0-9])(?:${PARTY}|guardian|parent|spouse|emergency|(?:ship|bill|child)(?:[^a-z0-9]|to))`);

// A caption of nothing but relatives, a recipient, shipping or billing, which no description of an offer is.
const KIN = `(?:legal)?${ANYONE}s?(?:['’]s?)?|[おご]?(?:${JP_KIN})${JP_FOR}`;
const PARTY_ALONE = new RegExp(`^(?:your|the)?(?:${KIN})(?:(?:and|or|または|もしくは|及び|[/&・,、とか])(?:${KIN}))*$`);
const isAlone = (text: string): boolean => PARTY_ALONE.test(textKey(captionSubject(text)));
// Beside the heading of a benefit these name another, not an owner.
const BENEFIT = /^(?:(?:member|our|your) )?(?:rewards?|benefits?|perks|points|offers?|discounts?|returns)\b(?![ -]?codes?\b)|^(?:会員)?(?:特典|ポイント|割引|クーポン)(?!・?コード)/;
const isOffer = (text: string): boolean => /^(?:(?:shipping|billing|delivery)(?:and|or|[/&・,、])?)+$/.test(textKey(captionSubject(text)));

function namesOtherParty(text: string): boolean {
  const subject = captionSubject(text).replace(PLACES, '');
  return OTHER_PARTY.test(subject.replace(/ /g, '')) || PARTY_PHRASE.test(subject);
}
// A registration of someone else, in a heading, a page title or a submit button.
// A parent may register for themselves, so only what a registration is of or for counts, or the party that ends its caption.
const REGISTERS_PARTY = new RegExp(`^(?:register|enroll?|sign[ -]?up) ${DETERMINERS}(?!parent account)(?:${ANYONE}|emergency contact)\\b(?! portal)|` +
  `^${WARD} registration\\b|^create ${DETERMINERS}${WARD}(?:['’]?s)? account\\b|` +
  `^(?:regist(?:er|ration)|enroll?|sign[ -]?up|create ${DETERMINERS}(?:free )?account) (?:of|for) (?:(?:the )?${WARD}\\b(?!['’])|(?:(?:an?|your|my|new|another) )+${WARD}\\b)(?! (?:portal|care))|` +
  `^[おご]?(?:${JP_KIN}|${JP_DESTINATION})${JP_FOR}(?:情報)?[のを]?(?:(?:新規|会員)*登録|(?:新規|無料)*アカウント[のを]?(?:新規)?(?:登録|作成))(?![はが]?不要)`);
const ownsFields = (text: string): boolean => {
  const phrase = joined(text).replace(PLACES, ''), subject = captionSubject(phrase);
  return REGISTERS_PARTY.test(subject) || isAlone(subject) || JP_ALWAYS.test(phrase.replace(/ /g, '')) || OWNED_PHRASE.test(isRegistrationCaption(phrase) ? phrase.replace(PROMO, '') : phrase);
};
const SITE_NAME = new RegExp(` ?\\| ?| [-–—] (?=[^|–—:-]*(?<!\\b${ANYONE})['’]s (?!${PARTY_NOUN}\\b))`);
// A title from each of its parts on, for the name of a site before it. Only the start of a title is read, as each part repeats the rest.
const TITLE_LENGTH = 512;
export const tails = (text: string, delimiter: RegExp): string[] => text.slice(0, TITLE_LENGTH).split(delimiter).map((_, index, parts) => captionSubject(parts.slice(index).join(' - ')));
// The name of the site beside it says nothing, before or behind it.
export function registersOther(text: string): boolean {
  const title = joined(text).slice(0, TITLE_LENGTH).replace(PLACES, '');
  return (REGISTERING.test(title) && OWNED_DATA.test(title)) || title.split(SITE_NAME).flatMap((part) => tails(part, / ?: ?| [-–—/] /))
    .some((part) => REGISTERS_PARTY.test(part) || (isRegistrationCaption(part) && ownsFields(part)));
}
const statesOtherOwner = (text: string): boolean => registersOther(text) || ownsFields(text);
const titlesOtherParty = (text: string): boolean => statesOtherOwner(text) || (!isRegistrationCaption(text) && namesOtherParty(text));
const attributeOfOtherParty = (node: Element): boolean => ['name', 'id'].some((name) =>
  PARTY_ATTRIBUTE.test((node.getAttribute(name) || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()));

// The labels of a node, with what these and the elements that name it show and are called.
export const namesOf = (node: Element, includePlaceholder?: boolean): string[] => [...labelTexts(node, includePlaceholder), ...labelsOf(node).flatMap(allTexts), ...labelledNames(node, callTexts), ...labelledNames(node, shownTexts)];
// The names of the groups, regions and dialogs around the form that hold no other. What is around a group with another holds that too.
const GROUPS = 'fieldset, section, dialog, [role="group"], [role="region"], [role="dialog"], [role="alertdialog"]';
export function namesAround(form: HTMLFormElement, page: PageRecord): string[] {
  const names: string[] = [];
  for (let node = form.parentElement; node; node = node.parentElement) {
    const own = node.matches(GROUPS) ? namesOf(node, false) : [];
    if (!own.length) continue;
    if (!holdsOnly(node, form, page)) break;
    names.push(...own);
  }
  return names;
}
// Those of the groups in the form that hold data of it.
export const namesWithin = (form: HTMLFormElement): string[] => [...form.querySelectorAll(GROUPS)].flatMap((group) => {
  const own = namesOf(group, false);
  return own.length && ([...form.elements] as FormControl[]).some((control) => group.contains(control) && isDataField(control)) ? own : [];
});

// The headings that may cover fields of the form, last first, each with the block that holds its fields, or none when no heading is foreign.
// One of several top headings in a block may only advertise, so it must name whose data it is. One that does looks past controls that take no data
// for its fields, unless it says nothing else over a choice. A caption of a step or a part ends nothing but earlier fields.
function headingParts(form: HTMLFormElement): OwnershipScope {
  const cache: FormCache & { page: PageRecord } = { page: readPage(form.ownerDocument) };
  const headings = formHeadings(form, true, true, cache), textsOf = (heading: Element): string[] => memo(cache, 'texts', heading, () => allTexts(heading));
  const grouped = legends(form, cache.page).some(titlesOtherParty) || namesAround(form, cache.page).some(titlesOtherParty);
  if (grouped || !headings.some((heading) => textsOf(heading).some(titlesOtherParty))) return { cache, grouped, parts: [] };
  const titles = new Set(formHeadings(form, false, true, cache));
  const fields = ([...form.elements] as FormControl[]).filter(isDataField);
  // The ranks of the visible benefits in each block beside the form. A heading in no such block shares its own with none.
  const benefits = (heading: Element): Set<number> => memo(cache, 'benefits', blockBeside(heading, form) ?? heading, () => new Set<number>());
  for (const heading of headings) if (shownTexts(heading).some((text) => BENEFIT.test(captionSubject(joined(text)))) && !isUnseen(heading)) benefits(heading).add(headingRank(heading));
  const isPanel = (heading: Element): boolean => !form.contains(heading) && textsOf(heading).every(isOffer) && benefits(heading).has(headingRank(heading));
  const parts = headings.map((heading, index) => {
    const texts = textsOf(heading), owner = texts.some(statesOtherOwner);
    const holds = (node: Element): boolean => takesData(node, cache) || (form.contains(node) && hasFields(node, cache) && (!owner || (texts.some(isAlone) && [...node.querySelectorAll('select, [type=radio]')].some((control) => precedes(heading, control, cache) && !isUnseen(control)))));
    let block = ineligibleReason(heading) ? null : heading.parentElement;
    while (block && !holds(block)) block = block.parentElement;
    return block && { heading, block, rank: headingRank(heading), foreign: !isPanel(heading) && (owner || (titles.has(heading) && !isBrand(heading, form, cache) && texts.some(titlesOtherParty))),
      ends: !(isStepCaption(heading) || isPartCaption(heading)) || (index > 0 && fields.some((control) => precedes(headings[index - 1], control, cache) && precedes(control, heading, cache))) };
  });
  return { cache, parts: (parts.filter(Boolean) as HeadingRecord[]).reverse() };
}

// A heading covers what follows it, up to the end of the block that holds its fields or the next heading of its rank.
// `scan` keeps the headings of each form, and what the captions of its groups say, while the page is read once, so it must not outlive a write.
function underForeignHeading(el: FormControl, scan: OwnershipScan): boolean {
  const { form } = el;
  if (!form) return false;
  if (!scan.has(form)) scan.set(form, headingParts(form));
  const { cache, grouped, parts } = scan.get(form)!;
  if (grouped) return true;
  let least = Infinity;
  for (const { heading, block, rank, foreign, ends } of parts) {
    if (rank >= least || !precedes(heading, el, cache) || !block.contains(el)) continue;
    if (foreign) return true;
    if (ends) least = rank;
  }
  return false;
}

// Whether a row of a table is made of headers alone, which then title the columns below. One that nobody sees, or that holds fields itself, titles none.
const isHeaderRow = (line: HTMLTableRowElement): boolean => [...line.cells].every((cell) => cell.localName === 'th') && !line.querySelector(CONTROLS) && !ineligibleReason(line);

// Where the cells of a table stand, and its headers that span rows or title a column. No span leaves its group of rows, and one of zero reaches the end of it.
function readTable(table: HTMLTableElement | null): TableRecord {
  const places: TableRecord['places'] = new Map(), headers: TableRecord['headers'] = [], spans: TableRecord['spans'] = [], columns: TableRecord['columns'] = [];
  let group: ParentNode | null | undefined, taken: number[];
  [...table?.rows ?? []].forEach((line, row) => {
    if (line.parentNode !== group) [group, taken] = [line.parentNode, []];
    const head = (group as Element).localName === 'thead', titles = head || isHeaderRow(line);
    let start = 0;
    for (const cell of line.cells) {
      while (taken[start] > row) start += 1;
      const place: CellPlace = { cell, group, row, start, end: start + cell.colSpan, last: row + (cell.rowSpan || Infinity) };
      if (cell.rowSpan !== 1) for (let column = start; column < place.end; column += 1) taken[column] = place.last;
      start = place.end;
      places.set(cell, place);
      if (cell.localName !== 'th') continue;
      const scope = cell.getAttribute('scope') || '';
      headers.push(cell);
      if (/^col/i.test(scope) || (titles && !/^row/i.test(scope))) columns.push({ ...place, head });
      if (!head && cell.rowSpan !== 1) spans.push(place);
    }
  });
  return { places, headers, spans, columns: columns.reverse() };
}

// The last elements of a kind before a node that nothing of another kind divides.
function lastBefore(node: Element, kind: string): Element[] {
  const found: Element[] = [];
  for (let at = node.previousElementSibling; at && (at.localName === kind || !found.length); at = at.previousElementSibling) if (at.localName === kind) found.push(at);
  return found;
}

// The headers before a cell that say they are those of its row, over any field between. One that other headers follow covers all the fields up to the
// next like it, and one of a single field those up to the next header.
function rowHeaders(cell: Element): Element[] {
  const found: Element[] = [];
  let passed = false, single = false, leading = false;
  for (let at = cell.previousElementSibling; at; at = at.previousElementSibling) {
    const leads = at.nextElementSibling!.localName === 'th';
    if (at.localName !== 'th') {
      if (leading) break;
      single = passed;
    } else {
      if (/^row/i.test(at.getAttribute('scope')!) && (leads || !single)) found.push(at);
      passed = true;
      leading ||= leads;
    }
  }
  return found;
}

// The headers of a cell: the nearest before it in its row, those of the row, those that span rows down to it, and those it names or, without any, those of its columns. Of the headers
// between the rows only the last ones above it count, as they end what the earlier ones say.
function headersOf(cell: Element, scan: OwnershipScan): Element[] {
  const found = lastBefore(cell, 'th').concat(rowHeaders(cell), cell.localName === 'th' ? cell : []);
  const table = cell.closest('table'), { places, headers, spans, columns } = memo(scan, 'tables', table, () => readTable(table)), place = places.get(cell);
  if (!place) return found;
  const { group, row, start, end } = place, ids: string[] = cell.getAttribute('headers')?.match(/\S+/g) ?? [], named = headers.filter((header) => ids.includes(header.id));
  let least = 0;
  return found.concat(spans.filter((span) => span.group === group && span.row <= row && row < span.last && span.start < start).map((span) => span.cell),
    named.length ? named : columns.filter((column) => {
      if (column.row >= row || column.start >= end || start >= column.end || (!column.head && column.row < least - 1)) return false;
      if (!column.head) least = column.row;
      return true;
    }).map((column) => column.cell));
}

// The headers of a cell in a row, the terms before a description, the legend of a group or the caption of a table.
function captionsOf(node: Element, cell: Element, scan: OwnershipScan): Iterable<Element> {
  return node.localName === 'tr' ? headersOf(cell, scan) : node.localName === 'dd' ? lastBefore(node, 'dt') : node.querySelectorAll(':scope > legend, :scope > caption');
}

// True when a control, a group around it or the heading over it asks for the data of a recipient, payer or relative.
export function belongsToOtherParty(el: FormControl, scan: OwnershipScan = new Map()): boolean {
  if (attributeOfOtherParty(el) || namesOf(el).some(namesOtherParty)) return true;
  if (el.form && (attributeOfOtherParty(el.form) || namesOf(el.form, false).some(titlesOtherParty))) return true;
  for (let node = el.parentElement, inner: Element = el; node && node !== el.form; inner = node, node = node.parentElement) {
    if (namesOf(node, false).some(titlesOtherParty) || [...captionsOf(node, inner, scan)].some((caption) => memo(scan, 'captions', caption, () => allTexts(caption).some(titlesOtherParty)))) return true;
    if (node.localName === 'fieldset' && attributeOfOtherParty(node)) return true;
  }
  return underForeignHeading(el, scan);
}
