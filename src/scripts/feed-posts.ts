const DISSOLVE_MS = 240;
const CLOSE_MS = 420;

/** what is still moving, so that a second press takes over from where things are */
let animations: Animation[] = [];
let turn = 0;

function inWindow({ top, bottom }: { top: number; bottom: number }): boolean {
  return bottom > 0 && top < innerHeight;
}

/** Moves the rows from where they were to where they are now; those that travel out of sight aren't followed further. */
function closeUp(rows: HTMLElement[], before: Map<HTMLElement, DOMRect>, easing: string): void {
  for (const row of rows) {
    const old = before.get(row);
    const now = row.getBoundingClientRect();
    if (!old || (!inWindow(old) && !inWindow(now))) continue;
    const moved = Math.max(-innerHeight, Math.min(innerHeight, old.top - now.top));
    if (moved)
      animations.push(row.animate({ transform: [`translateY(${moved}px)`, "none"] }, { duration: CLOSE_MS, easing }));
  }
}

/** Dissolves everything in the feed that isn't a post and lets the posts close up, or brings the rest back. */
export async function narrowToPosts(list: HTMLElement, only: boolean, animated: boolean): Promise<void> {
  const mine = ++turn;
  const rows = [...list.children] as HTMLElement[];
  const posts = rows.filter((row) => row.dataset.activitySource === "bluesky");
  const others = rows.filter((row) => row.dataset.activitySource !== "bluesky");
  const easing = getComputedStyle(list).getPropertyValue("--ease-out").trim() || "ease-out";
  const place = () => new Map(posts.map((row) => [row, row.getBoundingClientRect()]));

  const hidden = list.hasAttribute("data-posts-only");
  let before = place();
  const opacity = new Map(others.map((row) => [row, hidden ? 0 : Number(getComputedStyle(row).opacity)]));
  for (const animation of animations) animation.cancel();
  animations = [];

  if (only && animated && !hidden) {
    animations = others
      .filter((row) => inWindow(row.getBoundingClientRect()))
      .map((row) =>
        row.animate(
          { opacity: [opacity.get(row) ?? 1, 0], filter: ["blur(0)", "blur(6px)"] },
          { duration: DISSOLVE_MS, easing: "ease-out", fill: "forwards" },
        ),
      );
    await Promise.allSettled(animations.map(({ finished }) => finished));
    if (mine !== turn) return;
    before = place();
    for (const animation of animations) animation.cancel();
    animations = [];
  }

  list.toggleAttribute("data-posts-only", only);
  if (!only) {
    for (const row of list.querySelectorAll("[data-posts-page]")) row.remove();
    delete list.dataset.postsCursor;
    delete list.dataset.postsExhausted;
  }
  if (!animated) return;

  closeUp(posts, before, easing);
  if (only) return;
  for (const row of others)
    if (inWindow(row.getBoundingClientRect()))
      animations.push(
        row.animate(
          { opacity: [opacity.get(row) ?? 0, 1], filter: ["blur(6px)", "blur(0)"] },
          { duration: DISSOLVE_MS, delay: hidden ? CLOSE_MS / 3 : 0, easing: "ease-out", fill: "backwards" },
        ),
      );
}
