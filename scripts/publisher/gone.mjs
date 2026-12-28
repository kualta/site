// What a post's own page says once it no longer exists: the receipt when a reply isn't recognised.
const goneText = {
  twitter: /this page doesn.t exist|this post was deleted|this post is unavailable/i,
  instagram: /this page isn.t available/i,
  tiktok: /(?:video|post) currently unavailable|couldn.t find this (?:video|post)/i,
  youtube:
    /this post (?:isn.t|is not|is no longer) available|this post (?:was|has been) (?:deleted|removed)|this video isn.t available anymore|this video has been removed by the uploader/i,
};
export async function gone(page, platform) {
  if (!goneText[platform]) return false;
  try {
    await page
      .getByText(goneText[platform])
      .first()
      .waitFor({ timeout: 8_000 });
    return true;
  } catch {
    return false;
  }
}
