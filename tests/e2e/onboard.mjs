// Walks the required onboarding screen (/mulai) for the signed-in account.
// The browser context must be created with permissions: ['notifications']; nothing is granted here.
// Phones (iPhone, iPad, Android user agents) must also run as the installed app: a phone browser tab
// stays on the install step, so callers emulate standalone display mode before using this helper.
export async function onboard(page) {
  await page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor();
  const main = page.locator('main.onb');
  const platform = await main.getAttribute('data-platform');
  const standalone = await main.getAttribute('data-standalone');
  if (platform !== 'desktop' && standalone !== 'true') {
    throw new Error(
      `onboard(): this page reports a ${platform} phone that is not running as the installed app, so /mulai stays on the install step. ` +
        "Emulate standalone in the context (e.g. an init script making matchMedia('(display-mode: standalone)') match) or use a desktop user agent.",
    );
  }
  // data-step is set once the profile and device checks are done; it names the first open step.
  const step = async () => {
    await page.locator('main.onb[data-step]').waitFor();
    return main.getAttribute('data-step');
  };
  const leave = (name) => page.waitForFunction((n) => document.querySelector('main.onb')?.dataset.step !== n, name);

  if ((await step()) === 'channel') {
    await page.getByRole('button', { name: 'Push', exact: true }).click();
    await leave('channel');
  }
  if ((await step()) === 'push') {
    // The enable button only appears once the async push-support check is done.
    await page.getByRole('button', { name: 'Aktifkan di perangkat ini' }).click();
    await leave('push');
  }
  if ((await step()) === 'offline') {
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Simpan data trip di perangkat' }).click()]);
  }
  await page.locator('main.onb[data-step="done"]').waitFor();
  const next = page.getByRole('button', { name: 'Lanjut', exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Lanjut' && !b.disabled));
  await next.click();
  await page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor({ state: 'detached' });
}
