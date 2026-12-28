/** The post's row in TikTok Studio's list, which holds only the rows near the scroll position. */
export async function studioRow(page, id) {
  await page.goto("https://www.tiktok.com/tiktokstudio/content");
  const posts = page.locator('a[href*="/video/"], a[href*="/photo/"]');
  await posts.first().waitFor({ timeout: 20_000 });
  await posts.first().hover();
  const link = page.locator(`a[href$="/${id}"]`).first();
  const shown = () => posts.evaluateAll((links) => links.map((a) => a.getAttribute("href")).join());
  // The next page of posts takes a moment to load, so the list has ended only once several scrolls change nothing.
  let before = await shown();
  for (let still = 0; still < 5 && !(await link.count()); ) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(700);
    const now = await shown();
    still = now === before ? still + 1 : 0;
    before = now;
  }
  if (!(await link.count())) throw new Error("TikTok Studio doesn't list this post");
  // The row itself, not whatever holds an actions button: TikTok gives some posts none, and the next match is the table.
  return link.locator('xpath=ancestor::*[@data-tt="components_RowLayout_FlexRow"][1]');
}
