// Preflight also runs on Linux, where neither plutil nor the xcodeproj gem exists. These readers cover the two formats of the checked-in Apple project.

/** Reads the OpenStep property list of a project.pbxproj. Every scalar is a string. */
export function parseProjectFile(source) {
  const token = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|("(?:\\[\s\S]|[^"\\])*")|([A-Za-z0-9_.$/:-]+)|([{}()=;,])/y;
  const tokens = [];
  for (let offset = 0; offset < source.length; offset = token.lastIndex) {
    token.lastIndex = offset;
    const match = token.exec(source);
    if (!match) throw new Error('Unsupported project file syntax');
    if (match[1] !== undefined) tokens.push({ text: match[1].slice(1, -1).replace(/\\([\s\S])/g, (_, character) => ({ n: '\n', t: '\t' }[character] ?? character)) });
    else if (match[2] !== undefined) tokens.push({ text: match[2] });
    else if (match[3] !== undefined) tokens.push({ mark: match[3] });
  }
  let position = 0;
  const accept = (mark) => tokens[position]?.mark === mark && (position += 1, true);
  const expect = (mark) => { if (!accept(mark)) throw new Error(`Unsupported project file syntax: expected ${mark}`); };
  const scalar = () => {
    const text = tokens[position++]?.text;
    if (text === undefined) throw new Error('Unsupported project file syntax: expected a value');
    return text;
  };
  const value = () => {
    if (accept('{')) {
      const entries = Object.create(null);
      while (!accept('}')) {
        const key = scalar();
        if (key in entries) throw new Error(`Duplicate project file key: ${key}`);
        expect('=');
        entries[key] = value();
        expect(';');
      }
      return entries;
    }
    if (accept('(')) {
      const items = [];
      while (!accept(')')) {
        items.push(value());
        if (!accept(',')) { expect(')'); break; }
      }
      return items;
    }
    return scalar();
  };
  const result = value();
  if (position !== tokens.length) throw new Error('Unsupported project file syntax: trailing content');
  return result;
}

const ENTITIES = Object.freeze({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" });

/** Reads an XML property list made of dictionaries, arrays, strings, numbers, dates, data and booleans. */
export function parsePropertyList(source) {
  const body = source.replace(/<!--[\s\S]*?-->/g, '').match(/<plist\b[^>]*>([\s\S]*)<\/plist>\s*$/)?.[1];
  if (body === undefined) throw new Error('Unsupported property list');
  const element = /\s*(?:<(true|false|dict|array|string|data)\s*\/>|<\/(dict|array)>|<(dict|array)>|<(key|string|integer|real|date|data)>([^<]*)<\/\4>)\s*/y;
  let offset = 0;
  const next = () => {
    element.lastIndex = offset;
    const match = element.exec(body);
    if (!match) throw new Error('Unsupported property list element');
    offset = element.lastIndex;
    const [, empty, closed, opened, scalar, text] = match;
    return { empty, closed, opened, scalar, text: text?.replace(/&[a-z]+;/g, (entity) => ENTITIES[entity] ?? entity) };
  };
  const value = (item) => {
    if (item.empty) return { true: true, false: false, dict: {}, array: [], string: '', data: '' }[item.empty];
    if (item.scalar === 'string' || item.scalar === 'date' || item.scalar === 'data') return item.text;
    if (item.scalar === 'integer' || item.scalar === 'real') return Number(item.text);
    if (item.opened === 'array') {
      const items = [];
      for (let child = next(); child.closed !== 'array'; child = next()) items.push(value(child));
      return items;
    }
    if (item.opened !== 'dict') throw new Error('Unsupported property list structure');
    const entries = {};
    for (let child = next(); child.closed !== 'dict'; child = next()) {
      if (child.scalar !== 'key' || Object.hasOwn(entries, child.text)) throw new Error('Unsupported or duplicate property list key');
      entries[child.text] = value(next());
    }
    return entries;
  };
  const result = value(next());
  if (body.slice(offset).trim()) throw new Error('Unsupported trailing property list content');
  return result;
}
