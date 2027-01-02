// Reads the table out of an Excel file, as Amazon's book reports come. Only what such a report needs: words, numbers and days, no formulas.
const LIMIT = 20_000_000; // of unpacked text, so that a broken file cannot fill the memory

async function unpack(bytes, how) {
  if (how !== 8) return new TextDecoder().decode(bytes);
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(new TextDecoderStream()).getReader();
  for (let text = ''; ;) { const { done, value } = await reader.read(); if (done) return text; text += value; if (text.length > LIMIT) throw new Error('too large'); }
}
async function unzip(buffer) {
  const v = new DataView(buffer), files = {};
  let end = buffer.byteLength - 22; while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  for (let i = 0, at = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    const size = v.getUint32(at + 20, true), long = v.getUint16(at + 28, true), from = v.getUint32(at + 42, true), name = new TextDecoder().decode(new Uint8Array(buffer, at + 46, long));
    const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
    if (/\.(xml|rels)$/.test(name)) files[name] = await unpack(new Uint8Array(buffer, start, size), v.getUint16(at + 10, true));
    at += 46 + long + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return files;
}

const plain = xml => xml.replace(/<[^>]*>/g, '').replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, n, x, name) => n ? String.fromCodePoint(n) : x ? String.fromCodePoint(parseInt(x, 16)) : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name] ?? all);
const words = xml => [...xml.matchAll(/<t(?:\s[^>]*)?>([^]*?)<\/t>/g)].map(([, t]) => plain(t)).join('');

// Answers with [{ name, rows: [[cell, ...], ...] }] in the order of the tabs.
export async function sheets(buffer) {
  const files = await unzip(buffer), shared = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([^]*?)<\/si>/g)].map(([, s]) => words(s));
  const links = Object.fromEntries([...(files['xl/_rels/workbook.xml.rels'] ?? '').matchAll(/<Relationship\s[^>]*>/g)].map(([r]) => [r.match(/\sId="([^"]*)"/)?.[1], r.match(/\sTarget="([^"]*)"/)?.[1]]));
  return [...(files['xl/workbook.xml'] ?? '').matchAll(/<sheet\s[^>]*>/g)].map(([tab]) => {
    const target = links[tab.match(/r:id="([^"]*)"/)?.[1]] ?? '', xml = files[target.startsWith('/') ? target.slice(1) : `xl/${target}`] ?? '';
    const rows = [...xml.matchAll(/<row(?:\s[^>]*)?>([^]*?)<\/row>/g)].map(([, row]) => {
      const cells = [];
      for (const [, how, inside] of row.matchAll(/<c(\s[^>]*?)?(?:\/>|>([^]*?)<\/c>)/g)) {
        const column = how?.match(/\sr="([A-Z]+)/)?.[1], i = column ? [...column].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : cells.length, kind = how?.match(/\st="(\w+)"/)?.[1], value = plain(inside?.match(/<v>([^]*?)<\/v>/)?.[1] ?? '');
        if (i < 200) cells[i] = kind === 's' ? shared[value] ?? '' : kind === 'inlineStr' ? words(inside ?? '') : value;
      }
      return Array.from(cells, c => c ?? '');
    });
    return { name: plain(tab.match(/\sname="([^"]*)"/)?.[1] ?? ''), rows };
  });
}
