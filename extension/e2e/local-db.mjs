// Starts a throwaway Postgres 17 with our migrations applied.
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const here = fileURLToPath(new URL('.', import.meta.url));
export const supabaseDir = join(here, '..', '..', 'supabase');

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function startDatabase() {
  const port = await freePort();
  const log = [];
  const server = new EmbeddedPostgres({
    databaseDir: await mkdtemp(join(tmpdir(), 'music-room-db-')),
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-sync'],
    // Speed over safety: this data is thrown away.
    postgresFlags: ['-c', 'fsync=off', '-c', 'full_page_writes=off', '-c', 'listen_addresses=127.0.0.1'],
    onLog: (line) => log.push(String(line)),
    onError: (line) => log.push(String(line)),
  });
  const connection = (database) => ({
    host: '127.0.0.1', port, user: 'postgres', password: 'postgres', database,
  });

  try {
    await server.initialise();
    await server.start();
    await withClient(connection('postgres'), (db) => db.query('create database app'));
    await withClient(connection('app'), async (db) => {
      await db.query(await readFile(join(here, 'supabase-stand-in.sql'), 'utf8'));
      const dir = join(supabaseDir, 'migrations');
      for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
        try {
          await db.query(`begin;\n${await readFile(join(dir, file), 'utf8')}\ncommit;`);
        } catch (error) {
          throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
        }
      }
    });
  } catch (error) {
    await server.stop().catch(() => {});
    error.message += `\n${log.slice(-5).join('\n')}`;
    throw error;
  }
  return { connection, stop: () => server.stop() };
}

export async function withClient(config, work) {
  const client = new pg.Client(config);
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
