import type JSZip from 'jszip';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const relations = 'http://schemas.openxmlformats.org/package/2006/relationships';

function titleShape(shape: Element) {
  const ph = shape.getElementsByTagNameNS(P, 'ph')[0];
  const type = ph?.getAttribute('type');
  return type === 'title' || type === 'ctrTitle';
}

function body(shape: Element) {
  return shape.getElementsByTagNameNS(P, 'txBody')[0]?.getElementsByTagNameNS(A, 'bodyPr')[0];
}

// Resolve package relationships, not numbering: slide3 need not use layout3.
async function parentPart(zip: JSZip, path: string, kind: 'slideLayout'|'slideMaster') {
  const rels = path.replace(/([^/]+)$/, '_rels/$1.rels');
  const xml = await zip.file(rels)?.async('string');
  if (!xml) return;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  for (const rel of Array.from(doc.getElementsByTagNameNS(relations, 'Relationship'))) {
    if (!rel.getAttribute('Type')?.endsWith('/' + kind) || rel.getAttribute('TargetMode') === 'External') continue;
    const target = rel.getAttribute('Target');
    if (!target || /[:\\?#]/.test(target)) continue;
    const part = new URL(target, 'https://package.invalid/' + path);
    if (part.origin !== 'https://package.invalid') continue;
    let name: string;
    try { name = decodeURIComponent(part.pathname.slice(1)); } catch { continue; }
    if (name.startsWith('ppt/' + kind + 's/') && zip.file(name)) return name;
  }
  return;
}

export async function normalizePowerPoint(file: File): Promise<File> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const inherited = new Map<string, Promise<string>>();
  const anchorFrom = (path: string, level: 'slideLayout'|'slideMaster'): Promise<string> => {
    const key = level + ':' + path;
    if (!inherited.has(key)) {
      inherited.set(key, (async () => {
        const parent = await parentPart(zip, path, level);
        if (!parent) return 'ctr';
        const doc = parser.parseFromString(await zip.file(parent)!.async('string'), 'application/xml');
        const shape = Array.from(doc.getElementsByTagNameNS(P, 'sp')).find(titleShape);
        const anchor = shape && body(shape)?.getAttribute('anchor');
        if (anchor && ['t','ctr','b','just','dist'].includes(anchor)) return anchor;
        return level === 'slideLayout' ? anchorFrom(parent, 'slideMaster') : 'ctr';
      })());
    }
    return inherited.get(key)!;
  };

  let changed = false;
  const paths = Object.keys(zip.files).filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k));
  // JSZip schedules asynchronous reads. Batch them, but keep the number of
  // simultaneously parsed XML documents bounded, even for a very large deck.
  for (let start = 0; start < paths.length; start += 12) {
    await Promise.all(paths.slice(start, start + 12).map(async path => {
      const doc = parser.parseFromString(await zip.file(path)!.async('string'), 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) return;
      let edited = false;
      for (const shape of Array.from(doc.getElementsByTagNameNS(P, 'sp'))) {
        if (!titleShape(shape)) continue;
        const props = body(shape);
        if (!props || props.hasAttribute('anchor')) continue;
        props.setAttribute('anchor', await anchorFrom(path, 'slideLayout'));
        edited = true;
      }
      if (edited) {
        zip.file(path, serializer.serializeToString(doc));
        changed = true;
      }
    }));
  }
  if (!changed) return file;
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: {level: 1} });
  return new File([blob], file.name, {type: file.type, lastModified: file.lastModified});
}
