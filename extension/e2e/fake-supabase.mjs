// A small local stand-in for Supabase and for Google's sign-in page, so tests can
// run several people at once. Calls go to a real Postgres with our real functions
// and access rules. Only the services around the database are imitated.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import pg from 'pg';
import { WebSocketServer } from 'ws';
import { startDatabase } from './local-db.mjs';

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
const jwt = (payload) => `${encode({ alg: 'none', typ: 'JWT' })}.${encode(payload)}.test`;

class HttpError extends Error {
  constructor(status, body) {
    super(body.msg ?? body.message);
    Object.assign(this, { status, body });
  }
}

export async function startFakeSupabase() {
  const database = await startDatabase();
  const pool = new pg.Pool({ ...database.connection('app'), max: 12 });
  const sql = async (text, values) => (await pool.query(text, values)).rows;
  const refreshTokens = new Map();
  /** Names of people whose network is "down". */
  let cutOff = [];
  const nameOf = (request) => /TestUser\/(\w+)\//.exec(request.headers['user-agent'])?.[1];

  /** Runs work as a signed-in person, the way Supabase's API does. */
  async function asUser(userId, work, { rollback = false } = {}) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
      await db.query('set local role authenticated');
      const result = await work(db);
      await db.query(rollback ? 'rollback' : 'commit');
      return result;
    } catch (error) {
      await db.query('rollback');
      throw error;
    } finally {
      db.release();
    }
  }

  // Auth -------------------------------------------------------------------------

  function session(user) {
    const now = Math.floor(Date.now() / 1000);
    const refreshToken = randomUUID();
    refreshTokens.set(refreshToken, user);
    return {
      access_token: jwt({ sub: user.id, email: user.email, role: 'authenticated', exp: now + 3600 }),
      token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refreshToken,
      user: { id: user.id, email: user.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
    };
  }

  async function signInWithIdToken({ id_token, nonce }) {
    const google = decode(id_token);
    if (createHash('sha256').update(nonce ?? '').digest('hex') !== google.nonce) {
      throw new HttpError(400, { code: 400, error_code: 'bad_jwt', msg: 'Nonces mismatch' });
    }
    const [existing] = await sql('select id, email from auth.users where email = $1', [google.email]);
    if (existing) return session(existing);

    const event = { user: { email: google.email, app_metadata: { provider: 'google' } } };
    const [{ answer }] = await sql('select public.before_user_created($1) as answer', [event]);
    if (answer.error) throw new HttpError(answer.error.http_code, { code: answer.error.http_code, msg: answer.error.message });
    const [user] = await sql(
      `insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
       values (gen_random_uuid(), $1, now(), '{"provider": "google"}', $2) returning id, email`,
      [google.email, { full_name: google.name }]);
    return session(user);
  }

  async function handle(request, url, body) {
    const path = url.pathname;
    if (path === '/google') {
      // Each test browser says who it is through its user agent.
      const [, name, email] = /TestUser\/(\w+)\/(\S+)/.exec(request.headers['user-agent']);
      const answer = new URLSearchParams({
        state: url.searchParams.get('state'),
        id_token: jwt({ email, name, nonce: url.searchParams.get('nonce') }),
      });
      return { status: 302, headers: { location: `${url.searchParams.get('redirect_uri')}#${answer}` } };
    }
    if (path === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'id_token') return { body: await signInWithIdToken(body) };
      const user = refreshTokens.get(body.refresh_token);
      if (!user) throw new HttpError(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
      return { body: session(user) };
    }
    if (path === '/auth/v1/logout') return { status: 204 };
    const [, name] = /^\/rest\/v1\/rpc\/(\w+)$/.exec(path) ?? [];
    if (name) {
      const { sub } = decode(request.headers.authorization);
      const args = Object.keys(body ?? {});
      const call = `select public.${name}(${args.map((arg, i) => `${pg.escapeIdentifier(arg)} => $${i + 1}`).join(', ')}) as result`;
      try {
        const { rows } = await asUser(sub, (db) => db.query(call, Object.values(body ?? {})));
        return { body: rows[0].result || null };
      } catch (error) {
        throw new HttpError(error.code === '42501' ? 403 : 400, { code: error.code, message: error.message });
      }
    }
    throw new HttpError(404, { message: `Not imitated: ${path}` });
  }

  const server = createServer(async (request, response) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    try {
      if (request.method === 'OPTIONS') return response.writeHead(204, {
        ...headers, 'access-control-allow-headers': request.headers['access-control-request-headers'] ?? '*',
      }).end();
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      const result = await handle(request, new URL(request.url, 'http://127.0.0.1'), text ? JSON.parse(text) : undefined);
      response.writeHead(result.status ?? 200, { ...headers, 'content-type': 'application/json', ...result.headers });
      response.end(result.body === undefined ? undefined : JSON.stringify(result.body));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('Fake Supabase:', error);
      response.writeHead(error.status ?? 500, { ...headers, 'content-type': 'application/json' });
      response.end(JSON.stringify(error.body ?? { message: String(error) }));
    }
  });

  // Realtime ------------------------------------------------------------------------
  // Messages are [join_ref, ref, topic, event, payload]. A member is one joined socket.

  const sockets = new WebSocketServer({ noServer: true });
  const members = new Set();
  const push = (member, event, payload) => member.socket.send(JSON.stringify([null, null, `realtime:${member.topic}`, event, payload]));
  const others = (topic) => [...members].filter((member) => member.topic === topic);

  server.on('upgrade', (request, socket, head) => {
    if (cutOff.includes(nameOf(request))) return socket.destroy();
    sockets.handleUpgrade(request, socket, head, (ws) => {
      ws.personName = nameOf(request);
      ws.on('message', (data) => void onMessage(ws, JSON.parse(data)).catch((error) => console.error('Fake Realtime:', error)));
      ws.on('close', () => [...members].filter((member) => member.socket === ws).forEach(leave));
    });
  });

  async function mayUse(userId, topic) {
    // Realtime does the same: try the access rules, then undo.
    return asUser(userId, async (db) => {
      await db.query(`select set_config('realtime.topic', $1, true)`, [topic]);
      await db.query('savepoint start');
      const write = await db.query(`insert into realtime.messages (topic, extension) values ($1, 'presence')`, [topic]).then(() => true, () => false);
      if (!write) await db.query('rollback to start');
      const cheat = await db.query(`insert into realtime.messages (topic, extension) values ($1, 'broadcast')`, [topic]).then(() => true, () => false);
      if (cheat) throw new Error('Members must not be able to send broadcasts');
      return write;
    }, { rollback: true });
  }

  async function onMessage(socket, [joinRef, ref, fullTopic, event, payload]) {
    const reply = (status, response = {}) => socket.send(JSON.stringify([joinRef, ref, fullTopic, 'phx_reply', { status, response }]));
    if (event === 'heartbeat') return reply('ok');
    const topic = fullTopic.replace(/^realtime:/, '');
    const member = others(topic).find((one) => one.socket === socket);

    if (event === 'phx_join') {
      const userId = payload.access_token && decode(payload.access_token).sub;
      if (!payload.config.private || !userId || !(await mayUse(userId, topic))) {
        return reply('error', { reason: 'Unauthorized: You do not have permissions to read from this Channel topic' });
      }
      const joined = { socket, topic, key: payload.config.presence.key, meta: null };
      members.add(joined);
      reply('ok', { postgres_changes: [] });
      const state = {};
      for (const { key, meta } of others(topic)) if (meta) (state[key] ??= { metas: [] }).metas.push(meta);
      push(joined, 'presence_state', state);
    } else if (event === 'presence' && member) {
      reply('ok');
      const before = member.meta;
      member.meta = payload.event === 'track' ? { phx_ref: randomUUID(), ...payload.payload } : null;
      presenceChanged(member, before);
    } else if (event === 'phx_leave' && member) {
      leave(member);
      reply('ok');
    } else if (event !== 'access_token') {
      reply('ok');
    }
  }

  function leave(member) {
    members.delete(member);
    const before = member.meta;
    member.meta = null;
    if (before) presenceChanged(member, before);
  }

  function presenceChanged({ topic, key, meta }, before) {
    const diff = {
      joins: meta ? { [key]: { metas: [meta] } } : {},
      leaves: before ? { [key]: { metas: [before] } } : {},
    };
    for (const member of others(topic)) push(member, 'presence_diff', diff);
  }

  const listener = await pool.connect();
  await listener.query('listen realtime');
  listener.on('notification', ({ payload: text }) => {
    const { topic, event, payload } = JSON.parse(text);
    for (const member of others(topic)) push(member, 'broadcast', { type: 'broadcast', event, payload });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    sql,
    /** How many live connections someone has. */
    connections: (userId) => [...members].filter((member) => member.key === userId).length,
    /** Cuts these people's live connections, and keeps them cut until restored. */
    cutConnections(names) {
      cutOff = names;
      for (const socket of sockets.clients) if (names.includes(socket.personName)) socket.terminate();
    },
    restoreConnections() {
      cutOff = [];
    },
    async stop() {
      for (const socket of sockets.clients) socket.terminate();
      server.closeAllConnections();
      server.close();
      listener.release(true);
      await pool.end();
      await database.stop();
    },
  };
}
