import { expect, type Page, type Request, type Route } from '@playwright/test';
import type { Interview } from '../shared/types';

export async function checkInterviewPerformance(page: Page, origin: string) {
  const sample: Interview = (await (await page.request.get(`${origin}/api/interviews`)).json())[0];
  expect(sample).toBeTruthy();
  const meetings = Array.from({ length: 125 }, (_, index) => ({
    ...sample,
    id: `performance-${index}`,
    company: `Performance company ${String(index).padStart(3, '0')}`,
    role: 'Engineer',
    startsAt: new Date(Date.now() + 3_600_000).toISOString(),
    status: 'SCHEDULED',
    ownerAvatar: '',
  }));
  let interviewRequests = 0;
  let optionRequests = 0;
  const count = (request: Request) => {
    if (new URL(request.url()).pathname === '/api/options') optionRequests++;
  };
  const matches = (url: URL) => url.pathname === '/api/interviews';
  const respond = (route: Route) => {
    interviewRequests++;
    return route.fulfill({ json: meetings });
  };
  page.on('request', count);
  await page.route(matches, respond);
  try {
    await page.goto(`${origin}/interviews`);
    const rows = page.locator('.interview-progress-table tbody tr');
    const pages = page.getByRole('navigation', { name: 'Interview pages' });
    await expect(rows).toHaveCount(50);
    await expect(pages).toContainText('Page 1 of 3');
    await pages.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(pages).toContainText('Page 2 of 3');
    await expect(rows).toHaveCount(50);
    await pages.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(rows).toHaveCount(25);
    const search = page.getByPlaceholder('Search companies, roles, or people…');
    await search.fill('Performance company 124');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Performance company 124');
    await search.fill('');
    await expect(pages).toContainText('Page 1 of 3');
    expect(interviewRequests).toBe(1);
    await page.getByRole('button', { name: 'Schedule interview', exact: true }).click();
    await expect(page.getByRole('dialog').getByLabel('Interview step *')).toBeVisible();
    await page.getByRole('button', { name: 'Close dialog' }).click();
    expect(optionRequests).toBe(1);
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    await expect(page.locator('.week-grid')).toBeVisible();
    await page.getByRole('link', { name: 'Interviews', exact: true }).click();
    await expect(rows).toHaveCount(50);
    expect(interviewRequests).toBe(2); // One full list and one bounded calendar range.
    expect(optionRequests).toBe(1);
  } finally {
    await page.unroute(matches, respond);
    page.off('request', count);
  }
}
