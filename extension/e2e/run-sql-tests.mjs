// Runs supabase/tests/*.sql without Docker. Each file gets its own copy of the
// database, so they all run at the same time.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { loadPgtap } from './pgtap.mjs';
import { startDatabase, supabaseDir, withClient } from './local-db.mjs';

const dir = join(supabaseDir, 'tests');
const files = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
const database = await startDatabase();
let failed = false;

try {
  await withClient(database.connection('app'), loadPgtap);
  await withClient(database.connection('postgres'), async (db) => {
    for (const i of files.keys()) await db.query(`create database test_${i} template app`);
  });

  const reports = await Promise.all(files.map(async (file, i) => {
    // pgTAP is already loaded, and is not installed as a real extension here.
    const sql = (await readFile(join(dir, file), 'utf8'))
      .replace(/^create extension if not exists pgtap.*$/m, '');
    try {
      const lines = await withClient(database.connection(`test_${i}`), async (db) => {
        await db.query('set search_path = "$user", public, extensions');
        const results = [await db.query({ text: sql, rowMode: 'array' })].flat();
        return results.flatMap((r) => r.rows ?? []).map(([value]) => String(value ?? ''));
      });
      const planned = Number(lines.find((line) => /^1\.\.\d+$/.test(line))?.slice(3));
      const passed = lines.filter((line) => /^ok /.test(line)).length;
      return { file, ok: passed === planned, passed, planned, problems: lines.filter((line) => /^(not ok|\s*#)/.test(line)) };
    } catch (error) {
      return { file, ok: false, passed: 0, planned: '?', problems: [`${error.message} (near character ${error.position ?? '?'})`] };
    }
  }));

  for (const { file, ok, passed, planned, problems } of reports) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${file}  ${passed}/${planned}`);
    if (!ok) console.log(problems.join('\n'));
    failed ||= !ok;
  }
} finally {
  await database.stop();
}
process.exitCode = failed ? 1 : 0;
