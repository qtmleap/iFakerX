// What an element is called, and whether anybody sees or can use it.
export const normalized = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

const isMuted = (node) => node.getAttribute?.('aria-hidden') === 'true' || !!node.hasAttribute?.('hidden');
// The name of an element by its label or content, with what the graphics in it are called where they stand, apart from the words beside them, and without
// what is hidden from it. Elements that follow each other are words of their own.
function spoken(node, skips = isMuted) {
  if (node.nodeType === 3) return node.data;
  const name = node.getAttribute?.('aria-label') || node.getAttribute?.('alt') || (/^(?:svg|br)$/.test(node.localName) && `${node.textContent} `);
  return name ? ` ${name} ` : [...node.childNodes].filter((child) => !skips(child))
    .map((child) => (child.nodeType === 1 && [1, 8].includes(child.previousSibling?.nodeType) ? ' ' : '') + spoken(child, skips)).join('');
}
const written = (node, skips) => node.nodeType === 3 ? node.data : [...node.childNodes].filter((child) => !skips(child)).map((child) => written(child, skips)).join('');
const isUnshown = (node, labelled) => node.nodeType === 1 && (isUnseen(node) || (isMuted(node) && (!labelled || node.localName === 'svg')));
// The text of an element that is seen itself, without what nobody sees or hears in it. A label of its own speaks for the letters in it that are only seen.
export const visibleText = (el) => !el.children.length || isUnseen(el) ? el.textContent : written(el, (node) => isUnshown(node, el.hasAttribute('aria-label')));
// Whether a part of the element is hidden no more than that is itself. A graphic that is, such as a decoration, has no name.
const HIDES = '[aria-hidden="true"], [hidden]';
const isShared = (node, el) => node.closest(HIDES) === el.closest(HIDES);
// What it is called and shows by itself, by its name first and as its bare text last. `shown` leaves out what nobody sees.
const ownTexts = (el, shown) => [...[el, ...el.querySelectorAll('img, svg, [role="img"]')].filter((node) => isShared(node, el) && !(shown && node !== el && isUnseen(node)))
  .flatMap((node) => [spoken(node, shown ? isUnshown : isMuted), node.getAttribute('alt')]),
el.localName === 'input' ? el.value : shown ? visibleText(el) : written(el, (node) => node.localName === 'svg' && !isShared(node, el))];
export const labelledNodes = (el) => (el.getAttribute('aria-labelledby')?.match(/\S+/g) ?? []).map((id) => el.ownerDocument.getElementById(id)).filter(Boolean);
// What the elements named by `aria-labelledby` say, one by one and, when there are several, as the one name they make up, heard or seen.
export function labelledNames(el, read = (node) => ownTexts(node)) {
  const names = labelledNodes(el).map((node) => [read(node)].flat());
  return [...names.flat(), ...(names.length > 1 ? [0, -1].map((at) => names.map((texts) => texts.at(at)).join(' ')) : [])];
}
const textsOf = (call, shown) => [...new Set([...labelledNames(call), ...ownTexts(call, shown)].map(normalized).filter(Boolean))];
// What a link or button is called, by its accessible names and to the eye, and what is shown of that, which alone may speak for a registration.
export const callTexts = (call) => textsOf(call);
export const shownTexts = (call) => textsOf(call, true);

export function hiddenReason(el) {
  const win = el.ownerDocument.defaultView;
  if (el.type === 'hidden' || el.closest('[hidden]')) return 'hidden';
  for (let node = el; node; node = node.parentElement) if (win.getComputedStyle(node).display === 'none') return 'hidden';
  const visibility = win.getComputedStyle(el).visibility;
  if (visibility === 'hidden' || visibility === 'collapse') return 'hidden';
  return null;
}

export const lockReason = (el) => el.disabled || el.closest('fieldset[disabled]') ? 'disabled' : el.readOnly ? 'readonly' : el.closest('[inert]') ? 'inert' : null;
export const ineligibleReason = (el) => hiddenReason(el) || lockReason(el);
const inClosedDetails = (el, node) => node.localName === 'details' && !node.open && node !== el && !node.querySelector(':scope > summary')?.contains(el);

const OFF_SCREEN = -500;
const pixels = (value) => /%\s*$/.test(value) ? 0 : parseFloat(value) || 0;

// The declared shift by transforms. Browsers report a matrix here, whatever the page wrote.
function translation(style) {
  const [, kind, list] = /(matrix3d|matrix|translate(?:3d|X|Y)?)\(([^)]*)\)/i.exec(style.transform) ?? [];
  const values = (list ?? '').split(',').map(pixels);
  const [x = 0, y = 0] = kind === 'matrix' ? values.slice(4) : kind === 'matrix3d' ? values.slice(12) :
    /y$/i.test(kind ?? '') ? [0, values[0]] : values;
  const [alongX = 0, alongY = 0] = (style.translate || '').split(' ').map(pixels);
  return [x + alongX, y + alongY];
}

function offScreen(el, style) {
  const positioned = ['absolute', 'fixed', 'relative'].includes(style.position);
  const [x, y] = translation(style);
  const before = [x, y, pixels(style.marginLeft), pixels(style.marginTop), ...(positioned ? [pixels(style.left), pixels(style.top)] : [])];
  const beyond = [-x, ...(positioned ? [pixels(style.right)] : [])];
  if (![...before, ...beyond].some((shift) => shift <= OFF_SCREEN)) return false;
  // A slider may shift a wide track while its current slide stays on screen. Without layout the declared position decides.
  const { width, height, left, right, bottom } = el.getBoundingClientRect();
  const { scrollX, scrollY, innerWidth } = el.ownerDocument.defaultView;
  return !(width > 0 && height > 0 && right + scrollX > 0 && bottom + scrollY > 0 && left < innerWidth);
}

function clippedAway(style) {
  const sides = /^inset\(([^)]*?)(?:\s+round\b[^)]*)?\)/.exec(style.clipPath || style.webkitClipPath || '')?.[1].trim().split(/\s+/);
  if (sides) {
    const [first, second = first, third = first, fourth = second] = sides.map((side) => /%$/.test(side) ? parseFloat(side) : 0);
    if (first + third >= 100 || second + fourth >= 100) return true;
  }
  const [top, right, bottom, left] = (/^rect\(([^)]*)\)$/.exec(style.clip)?.[1] ?? '').split(/[\s,]+/).map(parseFloat);
  return ['absolute', 'fixed'].includes(style.position) && (bottom <= top || right <= left);
}

// True for a container that cuts off its content on an axis where it has no room. The overflow of the page itself does not.
function cutsOff(node, style) {
  if (['body', 'html'].includes(node.localName)) return false;
  return [[style.overflowX, [style.width, style.maxWidth], style.paddingLeft, style.paddingRight],
    [style.overflowY, [style.height, style.maxHeight], style.paddingTop, style.paddingBottom]].some(([overflow, sizes, ...paddings]) =>
    ['hidden', 'clip'].includes(overflow || style.overflow) &&
    sizes.some((size) => !/%$/.test(size) && parseFloat(size) <= 1) && paddings.every((padding) => pixels(padding) <= 1));
}

// Rendered but invisible, as in a bot trap. Declared styles decide: a zero-size rectangle may only mean there is no layout yet.
export function isConcealed(el) {
  const win = el.ownerDocument.defaultView;
  const unreachable = el.getAttribute('tabindex') === '-1' || !!el.closest('[aria-hidden="true"]');
  for (let node = el; node; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden' || clippedAway(style) || inClosedDetails(el, node)) return true;
    if (offScreen(el, style)) return true;
    if (node === el ? unreachable && (parseFloat(style.width) <= 1 || parseFloat(style.height) <= 1) : cutsOff(node, style)) return true;
  }
  return false;
}

// True for what no visitor sees or can use, such as a benefit or a choice in a closed part of the page.
export const isUnseen = (el) => !!ineligibleReason(el) || isConcealed(el);
