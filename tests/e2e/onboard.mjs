// Walks the required onboarding screen (/mulai) for the signed-in account.
// The browser context must be created with permissions: ['notifications']; nothing is granted here.
export async function onboard(page) {
  await page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor();
  const push = page.getByRole('button', { name: 'Push', exact: true });
  if (await push.count()) await push.click();
  // The enable button only appears once the async push-support check is done.
  await page.getByText('Memeriksa browser ini…').waitFor({ state: 'detached' });
  const enable = page.getByRole('button', { name: 'Aktifkan di perangkat ini' });
  if (await enable.count()) {
    await enable.click();
    // While busy the same button reads "Meminta izin…"; the reload below must wait until it is gone.
    await page.getByRole('button', { name: /^(Aktifkan di perangkat ini|Meminta izin…)$/ }).waitFor({ state: 'detached' });
  }
  const save = page.getByRole('button', { name: 'Simpan data trip di perangkat' });
  if (await save.count()) await Promise.all([page.waitForEvent('load'), save.click()]);
  const next = page.getByRole('button', { name: 'Lanjut', exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Lanjut' && !b.disabled));
  await next.click();
  await page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor({ state: 'detached' });
}
