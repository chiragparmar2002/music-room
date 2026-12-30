// Tries the built extension in real Chrome windows with several people at once.
// The stories do not depend on each other, so they run side by side. To run only
// some of them: npm run test:e2e -- reopening
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { launchPerson, testBuild } from './browser.mjs';
import { startFakeSupabase } from './fake-supabase.mjs';

const supabase = await startFakeSupabase();
await supabase.sql(`insert into public.allowed_signups (entry) values ('company.com')`);

const configFile = join(tmpdir(), `music-room-e2e-${process.pid}.json`);
await writeFile(configFile, JSON.stringify({
  supabaseUrl: supabase.url,
  supabasePublishableKey: 'test-key',
  googleClientId: 'test-client',
  googleAuthUrl: `${supabase.url}/google`,
}));
process.env.MUSIC_ROOM_CONFIG = configFile;
await build({ logLevel: 'error', build: { outDir: testBuild, emptyOutDir: true } });

const stories = {
  async 'three people share a room'(step, person) {
    const [asha, ben, chen] = await Promise.all([person('Asha'), person('Ben'), person('Chen')]);

    step('sign in and create a room');
    await Promise.all([asha, ben, chen].map((one) => one.signIn()));
    await Promise.all([asha, ben, chen].map((one) => one.sees('Your rooms')));
    await asha.screenshot('rooms-empty');
    await asha.type('Create a room', 'Design team');
    await asha.click('Create');
    await asha.sees('Invite people');
    await asha.seesMembers({ Asha: 'Online' });
    const code = await asha.panel.$eval('.code', (element) => element.textContent);
    assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    step('a wrong code gives a clear message');
    await ben.type('Join with an invite', 'WRNG-2345');
    await ben.click('Join');
    await ben.sees('No room uses that code');

    step('join by typing the code, and others see it live');
    await ben.type('Join with an invite', code.toLowerCase());
    await ben.click('Join');
    await asha.seesMembers({ Asha: 'Online', Ben: 'Online' });
    await ben.seesMembers({ Asha: 'Online', Ben: 'Online' });

    step('join by opening an invite link');
    const tab = await chen.browser.newPage();
    await tab.setRequestInterception(true);
    tab.on('request', (request) => (request.url().startsWith('https://www.youtube.com/')
      ? request.respond({ contentType: 'text/html', body: 'YouTube' }) : request.continue()));
    await tab.goto(`https://www.youtube.com/#team-music-room=${code.replace('-', '')}`).catch(() => {});
    await chen.sees('Join a music room', tab);
    await chen.click('Join room', tab);
    await chen.sees("You're in", tab);
    await asha.seesMembers({ Asha: 'Online', Ben: 'Online', Chen: 'Online' });
    await asha.screenshot('room');
    await asha.screenshot('room', 'dark');

    step('closing the side panel shows as offline, reopening as online');
    await ben.closePanel();
    await asha.seesMembers({ Asha: 'Online', Ben: 'Offline', Chen: 'Online' });
    await ben.openPanel();
    await asha.seesMembers({ Asha: 'Online', Ben: 'Online', Chen: 'Online' });

    step('a lost connection comes back with everything that was missed');
    supabase.cutConnections(['Asha', 'Ben', 'Chen']);
    await asha.panel.waitForSelector('.banner');
    await chen.click('Leave room');
    await chen.click('Leave');
    await chen.sees('Your rooms');
    supabase.restoreConnections();
    await asha.seesMembers({ Asha: 'Online', Ben: 'Online' });
    await asha.panel.waitForSelector('.banner', { hidden: true });

    step('a stopped service worker picks up where it was');
    await ben.stopServiceWorker();
    await asha.seesMembers({ Asha: 'Online', Ben: 'Online' });
    await ben.seesMembers({ Asha: 'Online', Ben: 'Online' });
  },

  async 'reopening the side panel always reconnects'(step, person) {
    const fay = await person('Fay');
    await fay.signIn();
    await fay.type('Create a room', 'Solo');
    await fay.click('Create');
    await fay.seesMembers({ Fay: 'Online' });
    const [{ id }] = await supabase.sql(`select id from auth.users where email = 'fay@company.com'`);
    // Reopen at different moments while the old connection is still closing.
    for (const delay of [0, 20, 60, 150, 400]) {
      step(`reopen ${delay} ms after going offline`);
      await fay.closePanel();
      while (supabase.connections(id) > 0) await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setTimeout(resolve, delay));
      await fay.openPanel();
      await fay.seesMembers({ Fay: 'Online' });
      assert.equal(supabase.connections(id), 1);
    }
  },

  async 'only approved people get in'(step, person) {
    const [dev, eve] = await Promise.all([person('Dev'), person('Eve', 'eve@elsewhere.com')]);

    step('someone who is not on the list is refused');
    await eve.signIn();
    await eve.sees("isn't on the approved list");
    assert.deepEqual(await supabase.sql(`select id from auth.users where email = 'eve@elsewhere.com'`), []);

    step('an invite opened before signing in is used afterwards');
    const [{ code }] = await supabase.sql(`
      with room as (insert into public.rooms (name, invite_code) values ('Ops', 'QRST6789') returning id, invite_code),
        state as (insert into public.playback_state (room_id) select id from room)
      select invite_code as code from room`);
    const tab = await dev.browser.newPage();
    await tab.goto(`${dev.extension}/join.html#${code}`);
    await dev.click('Join room', tab);
    await dev.sees('Sign in from the side panel', tab);
    await dev.openPanel();
    await dev.sees('Sign in to join the room');
    await dev.screenshot('sign-in');
    await dev.click('Continue with Google');
    await dev.sees('Ops');
    await dev.seesMembers({ Dev: 'Online' });

    step('someone taken off the list is locked out');
    await supabase.sql(`update auth.users set banned_until = now() + interval '1 day' where email = 'dev@company.com'`);
    await dev.click('Back to your rooms');
    await dev.click('Ops Only you');
    await dev.sees("You're not on the list yet");

    step('signing out returns to the start');
    await dev.click('Use another account');
    await dev.sees('Continue with Google');
  },
};

const results = await Promise.all(Object.entries(stories).filter(([title]) => title.includes(process.argv[2] ?? '')).map(async ([title, story]) => {
  const people = [];
  let current = 'start';
  const began = Date.now();
  try {
    await story((step) => { current = step; }, async (name, email = `${name.toLowerCase()}@company.com`) => {
      const one = await launchPerson(name, email);
      people.push(one);
      return one;
    });
    console.log(`PASS  ${title}  (${((Date.now() - began) / 1000).toFixed(1)}s)`);
    return true;
  } catch (error) {
    console.log(`FAIL  ${title}, at "${current}"\n${error.stack}`);
    for (const { name, panel } of people) {
      const text = await panel?.evaluate(() => document.body.innerHTML).catch(String);
      console.log(`--- ${name}'s panel:\n${text ?? 'closed'}`);
    }
    return false;
  } finally {
    await Promise.all(people.map((one) => one.browser.close()));
  }
}));
await supabase.stop();
process.exitCode = results.every(Boolean) ? 0 : 1;
