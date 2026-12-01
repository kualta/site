#!/usr/bin/env python3
"""Publish a local image or video to Instagram by driving the web UI.

Reuses the session saved by instagram_browser_login.py and runs headless by
default. Instagram changes its create-post markup often and A/B tests layouts,
so each step tries several selectors and fails with a clear, actionable message
rather than a raw Playwright error.
"""
import argparse
import json
import os
import re
import time
from pathlib import Path

from browser_publish_verification import (
    classify_instagram_publish_response,
    instagram_new_post_url,
    is_instagram_publish_response,
)
from instagram_browser_lib import (
    HOME_URL,
    emit,
    first_page,
    friendly_error,
    import_playwright,
    is_logged_in,
    launch_persistent,
)

STEP_TIMEOUT_MS = 60_000
MAX_CAROUSEL_ITEMS = 20

# --- diagnostic instrumentation (no effect unless IG_DEBUG_DIR is set) ---
_DEBUG_DIR = os.environ.get("IG_DEBUG_DIR")
_DEBUG_NO_SHARE = os.environ.get("IG_DEBUG_NO_SHARE") == "1"
_dbg_step = [0]


def _dbg(page, name):
    if not _DEBUG_DIR:
        return
    try:
        _dbg_step[0] += 1
        Path(_DEBUG_DIR).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=f"{_DEBUG_DIR}/{_dbg_step[0]:02d}-{name}.png")
        info = page.evaluate(
            """() => {
              const v = document.querySelector('[role=dialog] video') || document.querySelector('video');
              let rect = null, clip = null;
              if (v) {
                const r = v.getBoundingClientRect();
                rect = {w: Math.round(r.width), h: Math.round(r.height), ratio: +(r.width/r.height).toFixed(3)};
                // walk up to the nearest ancestor that CLIPS (overflow hidden) = the crop window
                let p = v.parentElement;
                for (let i=0; i<7 && p; i++) {
                  const cs = getComputedStyle(p);
                  if ((cs.overflow==='hidden'||cs.overflowX==='hidden'||cs.overflowY==='hidden')) {
                    const cr = p.getBoundingClientRect();
                    if (cr.width>200 && cr.height>200 && cr.height < r.height + 2) { clip = {w:Math.round(cr.width), h:Math.round(cr.height), ratio:+(cr.width/cr.height).toFixed(3)}; break; }
                  }
                  p = p.parentElement;
                }
              }
              const dlgs = [...document.querySelectorAll('[role=dialog]')].map(d => (d.innerText||'').replace(/\\s+/g,' ').slice(0,160));
              const crops = [...document.querySelectorAll('[aria-label*="rop"]')].map(e => e.getAttribute('aria-label'));
              return { videoSrc: v && (v.videoWidth+'x'+v.videoHeight), rendered: rect, cropWindow: clip, dialogs: dlgs, cropControls: crops };
            }"""
        )
        print(f"DBG {_dbg_step[0]:02d}-{name}: {info}", flush=True)
    except Exception as exc:
        print(f"DBG {name} capture-error: {exc}", flush=True)


def parse_args():
    parser = argparse.ArgumentParser(description="Publish a local post to Instagram via the web UI.")
    parser.add_argument("--user-data-dir", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--kind", choices=["image", "video", "mixed"], required=True)
    parser.add_argument("--caption", default="")
    parser.add_argument("--cover", default="", help="A JPEG or PNG for a reel's cover")
    parser.add_argument("--location", default="", help="A place to tag, by name")
    parser.add_argument("--headless", choices=["true", "false"], default="true")
    parser.add_argument("--timeout-ms", type=int, default=180_000)

    return parser.parse_args()


def click_first(page, locators, timeout=STEP_TIMEOUT_MS):
    """Clicks the first locator that becomes visible. Returns True on success."""
    for locator in locators:
        try:
            element = locator.first
            element.wait_for(state="visible", timeout=timeout)
            element.click()
            return True
        except Exception:
            continue

    return False


def dismiss_optional_dialog(page):
    """Closes interstitials like the 'video posts are now reels' notice."""
    dismissed = False

    for name in ("OK", "Not Now", "Allow"):
        dialog = page.locator('[role="dialog"]:visible').last
        candidates = [
            dialog.get_by_role("button", name=re.compile(f"^{name}$", re.I)).first,
            dialog.get_by_text(re.compile(f"^{name}$", re.I), exact=True).first,
        ]

        for button in candidates:
            try:
                if button.is_visible(timeout=1500):
                    button.click(timeout=5000, force=True)
                    page.wait_for_timeout(500)
                    dismissed = True
                    break
            except Exception:
                continue

        if dismissed:
            break

    return dismissed


def upload_dialog_open(page, timeout):
    """True once a dialog holding the file picker is on screen."""
    try:
        page.locator('[role="dialog"] input[type="file"]').first.wait_for(state="attached", timeout=timeout)
        return True
    except Exception:
        return False


def open_create_dialog(page):
    # Since 2026-11-30 the left rail's create entry is a "Post" link (overlapping squares), which opens the upload
    # dialog directly. It goes first: click_first waits STEP_TIMEOUT_MS for each locator it tries.
    opened = click_first(
        page,
        [
            page.get_by_role("link", name=re.compile("^Post$", re.I)),
            page.locator('svg[aria-label="New post"]'),
            page.get_by_role("link", name=re.compile("New post", re.I)),
            page.get_by_role("button", name=re.compile("New post", re.I)),
            page.get_by_role("link", name=re.compile("^Create$", re.I)),
            page.get_by_role("button", name=re.compile("^Create$", re.I)),
        ],
    )

    if not opened:
        raise RuntimeError(
            "Could not open the Instagram create menu. Instagram may have changed its layout, "
            "or this session needs Log in to Instagram again."
        )

    # Create now opens the upload dialog directly. Older layouts expand a menu of options
    # (Post, Reel, Story, Live, Ad) whose "Post" entry opens it.
    if upload_dialog_open(page, timeout=5_000):
        return

    opened_post = click_first(
        page,
        [
            page.locator('[aria-label="Post"]'),
            page.get_by_role("link", name=re.compile("^Post$", re.I)),
            page.get_by_role("menuitem", name=re.compile("^Post$", re.I)),
        ],
        timeout=8_000,
    )

    if not opened_post:
        raise RuntimeError(
            "Could not open the Instagram upload dialog from the create menu. Instagram may "
            "have changed its layout."
        )


def attach_media(page, media_path):
    try:
        file_input = page.locator('input[type="file"]').last
        file_input.wait_for(state="attached", timeout=STEP_TIMEOUT_MS)
        file_input.set_input_files(media_path)
    except Exception as exc:
        raise RuntimeError(
            "Could not attach the media file in the Instagram create dialog."
        ) from exc


def share_button(page):
    return page.get_by_role("button", name=re.compile("^Share$", re.I)).first


def is_visible(locator, timeout=1500):
    try:
        return locator.is_visible(timeout=timeout)
    except Exception:
        return False


def advance_to_share(page, on_screen=None):
    """Clicks 'Next' through the crop/edit screens until the Share step appears.

    Instagram varies the number of intermediate screens, so this advances until
    the Share control is visible rather than assuming a fixed count. `on_screen`
    runs on each screen before it is left.
    """
    for _ in range(6):
        dismiss_optional_dialog(page)
        if on_screen:
            on_screen(page)

        if is_visible(share_button(page), timeout=1200):
            return True

        nxt = page.get_by_role("button", name=re.compile("^Next$", re.I)).first

        try:
            nxt.wait_for(state="visible", timeout=8_000)
            nxt.click()
            page.wait_for_timeout(1500)
        except Exception:
            break

    return is_visible(share_button(page), timeout=4_000)


def fill_caption(page, caption):
    if not caption:
        return

    selectors = [
        page.get_by_role("textbox", name=re.compile("caption", re.I)),
        page.locator('div[aria-label^="Write a caption"]'),
        page.locator('textarea[aria-label^="Write a caption"]'),
    ]

    for locator in selectors:
        try:
            box = locator.first
            box.wait_for(state="visible", timeout=8_000)
            box.click()
            page.keyboard.type(caption, delay=2)
            return
        except Exception:
            continue
    # Caption is optional for Instagram; continue without failing the publish.


def cover_step(cover_path, notes):
    """On the reel's Edit screen, the image for Cover photo > Select from computer. Best effort: notes say if it failed."""
    done = []

    def on_screen(page):
        if done or not cover_path:
            return
        if not is_visible(page.get_by_text("Cover photo", exact=True).first, timeout=800):
            return
        done.append(True)
        try:
            image = page.locator('[role="dialog"] input[type="file"][accept*="image"]').last
            image.wait_for(state="attached", timeout=10_000)
            image.set_input_files(cover_path)
            page.wait_for_timeout(2500)
            _dbg(page, "cover-set")
        except Exception as exc:
            notes.append(f"Kept Instagram's own cover: {str(exc).splitlines()[0][:100]}.")

    return on_screen


# Finds the offered place under the location field that best matches the name, ranked as closestPlace in
# browser.mjs ranks them (accents and case aside): exactly the place or its name, then one starting with the name,
# then the shortest containing it; none if no offer is that place. Marks it for a real click and returns its text: a click
# from the page's own script doesn't reach Instagram's handlers.
PICK_PLACE = r"""([place]) => {
  const plain = (t) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
  const field = document.querySelector('input[placeholder="Add location"]');
  if (!field) return null;
  const top = field.getBoundingClientRect().bottom;
  const full = plain(place);
  const name = plain(place.split(",")[0]);
  const offered = [...document.querySelectorAll('[role="dialog"] span')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width && r.top >= top - 2 && r.top < top + 400 && el.children.length === 0 && el.innerText.trim()
      && !el.closest('[contenteditable="true"]');
  });
  if (!offered.length) return null;
  const rank = (el) => {
    const option = plain(el.innerText);
    if (option === full || option === name) return 0;
    if (option.startsWith(name)) return 1 + option.length / 1e4;
    if (option.includes(name)) return 2 + option.length / 1e4;
    return 3;
  };
  const pick = offered.reduce((best, el) => (rank(el) < rank(best) ? el : best), offered[0]);
  // A nearby place is worse than none.
  if (rank(pick) >= 3) return null;
  document.querySelectorAll("[data-publish-place]").forEach((el) => el.removeAttribute("data-publish-place"));
  pick.setAttribute("data-publish-place", "1");
  return pick.innerText.trim();
}"""


def set_location(page, place, notes):
    """On the caption screen: types the place into Add location and picks the closest of Instagram's places."""
    try:
        field = page.get_by_placeholder("Add location", exact=True).first
        field.wait_for(state="visible", timeout=10_000)
        field.click()
        # Instagram searches by name: the part before a comma.
        page.keyboard.type(place.split(",")[0].strip(), delay=60)
        page.wait_for_timeout(3500)
        chosen = page.evaluate(PICK_PLACE, [place])
        if not chosen:
            raise RuntimeError(f"it offered no place named {place.split(',')[0].strip()}")
        page.locator('[data-publish-place="1"]').first.click()
        page.wait_for_timeout(1500)
        return chosen
    except Exception as exc:
        notes.append(f"Posted without a location: {str(exc).splitlines()[0][:100]}.")
        try:
            page.keyboard.press("Escape")
        except Exception:
            pass
        return None


def share_post(page):
    share = share_button(page)

    try:
        share.wait_for(state="visible", timeout=STEP_TIMEOUT_MS)
    except Exception as exc:
        raise RuntimeError("Could not find the Instagram Share button.") from exc

    try:
        share.scroll_into_view_if_needed(timeout=5_000)
    except Exception:
        pass

    try:
        share.click(timeout=10_000)
        return
    except Exception:
        pass

    try:
        share.click(timeout=10_000, force=True)
    except Exception as exc:
        raise RuntimeError(
            "Found the Instagram Share button but could not click it."
        ) from exc


def track_publish_response(response, outcome, kind):
    """Capture Instagram's definitive media configure web response."""
    try:
        method = response.request.method
        url = response.url
    except Exception:
        return

    if not is_instagram_publish_response(url, method):
        return

    try:
        payload = response.json()
    except Exception:
        payload = None

    classified = classify_instagram_publish_response(
        url, method, response.status, payload, kind
    )

    if classified is not None:
        outcome.clear()
        outcome.update(classified)


def share_ui_outcome(page):
    try:
        success = page.get_by_text(
            re.compile("has been shared|post shared|reel shared", re.I)
        ).first
        if success.is_visible(timeout=250):
            return {"ok": True, "message": "Instagram confirmed the post."}
    except Exception:
        pass

    try:
        failure = page.get_by_text(
            re.compile("couldn't share|could not share|try again|went wrong|failed", re.I)
        ).first
        if failure.is_visible(timeout=250):
            message = failure.inner_text(timeout=1000).strip()
            return {"ok": False, "message": message or "Instagram rejected the post."}
    except Exception:
        pass

    return None


def wait_for_share_complete(page, share_dialog, response_outcome, timeout_ms):
    """Wait for Instagram's publish response, with dialog state as a fallback."""
    deadline = time.monotonic() + max(timeout_ms, 10_000) / 1000
    dialog_closed_at = None

    while time.monotonic() < deadline:
        if response_outcome:
            return dict(response_outcome)

        ui_outcome = share_ui_outcome(page)
        if ui_outcome is not None:
            return ui_outcome

        try:
            dialog_visible = share_dialog.is_visible(timeout=250)
        except Exception:
            dialog_visible = False

        if not dialog_visible:
            dialog_closed_at = dialog_closed_at or time.monotonic()
            # Instagram removes the create dialog after a successful share. Wait
            # briefly for the configure response before trusting that fallback.
            if time.monotonic() - dialog_closed_at >= 2:
                return {
                    "ok": True,
                    "message": "Instagram closed the create dialog after sharing.",
                }
        else:
            dialog_closed_at = None

        page.wait_for_timeout(250)

    return {
        "ok": False,
        "uncertain": True,
        "message": (
            "Instagram publish outcome is unknown: no configure response or success UI was "
            "observed. Do not retry automatically; check the profile first."
        ),
    }


def find_new_post(page, started_at):
    """Instagram can confirm a share without the response that carries the link, so read it off the profile."""
    try:
        form = page.evaluate(
            """async () => {
              const response = await fetch('/api/v1/accounts/edit/web_form_data/', {
                headers: { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest' },
              });
              return response.json();
            }"""
        )
        username = (form.get("form_data") or {}).get("username")
        if not username:
            return None
        # A new post can take a moment to reach the grid.
        for _ in range(3):
            page.goto(f"{HOME_URL}{username}/", wait_until="domcontentloaded")
            page.wait_for_timeout(6000)
            links = page.evaluate(
                """() => [...document.querySelectorAll('main a[href*="/reel/"], main a[href*="/p/"]')]
                  .map((link) => link.getAttribute('href'))"""
            )
            url = instagram_new_post_url(links, username, started_at)
            if url:
                return url
    except Exception:
        pass
    return None


def select_reel_aspect_916(page):
    """Force the 9:16 crop so a vertical video posts as a full-bleed reel.

    Instagram's reel crop screen defaults to a 4:5 crop window. The crop selector
    offers Original / 1:1 / 9:16 / 16:9, where the "Crop portrait icon" preset is
    9:16. We open the selector and click 9:16, retrying because the menu can
    render a beat late — if the click is missed, Instagram keeps the 4:5 default
    and the reel ends up cropped. Returns True if 9:16 was selected.
    """
    for _ in range(4):
        opened = False
        for sel in ('svg[aria-label="Select crop"]', '[aria-label="Select crop"]'):
            try:
                crop = page.locator(sel).first
                if crop.is_visible(timeout=3000):
                    crop.click(timeout=5000)
                    page.wait_for_timeout(700)
                    opened = True
                    break
            except Exception:
                continue

        if not opened:
            page.wait_for_timeout(700)
            continue

        try:
            option = page.get_by_role(
                "button", name=re.compile("Crop portrait icon", re.I)
            ).first
            option.wait_for(state="visible", timeout=3000)
            option.click(timeout=5000)
            page.wait_for_timeout(900)
            return True
        except Exception:
            page.wait_for_timeout(500)
            continue

    return False


def select_square_1x1(page):
    """Force a 1:1 (square) crop for Instagram photos.

    Instagram's crop screen already defaults photos to 1:1, but we select it
    explicitly (with retries, since the selector can render a beat late) so a
    square source always posts full-frame and never depends on the default. The
    1:1 preset is the "Crop square icon". If it can't be selected, Instagram's own
    1:1 default still applies — so a square image is never cropped either way.
    """
    for _ in range(4):
        opened = False
        for sel in ('svg[aria-label="Select crop"]', '[aria-label="Select crop"]'):
            try:
                crop = page.locator(sel).first
                if crop.is_visible(timeout=3000):
                    crop.click(timeout=5000)
                    page.wait_for_timeout(700)
                    opened = True
                    break
            except Exception:
                continue

        if not opened:
            page.wait_for_timeout(700)
            continue

        try:
            option = page.get_by_role(
                "button", name=re.compile("Crop square icon", re.I)
            ).first
            option.wait_for(state="visible", timeout=3000)
            option.click(timeout=5000)
            page.wait_for_timeout(900)
            return True
        except Exception:
            page.wait_for_timeout(500)
            continue

    return False


def run_publish(context, args):
    started_at = time.time()
    page = first_page(context)
    page.set_default_timeout(STEP_TIMEOUT_MS)

    try:
        page.goto(HOME_URL, wait_until="domcontentloaded")
    except Exception:
        pass

    page.wait_for_timeout(3000)

    if not is_logged_in(context):
        return {
            "ok": False,
            "signedOut": True,
            "message": "Instagram is signed out. Sign in again from Accounts, then retry.",
        }

    dismiss_optional_dialog(page)
    page.wait_for_timeout(800)
    open_create_dialog(page)
    attach_media(page, args.media)
    page.wait_for_timeout(4000)
    _dbg(page, "after-attach")
    dismiss_optional_dialog(page)

    reels_notice = page.get_by_text(
        re.compile("Video posts are now shared as reels", re.I)
    ).first

    if is_visible(reels_notice, timeout=1500):
        raise RuntimeError(
            "Instagram's reels information dialog is blocking the crop screen. "
            "Close it in a visible browser and try again."
        )

    # Instagram crops by media kind:
    #  - video -> we must EXPLICITLY select 9:16, or the reel is cropped (the crop
    #    screen defaults a 4:5 window over the 9:16 <video>).
    #  - photo or a mixed carousel -> we post 1:1 (square). Instagram already defaults photos to 1:1,
    #    but we select it explicitly so a square source always posts full and never
    #    depends on the default landing right.
    if args.kind == "video":
        select_reel_aspect_916(page)
    else:
        select_square_1x1(page)
    _dbg(page, "pre-advance")

    notes = []
    if not advance_to_share(page, cover_step(args.cover if args.kind == "video" else "", notes)):
        raise RuntimeError(
            "Could not reach the Instagram caption/share screen after attaching media."
        )
    if args.location:
        set_location(page, args.location, notes)
    _dbg(page, "share-screen")

    if _DEBUG_NO_SHARE:
        return {"ok": True, "message": " ".join(["DEBUG: stopped before Share (no post made).", *notes])}

    fill_caption(page, args.caption)
    share_dialog = page.locator('[role="dialog"]:visible').last
    response_outcome = {}
    page.on(
        "response",
        lambda response: track_publish_response(response, response_outcome, args.kind),
    )
    share_post(page)

    outcome = wait_for_share_complete(
        page, share_dialog, response_outcome, args.timeout_ms
    )
    if outcome.get("ok"):
        result = {
            "ok": True,
            "message": " ".join([f"Published with {args.kind}.", *notes]),
        }
        url = outcome.get("url") or find_new_post(page, started_at)
        if url:
            result["url"] = url
        return result

    return {
        "ok": False,
        **({"uncertain": True} if outcome.get("uncertain") else {}),
        "message": outcome.get("message") or "Instagram rejected the post.",
    }


def main():
    args = parse_args()
    media_paths = json.loads(args.media) if args.media.startswith("[") else [args.media]
    args.media = media_paths

    if not all(Path(path).expanduser().is_file() for path in media_paths):
        emit({"ok": False, "message": "Instagram media file was not found."}, 2)
    # A Reel is one video. More than one item makes a carousel, so a reel never becomes one by accident.
    if args.kind == "video" and len(media_paths) != 1:
        emit({"ok": False, "message": "A Reel is one video; nothing was posted."}, 2)
    # The web uploader keeps the first 20 and silently drops the rest.
    if len(media_paths) > MAX_CAROUSEL_ITEMS:
        emit({"ok": False, "message": f"Instagram carousels hold up to {MAX_CAROUSEL_ITEMS} items; nothing was posted."}, 2)

    sync_playwright = import_playwright()
    result = {"ok": False, "message": "Instagram publish did not complete."}

    with sync_playwright() as playwright:
        context = None

        try:
            context = launch_persistent(
                playwright, args.user_data_dir, headless=args.headless == "true"
            )
            result = run_publish(context, args)
        except Exception as exc:
            # Leave a screenshot in the profile folder to debug layout/flow failures.
            try:
                if context is not None and context.pages:
                    shot = Path(args.user_data_dir).expanduser() / "last-error.png"
                    context.pages[0].screenshot(path=str(shot))
            except Exception:
                pass

            result = {"ok": False, "message": friendly_error(exc)}
        finally:
            if context is not None:
                try:
                    context.close()
                except Exception:
                    pass

    emit(result, 0 if result.get("ok") else 1)


if __name__ == "__main__":
    main()
