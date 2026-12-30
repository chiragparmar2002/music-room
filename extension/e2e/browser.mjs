// One Chrome per person, each with its own profile and the test build loaded.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const testBuild = fileURLToPath(new URL('../dist-e2e/', import.meta.url));
const screenshots = fileURLToPath(new URL('../dist-e2e-screenshots/', import.meta.url));

export async function launchPerson(name, email) {
  const browser = await puppeteer.launch({
    channel: 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
    pipe: true,
    enableExtensions: [testBuild],
    args: [`--user-agent=TestUser/${name}/${email}`, '--no-first-run', ...(process.env.CI ? ['--no-sandbox'] : [])],
  });
  const worker = () => browser.waitForTarget(
    (target) => target.type() === 'service_worker' && target.url().endsWith('/background.js'), { timeout: 10_000 });
  const extension = (await worker()).url().replace('/background.js', '');

  const person = {
    name,
    browser,
    extension,
    panel: null,
    /** The side panel's page, opened as a tab. It behaves the same. */
    async openPanel() {
      person.panel = await browser.newPage();
      person.panel.setDefaultTimeout(8_000);
      await person.panel.setViewport({ width: 360, height: 640 });
      await person.panel.goto(`${extension}/sidepanel.html`);
    },
    async closePanel() {
      await person.panel.close();
      person.panel = null;
    },
    async click(text, page = person.panel) {
      await page.bringToFront(); // Chrome pauses tabs in the background
      await page.locator(`::-p-aria([name="${text}"][role="button"])`).click();
    },
    type: (label, text) => person.panel.locator(`::-p-aria([name="${label}"][role="textbox"])`).fill(text),
    async sees(text, page = person.panel) {
      await page.waitForFunction((wanted) => document.body.innerText.includes(wanted), {}, text).catch(async () => {
        throw new Error(`${name} never saw "${text}". On screen:\n${await page.evaluate(() => document.body.innerText)}`);
      });
    },
    async signIn() {
      await person.openPanel();
      await person.click('Continue with Google');
    },
    /** Who the member list shows, such as { Asha: 'Online', Ben: 'Offline' }. */
    members: () => person.panel.$$eval('section .list li', (rows) => Object.fromEntries(rows.map((row) => [
      row.querySelector('.grow').firstChild.textContent, row.querySelector('.status').textContent]))),
    async seesMembers(expected) {
      const wanted = JSON.stringify(Object.entries(expected).sort());
      let shown;
      for (const end = Date.now() + 12_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
        shown = JSON.stringify(Object.entries(await person.members()).sort());
        if (shown === wanted) return;
      }
      throw new Error(`${name} should see ${wanted}, but sees ${shown}`);
    },
    /** What Chrome does to an idle or crashed service worker. */
    async stopServiceWorker() {
      const target = await worker();
      const session = await person.panel.createCDPSession();
      await session.send('ServiceWorker.enable').catch(() => {});
      await (await target.worker()).close();
      await session.detach();
    },
    async screenshot(file, scheme = 'light') {
      await mkdir(screenshots, { recursive: true });
      await person.panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await person.panel.screenshot({ path: `${screenshots}${file}-${scheme}.png` });
    },
  };
  return person;
}
