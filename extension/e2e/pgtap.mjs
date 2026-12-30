// Loads the pgTAP test functions into the "extensions" schema. The npm package is
// only a convenient, version-locked source for the SQL file.
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

export async function loadPgtap(db) {
  const archive = new URL('../node_modules/@electric-sql/pglite-pgtap/dist/pgtap.tar.gz', import.meta.url);
  const sql = findInTar(gunzipSync(await readFile(archive)), /\/pgtap--[\d.]+\.sql$/)
    .replace(/^\\echo.*$/m, '');
  await db.query(`set search_path = extensions; ${sql}; reset search_path;`);
}

function findInTar(tar, pattern) {
  const text = (start, length) => tar.toString('utf8', start, start + length).replace(/\0.*$/s, '').trim();
  for (let at = 0; at + 512 <= tar.length;) {
    const name = [text(at + 345, 155), text(at, 100)].filter(Boolean).join('/');
    const size = parseInt(text(at + 124, 12) || '0', 8);
    if (pattern.test(name)) return tar.toString('utf8', at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`Nothing in the archive matches ${pattern}`);
}
