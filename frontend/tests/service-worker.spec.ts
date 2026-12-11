import { expect, test } from '@playwright/test';

test('serves the cached application shell offline and recovers on reconnection', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('app-root')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.register('/ngsw-worker.js'));
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.reload();
  await expect(page.locator('app-root')).toBeVisible();

  await context.setOffline(true);
  await page.reload();

  await expect(page.locator('app-root')).toBeVisible();
  await expect(page.locator('.offline-banner')).toContainText('Sin conexión');

  await context.setOffline(false);
  await expect(page.locator('.offline-banner')).toHaveCount(0);
});

test('clears an expired session when the API responds with 401', async ({ page }) => {
  await page.addInitScript(() => {
    const payload = btoa(JSON.stringify({ role: 'customer', exp: Math.floor(Date.now() / 1000) + 600 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const token = `header.${payload}.signature`;
    localStorage.setItem('reservorio_customer_jwt', token);
    localStorage.setItem('reservorio_session_contexts', JSON.stringify([{ contextKey: token, role: 'customer' }]));
    localStorage.setItem('reservorio_active_context', token);
  });
  await page.route('**/api/businesses**', route =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Token expirado' }),
    })
  );

  const request = page.waitForRequest(req => req.url().includes('/api/businesses') && req.method() === 'GET');
  const toastVisible = expect(page.getByText('Token expirado')).toBeVisible();
  const navigation = page.goto('/');
  await Promise.all([navigation, request]);
  expect((await request).headers()['x-auth-context']).toBe(`header.${payload}.signature`);
  await toastVisible;
  await expect.poll(() => page.evaluate(() => localStorage.getItem('reservorio_customer_jwt'))).toBeNull();
  await expect(page.getByRole('heading', { name: 'Negocios disponibles' })).toBeVisible();
});
