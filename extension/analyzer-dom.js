// What an element is called, and whether anybody sees or can use it.
export const normalized = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

const isMuted = (node) => node.getAttribute?.('aria-hidden') === 'true' || node.hasAttribute?.('hidden');
const GRAPHICS = 'img, svg, [role="img"]';
// An answer about each node that is found once, as the parts of an element are asked for again by each graphic they are in.
function once(compute) {
  const results = new Map();
  return (node) => {
    if (!results.has(node)) results.set(node, compute(node));
    return results.get(node);
  };
}
// What is in an element, in order, without what is skipped, and the text of that. A part with neither a word nor a graphic, such as a path, is left out before anybody looks at it.
function reader(skips) {
  const holds = once((node) => node.nodeType === 3 ? !!node.data : !!node.matches?.(GRAPHICS) || [...node.childNodes].some(holds));
  const parts = once((node) => [...node.childNodes].filter((child) => holds(child) && !skips(child)));
  const written = once((node) => node.nodeType === 3 ? node.data : parts(node).map(written).join(''));
  return { parts, written };
}
// The choices of a list in an element are none of its words.
const isChoices = (node) => /^(?:select|datalist)$/.test(node.localName);
// Whether a part of what is seen is not. It only looks at the part itself, as whoever asks comes from the element down and leaves out what is in a hidden part. The title of a graphic
// names it, although no browser has to draw it.
const isUnshown = (node, labelled) => inClosedDetails(node, node.parentNode) || (node.nodeType === 1 && (node.matches('[hidden], [inert]') || (isMuted(node) && (!labelled || node.localName === 'svg')) || (!node.matches('svg title') && isHidden(node, styleOf(node)))));
// The text of an element that is seen, without what nobody sees or hears in it. A label of its own speaks for the letters in it that are only seen.
const shownText = (el) => reader((node) => isChoices(node) || isUnshown(node, el.hasAttribute('aria-label'))).written(el);
export const visibleText = (el) => !el.children.length || isUnseen(el) ? el.textContent : shownText(el);
// What it is called and shows by itself, by its name first and as its bare text last. `shown` leaves out what nobody sees.
// A graphic that is hidden no less than the element is, such as a decoration, has no name.
function ownTexts(el, shown) {
  const skips = once((node) => isChoices(node) || (shown ? isUnshown(node) : isMuted(node))), { parts, written } = reader(skips), graphics = new Set();
  const collect = (node) => parts(node).forEach((part) => {
    if (part.matches?.(GRAPHICS)) graphics.add(part);
    collect(part);
  });
  collect(el);
  // The name of an element by its label or content, with what the graphics in it are called where they stand, apart from the words beside them, and without
  // what is hidden from it. Elements that follow each other are words of their own. What is seen of a graphic is read part by part, as its text may be hidden too.
  const spoken = once((node) => {
    if (node.nodeType === 3) return node.data;
    const name = node.getAttribute?.('aria-label') || node.getAttribute?.('alt') || (/^(?:svg|br)$/.test(node.localName) && `${shown ? written(node) : node.textContent} `);
    return name ? ` ${name} ` : [...node.childNodes].filter((child) => !skips(child))
      .map((child) => (child.nodeType === 1 && [1, 8].includes(child.previousSibling?.nodeType) ? ' ' : '') + spoken(child)).join('');
  });
  return [...[el, ...graphics].flatMap((node) => [spoken(node), node.getAttribute('alt')]),
    el.localName === 'input' ? el.value : !shown ? reader((node) => isChoices(node) || (node.localName === 'svg' && !graphics.has(node))).written(el) : el.hasAttribute('aria-label') ? shownText(el) : written(el)];
}
export const labelledNodes = (el) => (el.getAttribute('aria-labelledby')?.match(/\S+/g) ?? []).map((id) => el.ownerDocument.getElementById(id)).filter(Boolean);
// What the elements named by `aria-labelledby` say, one by one and, when there are several, as the one name they make up, heard or seen.
export function labelledNames(el, read = (node) => ownTexts(node)) {
  const names = labelledNodes(el).map((node) => [read(node)].flat());
  return [...names.flat(), ...(names.length > 1 ? [0, -1].map((at) => names.map((texts) => texts.at(at)).join(' ')) : [])];
}
const textsOf = (call, shown) => [...new Set([...labelledNames(call, (node) => ownTexts(node, shown)), ...ownTexts(call, shown)].map(normalized).filter(Boolean))];
// What a link or button is called, by its accessible names and to the eye, and what is shown of that, which alone may speak for a registration.
export const callTexts = (call) => textsOf(call);
export const shownTexts = (call) => textsOf(call, true);
// What may speak against a registration: all that is there, and what is shown by itself, whatever nobody sees before it.
export const allTexts = (call) => [...callTexts(call), ...shownTexts(call)];

const styleOf = (node) => node.ownerDocument.defaultView.getComputedStyle(node);
const isInvisible = (style) => /^(?:hidden|collapse)$/.test(style.visibility);
export function hiddenReason(el) {
  if (el.type === 'hidden' || el.closest('[hidden]')) return 'hidden';
  for (let node = el; node; node = node.parentElement) if (styleOf(node).display === 'none') return 'hidden';
  return isInvisible(styleOf(el)) ? 'hidden' : null;
}

export const lockReason = (el) => el.disabled || el.closest('fieldset[disabled]') ? 'disabled' : el.readOnly ? 'readonly' : el.closest('[inert]') ? 'inert' : null;
export const ineligibleReason = (el) => hiddenReason(el) || lockReason(el);
const inClosedDetails = (el, node) => node.localName === 'details' && !node.open && node !== el && !node.querySelector(':scope > summary')?.contains(el);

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
  const [x, y] = translation(style);
  const shifts = [style.marginLeft, style.marginTop, ...(/^(?:absolute|fixed|relative)$/.test(style.position) ? [style.left, style.top, style.right] : [])].map(pixels);
  if (![x, y, -x, ...shifts].some((shift) => shift <= -500)) return false;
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
  return !node.matches('body, html') && [[style.overflowX, [style.width, style.maxWidth], style.paddingLeft, style.paddingRight],
    [style.overflowY, [style.height, style.maxHeight], style.paddingTop, style.paddingBottom]].some(([overflow, sizes, ...paddings]) =>
    ['hidden', 'clip'].includes(overflow || style.overflow) &&
    sizes.some((size) => !/%$/.test(size) && parseFloat(size) <= 1) && paddings.every((padding) => pixels(padding) <= 1));
}

// What a style says of the element, or of what is in `node`, and what it says of the content of its own element.
const isFaded = (el, style) => parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden' || clippedAway(style) || offScreen(el, style);
const isHidden = (node, style) => style.display === 'none' || isInvisible(style) || isFaded(node, style) || cutsOff(node, style);
// Rendered but invisible, as in a bot trap. Declared styles decide: a zero-size rectangle may only mean there is no layout yet.
export function isConcealed(el) {
  const unreachable = el.getAttribute('tabindex') === '-1' || el.closest('[aria-hidden="true"]');
  for (let node = el; node; node = node.parentElement) {
    const style = styleOf(node);
    if (isFaded(el, style) || inClosedDetails(el, node)) return true;
    if (node === el ? unreachable && (parseFloat(style.width) <= 1 || parseFloat(style.height) <= 1) : cutsOff(node, style)) return true;
  }
  return false;
}

// True for what no visitor sees or can use, such as a benefit or a choice in a closed part of the page.
export const isUnseen = (el) => !!ineligibleReason(el) || isConcealed(el);
