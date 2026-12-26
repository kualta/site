---
name: crosspost-video
description: Send a finished video, usually an OpenFilm film, to the crossposter at post.kualta.dev with its title, caption, tags and Chinese version already written, so the owner only has to click Publish. Use for /crosspost-video, or when asked to crosspost, post or share a film or video to the socials. It never publishes by itself.
---

# Crosspost a video

The result is a link to the composer with the video attached and every field filled. The person clicks Publish there. Never click it or queue the post for them, even with browser tools available.

## 1. Find the film

Take the first that applies:
- A path the person named. If it's a video rather than a film, skip to step 3.
- The film this conversation worked on.
- The nearest folder above the working directory holding `film.html`.
- `recent[0].path` in `~/.openfilm/studio.json`, the film last opened in Studio.

A folder named `zh` inside a film's folder is that film's Chinese version: the folder above it is the film to post.

## 2. Find the final video

Candidates, where `<name>` is the film's folder name (`013-maybe-later`):
- `<film>/<name>.mp4`, from `openfilm film render`. Each render overwrites it.
- `~/Desktop/<name>*` (`.mp4`, `.mov`, `.webm`), from a Studio export, named like `<name> 9x16 1080p.mp4`. Exports go to whichever folder was chosen for that export, so a file the person points at always wins.

A candidate is fresh when this prints nothing:

    find <film> -type f -newer <video> -not -path '*/.film/*' -not -path '<film>/zh/*' -not -path '<film>/<name>.mp4' -not -path '<film>/<name>-zh.mp4' -not -name .DS_Store

Take the newest fresh candidate. If a fresh 9x16 export and a wider one both exist, take the 9x16 for a film up to three minutes.

If none is fresh, render it with `bun run film render <film> --loudness=-14` in `~/Projects/site` (`npx -y openfilm@latest film render` in the film's folder for a film with no camera clips): being asked to post the film is being asked for the file. Say in your report that you rendered it.

**A Chinese version.** If `<film>/zh` exists, made by the `openfilm-chinese` skill, find its video: `<film>/<name>-zh.mp4`, or a Studio export of it, which Studio names after its folder (`~/Desktop/zh 9x16 1080p.mp4`). It's fresh when `find <film>/zh -type f -newer <video> -not -path '*/.film/*' -not -name .DS_Store` prints nothing. If none is fresh, render it in `<film>/zh` with `npx -y openfilm@latest film render --out ../<name>-zh.mp4`, adding `--subtitles` if it has any `*.zh.vtt` files. Xiaohongshu gets this video and every other destination the original. If `<film>/film.html` is newer than `<film>/zh/film.html`, the original may have changed since it was translated, so say so in your report. Without that folder Xiaohongshu gets the original; don't make a Chinese version unasked.

## 3. See what it is

Look at the file being posted. With `<n>` as its length in seconds divided by 16:

    ffmpeg -v error -i <video> -vf "fps=1/<n>,scale=480:-1,tile=4x4" -frames:v 1 <tmp>/sheet.jpg

Read the sheet. For a film, also read the text in its pages and any speech in `assets/**/*.vtt`. What the person said about the film in this conversation outranks anything you infer.

## 4. Write post.json

Put it in a temp folder, not in the film's folder, which Studio shows to the person.

    {
      "video": "/absolute/path/to/final.mp4",
      "title": "…",
      "caption": "…",
      "short": "…",
      "alt": "…",
      "tags": ["film", "motion"],
      "coverAt": 4.2,
      "location": "Bogotá, Colombia",
      "zh": { "title": "…", "text": "…", "topics": ["短片", "动画"], "location": "波哥大" }
    }

Write every field yourself, from what you saw and what the person said: `title`, `caption`, `alt`, `tags` and `zh`, plus `short` when the caption needs it. Leave none blank, use no placeholders, and don't ask the person to write or confirm them. They'll read them in the composer before they click Publish.

Use the person's own words wherever they gave them. Otherwise match the film's own voice: a joke gets a line that lands like the joke, an explainer a sentence or two on what it shows. No hype, calls to action or "excited to share". Invent nothing: no credits, claims or release details you can't see.

- `title`: up to 100 characters. Goes to YouTube. Specific to this film, the words someone would search for or click.
- `caption`: goes to Instagram, TikTok and YouTube's description. Make the first line work alone, since feeds cut off the rest. No hashtags: `tags` adds them.
- `short`: goes to X, Bluesky and Farcaster instead of the caption. Needed when the caption passes 280 on X (emoji and CJK count 2, links 23), 300 on Bluesky or 1,024 bytes on Farcaster. Otherwise leave it out.
- `alt`: what's on screen, for screen readers on Bluesky and Lens: the subject, what happens and any words shown. Up to 1,000 characters.
- `tags`: without `#`, most important first; letters, digits and `_`. Pick what people search for, the film's specific subject before its general topic. Instagram and TikTok show 5, YouTube 3, Bluesky and Lens hide 8, X and Farcaster none.
- No `<` or `>` in the title or caption: YouTube refuses them.
- `preset` (optional): the tab to open on. Without it, films up to three minutes open on Short-form video (`short`) and longer ones on Long video (`video`).
- `coverAt` or `cover` (optional): the video's cover on YouTube, TikTok, Instagram, Xiaohongshu and Lens; Bluesky, X and Farcaster pick their own frame. `coverAt` is a second of the film whose frame makes the cover, taken from the Chinese version too at the same moment, so Xiaohongshu's shows its own subtitles. `cover` is a path to a JPEG or PNG instead. Give one when the person names a moment or an image, or when the film's first frame is black, a title card or mid-motion; pick a clear, characteristic frame by looking at the contact sheet.
- `location` (optional): a place to tag on Instagram and Xiaohongshu, by name (`"Bogotá, Colombia"`). Each platform tags its own closest match, or none. Only a place the film or the person names.

`zh` is always required, for Xiaohongshu. With a Chinese version, add its path as `"video"` inside `zh`, and write the text about that version. Follow the same rules as the composer's Translate button:
- Natural Simplified Chinese the way Xiaohongshu creators write. Adapt, don't translate word for word.
- `title`: at most 20 Chinese characters, a Latin letter counting half. Main keyword first, at most one emoji.
- `text`: at most 900 characters in short paragraphs, the main keyword in the first sentence.
- No links, phone numbers, email addresses, @handles, QR codes, or names of other platforms. No superlatives such as 最, 第一, 顶级, 唯一.
- `topics`: 3 to 5 short Chinese topics people search on Xiaohongshu, without `#`, most specific first.
- `location` (with a `location` above): the place's Chinese name, as Xiaohongshu lists it (`"波哥大"`). Xiaohongshu finds places by their Chinese names; without one it searches the Latin name and often tags nothing.
- Keep names of people, places and brands recognisable.

## 5. Send it

    node ~/Projects/site/scripts/publisher/cli.mjs draft <post.json>

It prints the link. Then run `open <link>`.

The text is checked against every video destination before the video uploads. An error names what to fix, such as `Bluesky: text is 350/300`: fix `post.json` and run it again.

A video over the 90 MB upload limit is re-encoded to fit. One too long to stay watchable at that size fails and says so: tell the person, since it needs a shorter cut.

`Connect the helper first` means the person has to run `bun run publisher connect` in `~/Projects/site`.

## 6. Report

Give the link, which video files you sent, whether you rendered or re-encoded them, the title and caption as written, and the cover and place you chose, if any. Mention that destinations and YouTube visibility come from the preset saved in the person's browser, and that the draft expires after 31 days.

Once the person has published or scheduled an OpenFilm film, `node ~/Projects/site/scripts/publisher/cli.mjs cleanup <film>` takes its project and the exported clips it was cut from off the laptop, after checking the post is out and the archive holds them (the `openfilm` skill says when). Don't render the film again between the draft and the cleanup: the cleanup finds the post by the render's exact bytes.
