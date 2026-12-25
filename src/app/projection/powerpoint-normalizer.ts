import JSZip from 'jszip';

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

export async function normalizePowerPoint(file: File): Promise<File> {
  const zip = await JSZip.loadAsync(file);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  const slides = Object.keys(zip.files).filter(
    path => /^ppt\/slides\/slide\d+\.xml$/.test(path)
  );

  let changed = false;

  for (const path of slides) {
    const xml = await zip.file(path)!.async('string');
    const doc = parser.parseFromString(xml, 'application/xml');

    let slideChanged = false;

    const shapes = Array.from(
      doc.getElementsByTagNameNS(P, 'sp')
    );

    for (const shape of shapes) {
      const placeholder = shape
        .getElementsByTagNameNS(P, 'ph')[0];

      const type = placeholder?.getAttribute('type');

      if (type !== 'title' && type !== 'ctrTitle') {
        continue;
      }

      const body = shape
        .getElementsByTagNameNS(A, 'bodyPr')[0];

      if (!body || body.hasAttribute('anchor')) {
        continue;
      }

      body.setAttribute('anchor', 'ctr');

      slideChanged = true;
      changed = true;
    }

    if (slideChanged) {
      zip.file(path, serializer.serializeToString(doc));
    }
  }

  if (!changed) return file;

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
  });

  return new File([blob], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
}
