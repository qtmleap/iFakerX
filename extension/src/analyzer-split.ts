import { labelTexts, textKey } from './analyzer-ownership.ts';
import { autocompleteTokens, hiddenReason } from './analyzer-roles.ts';
import type { AnalyzedField, DatePart, DatePartGuess, FieldRole, FieldWithText, FormControl, FormText, PageText, PhonePart, PlanItem, SplitGroup, SplitInspector, SplitPart, TextChunk } from './analyzer-types.ts';

// Detects one value spread over consecutive controls: a 3+4 postal code, or a birthday as year, month and day.
// A group is only reported when every control has its own unambiguous part; anything unclear is left alone.
const SILENT = ['script', 'style', 'template', 'noscript', 'button', 'datalist', 'option', 'optgroup', 'svg'];
const BUTTON_TYPES = ['hidden', 'submit', 'button', 'reset', 'image'];
// Whose value it is. Enclosing groups and headings are only checked for this, as their other words describe the whole page.
const OTHER_OWNER = /配送|配達|届け|送付|送り先|請求先|子供|子ども|こども|子様|子さま|お子|家族|配偶|パートナー|ペット|保護者|代理|緊急|勤務|会社|有効期|delivery|shipping|billing|expir|company|child|spouse|partner|guardian|recipient/;
// Which date it is. Only the text right at a control says that.
const OTHER_DATE = /予約|希望|来店|有効|契約|入社|入会|卒業|昭和|平成|令和|大正|明治|元号|和暦|reservation|appointment/;
// Short words that only count at the start of a name part, such as in work_zip or workzip but not in network.
const FOREIGN_WORD = /(?:^|-)(?:kids?|parents?|family|work|office|cards?)(?:zip|postal|\d*(?:-|$))/;
const HEADING = 'h1, h2, h3, h4, h5, h6, [role=heading]';

const BIRTH = '(?:(?:ご|お)?(?:生年月日|誕生日)|birthday|birthdate|dateofbirth|dob)';
const PART_WORDS: Record<DatePart, string> = {
  year: '(?:西暦|(?:西暦|生まれ|誕生|生)?年|(?:birth)?year|yearofbirth|yyyy)',
  month: '(?:(?:生まれ|誕生|生)?月|(?:birth)?month|monthofbirth|mm)',
  day: '(?:日|day|dayofbirth|dd)',
};
const DATE_PARTS = Object.keys(PART_WORDS) as DatePart[];
const PART_TEXT = DATE_PARTS.map((part): [DatePart, RegExp] => [part, new RegExp(`^(?:${BIRTH})?[(]?${PART_WORDS[part]}[)]?$`)]);
const PART_TOKENS: [DatePart, RegExp][] = [['year', /^(?:birth|dob|bday|b)?(?:year|yyyy|yy|y)$|^1i$/], ['month', /^(?:birth|dob|bday|b)?(?:month|mm|m)$|^2i$/],
  ['day', /^(?:birth|dob|bday|b)?(?:day|dd|d)$|^3i$/]];
const BIRTH_TEXT = new RegExp(`^${BIRTH}(?:[(]西暦[)])?(?:年月日)?$`);
const BIRTH_TOKEN = /^(?:birth|dob|bday)/;
const BIRTH_NOTE = /^(?:[(]?西暦[)]?|[(].*[)]|※.*|例.*|半角.*)$/;
const BIRTH_MENTION = /^(?:ご|お)?(?:生|誕)|birth|dob/;
const GENERIC_NAMES = ['birthday', 'bday', 'birthdate', 'date'];
const DATE_SEPARATOR = /^[-/.]$/;
// What a list shows while nothing is chosen, besides dashes and part names. Any other first option is an answer.
const BLANK_CHOICE = /^(?:yy|[年月日]?を?(?:(?:ご|未)?選択|お選び)(?:して)?(?:(?:くだ|下)さい)?|(?:please)?(?:select|choose)(?:a|your)?(?:year|month|day)?)?$/;

const POSTAL_WORD = '(?:郵便番号|〒|postalcode|postcode|zipcode|zip)';
const POSTAL_TEXT = new RegExp(`^${POSTAL_WORD}`);
const POSTAL_LABEL = new RegExp(`^${POSTAL_WORD}*[(]?の?(?:[前上後下]?(?:半|[34]桁)|[12]|[-ー−‐–―])?[)]?$`);
const POSTAL_NOTE = /^(?:[(].*[)]|※.*|例.*|半角.*)$/;
const POSTAL_STEM = /(?:^|-)(?:zip|postal|postcode|post-code|yuu?bin)(?:-?code)?(?:-?(?:no|num|number|bangou?))?[023]?$/;
const POSTAL_SUFFIXES = [['1', '2'], ['0', '1'], ['a', 'b'], ['first', 'last'], ['first', 'second']];
// A control this long can hold a whole postal code, so numbered names may mean two addresses.
const WHOLE_POSTAL_LENGTH = 7;

const PHONE_WORD = '(?:お?電話(?:番号)?|携帯(?:番号)?|telephone(?:number)?|phone(?:number)?|mobile(?:number)?|tel)';
const PHONE_TEXT = new RegExp(`^${PHONE_WORD}`);
const PHONE_LABEL = new RegExp(`^${PHONE_WORD}*[(]?の?(?:[前中後]?[34]桁|[123]|[-ー−‐–―])?[)]?$`);
const PHONE_STEM = /(?:^|-)(?:tel|telephone|phone|mobile|keitai|denwa)(?:-?(?:no|num|number|bangou?))?$/;
const PHONE_SUFFIXES = [['1', '2', '3'], ['0', '1', '2'], ['a', 'b', 'c'], ['first', 'second', 'third']];
const PHONE_PARTS: [PhonePart, number][] = [['area', 3], ['exchange', 4], ['line', 4]];
// A box declared this long holds the whole number, whatever follows it.
const WHOLE_LENGTH = { postal: WHOLE_POSTAL_LENGTH, tel: 10 };
const BOX_SEPARATOR = /^[-ー−‐–—―/.()~]+$/;

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const PART_RANGE: Record<DatePart, [number, number]> = { year: [1900, 2099], month: [1, 12], day: [1, 31] };

const isField = (el: FormControl): boolean => ['select', 'textarea'].includes(el.localName) || (el.localName === 'input' && !BUTTON_TYPES.includes(el.type));
const identifier = (value: PageText): string => String(value || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const identifiers = (el: Element): string[] => [el.getAttribute('name'), el.id].map(identifier).filter(Boolean);
const isOtherOwner = (text: PageText): boolean => OTHER_OWNER.test(textKey(text)) || FOREIGN_WORD.test(identifier(text));
const isForeign = (text: PageText): boolean => isOtherOwner(text) || OTHER_DATE.test(textKey(text));
const shown = (chunks: TextChunk[]): TextChunk[] => chunks.filter(({ parent }) => !hiddenReason(parent));
const shownKeys = (chunks: TextChunk[]): string[] => shown(chunks).map(({ key }) => key);

// The fields of the form in document order, each with the text between it and the previous field.
function fieldsWithText(form: HTMLFormElement): FormText {
  const walker = form.ownerDocument.createTreeWalker(form, 5, { acceptNode: (node) =>
    SILENT.includes((node as Element).localName) || (node.parentNode as Element).localName === 'textarea' ? 2 : 1 });
  const fields: FieldWithText[] = [];
  let before: TextChunk[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === 3) {
      const key = textKey((node as Text).data);
      if (key) before.push({ key, foreign: isForeign((node as Text).data), heading: (node.parentNode as HTMLElement).closest(HEADING), parent: node.parentNode as HTMLElement });
    } else if (isField(node as FormControl) && (node as FormControl).form === form) {
      fields.push({ el: node as FormControl, before });
      before = [];
    }
  }
  return { fields, trailing: before };
}

function explicitToken(el: Element): string | undefined {
  const field = autocompleteTokens(el)?.at(-1);
  return field === 'on' || field === 'off' ? undefined : field;
}

// The nearest text before a group that is more than a remark about the format. Remarks still tell whose value it is.
function captionOf(chunks: TextChunk[], note: RegExp): { caption: string; foreign: boolean } {
  const index = chunks.findLastIndex(({ key }) => !note.test(key));
  return { caption: chunks[index]?.key ?? '', foreign: chunks.slice(Math.max(index, 0)).some((chunk) => chunk.foreign) };
}

// True when a control, a group around it inside the form or a heading over it is about someone or something else.
function foreignControls(members: FieldWithText[]): boolean {
  return shown(members[0].before).some(({ heading }) => isOtherOwner(heading?.textContent)) || members.some(({ el }) => {
    const around: PageText[] = [];
    for (let node = el.parentElement; node && node !== el.form; node = node.parentElement) {
      around.push(...labelTexts(node, false), node.querySelector(':scope > legend')?.textContent);
    }
    const own = [...labelTexts(el), ...['name', 'id', 'autocomplete'].map((name) => el.getAttribute(name))];
    return own.some(isForeign) || around.some(isOtherOwner);
  });
}

function groupLabel(members: FieldWithText[]): string {
  const container = members[0].el.closest('fieldset[aria-label], [role=group][aria-label]');
  return container && members.every(({ el }) => container.contains(el)) ? textKey(container.getAttribute('aria-label')) : '';
}

const partOf = (key: string): DatePart | undefined => BIRTH_TEXT.test(key) ? undefined : PART_TEXT.find(([, pattern]) => pattern.test(key))?.[0];
const isExample = (key: string): boolean => /^(?:\d{1,4}|例.*)$/.test(key);

function datePart(el: FormControl, following: () => string[]): DatePartGuess | null {
  const isInput = el.localName === 'input' && ['text', 'tel', 'number'].includes(el.type);
  if (!isInput && (el.localName !== 'select' || el.multiple)) return null;
  const token = explicitToken(el);
  const keys = labelTexts(el).map(textKey).filter(Boolean);
  const names = identifiers(el);
  const firstOption = el.localName === 'select' && el.options.length ? partOf(textKey(el.options[0].text)) : undefined;
  if (token) {
    const part = DATE_PARTS.find((name) => token === `bday-${name}`);
    return part ? { part, birthday: true, explicit: true, conflict: [...keys.map(partOf), firstOption].some((shownPart) => shownPart && shownPart !== part) } : null;
  }
  if (keys.some((key) => !partOf(key) && !BIRTH_TEXT.test(key) && !isExample(key))) return null;
  const tokens = names.flatMap((name) => name.split('-'));
  const stated = [...keys.map(partOf), firstOption,
    ...tokens.map((name) => GENERIC_NAMES.includes(name) ? undefined : PART_TOKENS.find(([, pattern]) => pattern.test(name))?.[0])].filter(Boolean);
  if (new Set(stated).size > 1) return null;
  const part = stated[0] ?? partOf(following()[0] ?? '');
  // The day is often just called birthday next to a birth year and a birth month.
  if (!part && !tokens.some((name) => GENERIC_NAMES.includes(name))) return null;
  return { part: part ?? 'day', birthday: keys.some((key) => BIRTH_MENTION.test(key)), named: tokens.some((name) => BIRTH_TOKEN.test(name)) };
}

// The units printed next to the controls, either all before or all after them, must name the same parts.
function unitsDisagree(group: FieldWithText[], parts: DatePartGuess[], after: TextChunk[]): boolean {
  const leading = group.map(({ before }) => partOf(shownKeys(before).at(-1) ?? ''));
  const trailing = [...group.slice(1).map(({ before }) => before), after].map((chunks) => partOf(shownKeys(chunks)[0] ?? ''));
  const [before, behind] = [leading, trailing].map((units) => units.filter(Boolean).length);
  if (Math.max(before, behind) < 2 || before === behind) return false;
  return (before > behind ? leading : trailing).some((unit, index) => unit && unit !== parts[index].part);
}

function birthdayGroup(fields: FieldWithText[], dateParts: (DatePartGuess | null)[], index: number, trailing: TextChunk[]): SplitGroup | null {
  const group = fields.slice(index, index + 3);
  const parts = dateParts.slice(index, index + 3) as DatePartGuess[];
  if (group.length < 3 || parts.some((item) => !item) || new Set(parts.map((item) => item.part)).size !== 3) return null;
  const { caption, foreign } = captionOf(shown(group[0].before).filter(({ key }) => !partOf(key)), BIRTH_NOTE);
  const between = group.slice(1).flatMap(({ before }) => shownKeys(before));
  if (!parts.every((item) => item.explicit) && between.some((key) => !DATE_SEPARATOR.test(key) && !partOf(key))) return null;
  const previous = fields[index - 1]?.el;
  if (foreign || foreignControls(group) || (previous?.localName === 'select' && [...previous.options].some((option) => /昭和|平成/.test(option.text)))) return null;
  if (![caption, groupLabel(group)].some((key) => BIRTH_TEXT.test(key)) && !parts.some((item) => item.birthday) && !parts.every((item) => item.named)) return null;
  const conflict = parts.some((item) => item.conflict) || unitsDisagree(group, parts, fields[index + 3]?.before ?? trailing);
  return { role: 'birthday', foreign: conflict, members: DATE_PARTS.map((part) => ({ part, el: group[parts.findIndex((item) => item.part === part)].el })) };
}

// True when the names of the controls share a stem and count up, as in zip1 and zip2.
function numbered(controls: FormControl[], suffixes: string[][], pattern: RegExp): boolean {
  const stems = (el: FormControl, suffix: string): string[] => identifiers(el).filter((name) => name.endsWith(suffix)).map((name) => name.slice(0, -suffix.length).replace(/-$/, ''));
  return suffixes.some((endings) => stems(controls[0], endings[0]).some((stem) => pattern.test(stem) &&
    controls.every((el, index) => stems(el, endings[index]).includes(stem))));
}

const isBox = (el: FormControl): boolean => el.localName === 'input' && ['text', 'tel'].includes(el.type);

function postalGroup(fields: FieldWithText[], index: number): SplitGroup | null {
  const group = fields.slice(index, index + 2);
  if (group.length < 2) return null;
  const [first, second] = group.map(({ el }) => el);
  if (!group.every(({ el }) => isBox(el))) return null;
  const tokens = group.map(({ el }) => explicitToken(el));
  if (tokens.some((token) => token && token !== 'postal-code')) return null;
  const keys = group.flatMap(({ el }) => labelTexts(el)).map(textKey).filter(Boolean);
  if (keys.some((key) => !POSTAL_LABEL.test(key) && !isExample(key)) || shownKeys(group[1].before).some((key) => !POSTAL_LABEL.test(key))) return null;
  const { caption, foreign } = captionOf(shown(group[0].before), POSTAL_NOTE);
  if (foreign) return null;
  const labelled = [caption, groupLabel(group), ...keys].some((key) => POSTAL_TEXT.test(key) && POSTAL_LABEL.test(key)) || tokens.every(Boolean);
  const exact = first.maxLength === 3 && second.maxLength === 4;
  const partial = [first, second].every((el) => el.maxLength < WHOLE_POSTAL_LENGTH);
  if (!(labelled && exact) && !(partial && numbered([first, second], POSTAL_SUFFIXES, POSTAL_STEM))) return null;
  // A foreign pair is still reported, so that neither half is filled as a lone postal code.
  return { role: 'postal', foreign: foreignControls(group), members: [{ part: 'head', el: first }, { part: 'tail', el: second }] };
}

// A Japanese mobile number in boxes of 3, 4 and 4 digits. Boxes of other or unknown sizes need a caption and counting names.
function phoneGroup(fields: FieldWithText[], index: number): SplitGroup | null {
  const group = fields.slice(index, index + 3);
  if (group.length < 3 || !group.every(({ el }) => isBox(el))) return null;
  const controls = group.map(({ el }) => el);
  const tokens = controls.map(explicitToken);
  if (tokens.some((token) => token && token !== 'tel')) return null;
  const keys = controls.flatMap((el) => labelTexts(el)).map(textKey).filter(Boolean);
  if (keys.some((key) => !PHONE_LABEL.test(key) && !isExample(key)) ||
    group.slice(1).some(({ before }) => shownKeys(before).some((key) => !PHONE_LABEL.test(key)))) return null;
  const { caption, foreign } = captionOf(shown(group[0].before), POSTAL_NOTE);
  const named = keys.filter((key) => PHONE_TEXT.test(key));
  const labelled = [caption, groupLabel(group), ...named].some((key) => PHONE_TEXT.test(key) && PHONE_LABEL.test(key)) || tokens.every(Boolean);
  const counted = numbered(controls, PHONE_SUFFIXES, PHONE_STEM);
  const exact = controls.every((el, position) => el.maxLength === PHONE_PARTS[position][1] ||
    (el.maxLength < 0 && new RegExp(`^\\d{${PHONE_PARTS[position][1]}}$`).test(el.placeholder.trim())));
  const partial = controls.every((el) => el.maxLength < WHOLE_LENGTH.tel) && named.length < 2 && !tokens.some(Boolean);
  if (!(exact && (labelled || counted)) && !(partial && labelled && counted)) return null;
  return { role: 'tel', foreign: foreign || foreignControls(group), members: PHONE_PARTS.map(([part], position) => ({ part, el: controls[position] })) };
}

// A lone telephone or postal control followed by nameless boxes is the first box of a split that was not understood.
function openSplit(fields: FieldWithText[], index: number, inspect: SplitInspector): SplitGroup | null {
  const { el } = fields[index];
  const role = (isBox(el) && inspect.roleOf(el)) as keyof typeof WHOLE_LENGTH;
  if (!Object.hasOwn(WHOLE_LENGTH, role || '') || el.maxLength >= WHOLE_LENGTH[role] || el.placeholder.replace(/\D/g, '').length >= WHOLE_LENGTH[role]) return null;
  const between: string[] = [];
  for (let next = index + 1; next < fields.length; next++) {
    between.push(...shownKeys(fields[next].before));
    const box = fields[next].el;
    if (!inspect.isVisible(box)) continue;
    const nameless = isBox(box) && !inspect.roleOf(box) && !explicitToken(box) && labelTexts(box).map(textKey).filter(Boolean).every(isExample);
    const separate = between.some((key) => !BOX_SEPARATOR.test(key)) || postalGroup(fields, next) || phoneGroup(fields, next);
    return nameless && !separate ? { role, foreign: true, members: [{ el }] } : null;
  }
  return null;
}

// `inspect` tells the role of a control and whether it can be seen. Without it only complete groups are reported.
export function splitGroups(form: HTMLFormElement, inspect?: SplitInspector): SplitGroup[] {
  const { fields, trailing } = fieldsWithText(form);
  const dateParts = fields.map(({ el }, index) => datePart(el, () => shownKeys(fields[index + 1]?.before ?? trailing)));
  const groups: SplitGroup[] = [];
  for (let index = 0; index < fields.length; index++) {
    const group = birthdayGroup(fields, dateParts, index, trailing) || postalGroup(fields, index) || phoneGroup(fields, index) ||
      (inspect && openSplit(fields, index, inspect));
    if (!group) continue;
    groups.push(group);
    index += group.members.length - 1;
  }
  return groups;
}

// True when the entries are exactly the controls of one group.
export function isWholeSplit(entries: { part?: SplitPart }[]): boolean {
  return entries.every((entry) => entry.part) && new Set(entries.map((entry) => entry.part)).size === entries.length;
}

export function isSplitMember(form: HTMLFormElement, { el, role, part }: { el: FormControl; role: FieldRole; part?: SplitPart }): boolean {
  return splitGroups(form).some((group) => !group.foreign && group.role === role && group.members.some((member) => member.el === el && member.part === part));
}

const optionText = (option: HTMLOptionElement): string => option.text.slice(0, 80).normalize('NFKC').replace(/\s+/g, '').toLowerCase();

// The number an option stands for, or null for a placeholder. The shown text decides, because scripts may count months from zero.
function optionNumber(option: HTMLOptionElement, part: DatePart): number | null {
  const text = optionText(option);
  const [minimum, maximum] = PART_RANGE[part];
  let number: number | null = null;
  if (part === 'year') {
    const years = (`${text} ${option.value}`.match(/\d+/g) ?? []).filter((digits) => digits.length === 4);
    if (new Set(years).size === 1) number = Number(years[0]);
  } else if (/^\d{1,2}[月日]?$/.test(text)) number = parseInt(text, 10);
  else if (part === 'month' && /^[a-z]{3,9}\.?$/.test(text)) number = MONTH_NAMES.indexOf(text.slice(0, 3)) + 1;
  return number !== null && number >= minimum && number <= maximum ? number : null;
}

export function findDateOption(select: FormControl, part: DatePart, number: number): HTMLOptionElement | null {
  const matches = [...select.options].filter((option) => !option.disabled && !option.closest('optgroup[disabled]') && optionNumber(option, part) === number);
  return matches.length === 1 ? matches[0] : null;
}

export function isEmptyDateSelect(select: FormControl, part: DatePart): boolean {
  const selected = select.options[select.selectedIndex];
  if (!selected) return false;
  if (selected.getAttribute('value') === '') return true;
  const text = optionText(selected).replace(/^[-ー―‐–—−=▼▽(【\[.]+|[-ー―‐–—−=▼▽)】\].。:]+$/g, '');
  return select.selectedIndex === 0 && optionNumber(selected, part) === null && (BLANK_CHOICE.test(text) || !!partOf(text));
}

// The spellings of one part of a birthday such as 1990/01/02, the likeliest first.
export function datePartValues(el: FormControl, part: DatePart, birthday: string): string[] {
  const padded = birthday.split('/')[DATE_PARTS.indexOf(part)];
  const plain = String(Number(padded));
  return el.type !== 'number' && /^(?:mm|dd|0\d)$/i.test(el.placeholder?.trim() ?? '') ? [padded, plain] : [plain, padded];
}

// The page may rebuild its day list for the chosen month, so a date option is looked up again at every use.
export function optionFor(entry: Pick<AnalyzedField, 'el' | 'part'>, item: PlanItem): HTMLOptionElement | null | undefined {
  return item.number === undefined ? item.option : findDateOption(entry.el, entry.part as DatePart, item.number);
}

export function validBirthday(value: string): boolean {
  const match = /^(19[7-9][0-9]|2000)\/(0[1-9]|1[0-2])\/(0[1-9]|[12][0-9]|3[01])$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() + 1 === month && calendar.getUTCDate() === day;
}

// Steps count from the minimum, or else from zero or 1970-01-01. Date steps are whole days.
function onStep(el: FormControl, value: string, minimum: string | number | null): boolean {
  const step = el.getAttribute('step');
  if (step?.toLowerCase() === 'any') return true;
  const dated = el.type === 'date';
  const at: (text: string | number) => number = dated ? (text) => Date.parse(text as string) / 86_400_000 : Number;
  const stated = Number(step) > 0 ? Number(step) : 1;
  const steps = (at(value) - ((minimum !== null && at(minimum)) || 0)) / (dated ? Math.max(Math.round(stated), 1) : stated);
  return Math.abs(steps - Math.round(steps)) < 1e-7;
}

// ISO dates compare like text. The browser ignores lengths and patterns on both types, but not the step.
export function fitsRange(el: FormControl, value: string): boolean {
  const read: (text: string | null) => string | number | null = el.type === 'date' ? (text) => /^\d{4}-\d{2}-\d{2}$/.test(text!) ? text : null : (text) => text?.trim() && Number.isFinite(Number(text)) ? Number(text) : null;
  const [minimum, maximum, base] = ['min', 'max', 'value'].map((name) => read(el.getAttribute(name)));
  return !(minimum !== null && read(value)! < minimum) && !(maximum !== null && read(value)! > maximum) && onStep(el, value, minimum ?? base);
}
