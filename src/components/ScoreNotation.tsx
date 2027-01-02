import { useEffect, useRef, useState, type RefObject } from "react";
import bravuraUrl from "@coderline/alphatab/font/Bravura.woff2?url";

interface Props {
  source: string;
  title: string;
  author: string;
  year: string;
  audioRef: RefObject<HTMLAudioElement | null>;
  onSeek: (seconds: number) => void;
  /** a page of lines instead of a single one that slides by */
  isSheet: boolean;
}

/** How far from the left the first notes are: just inside the fade, with the clef before them. */
const marginOf = (width: number): number => Math.max(width * 0.17, 104);
/** How fast the score glides to a place it didn't play its way to. */
const GLIDE = 5;
/** A cursor that moves further than this at once, in pixels, has jumped. */
const JUMP = 16;
/** How long the score stays where a reader scrolled it while it plays, in milliseconds. */
const READING = 4000;

/** Notation follows the persistent audio element; no synthesizer or second player. */
export function ScoreNotation({ source, title, author, year, audioRef, onSeek, isSheet }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;
  const sheetRef = useRef(isSheet);
  const arrangeRef = useRef<(() => void) | undefined>(undefined);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  /** being laid out again, which is not for showing */
  const [isTurning, setIsTurning] = useState(false);
  const [tempo, setTempo] = useState<{ bpm: number; mark: string }>();
  useEffect(() => {
    const abort = new AbortController();
    let disposed = false;
    let cleanup = () => {};
    setState("loading");
    async function load() {
      const [alphaTab, response] = await Promise.all([
        import("@coderline/alphatab"),
        fetch(source, { signal: abort.signal }),
      ]);
      if (!response.ok) throw new Error("Score could not be loaded");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (disposed || !container.current || !scroller.current || !audioRef.current) return;
      const audio = audioRef.current;
      const settings = new alphaTab.Settings();
      settings.core.useWorkers = false;
      settings.core.smuflFontSources = new Map([[alphaTab.FontFileFormat.Woff2, bravuraUrl]]);
      settings.display.staveProfile = alphaTab.StaveProfile.Score;
      for (const element of [
        alphaTab.NotationElement.ScoreTitle,
        alphaTab.NotationElement.ScoreSubTitle,
        alphaTab.NotationElement.ScoreArtist,
        alphaTab.NotationElement.ScoreWords,
        alphaTab.NotationElement.ScoreMusic,
        alphaTab.NotationElement.ScoreWordsAndMusic,
        alphaTab.NotationElement.EffectTempo,
      ]) {
        settings.notation.elements.set(element, false);
      }
      const fit = ({ clientWidth, clientHeight }: HTMLElement) => {
        const isNarrow = clientWidth < 640;
        const { display } = settings;
        if (sheetRef.current) {
          display.layoutMode = alphaTab.LayoutMode.Page;
          display.scale = isNarrow ? 0.6 : 0.85;
          display.padding = [0, clientHeight * 0.06, 0, clientHeight * 0.2];
        } else {
          display.layoutMode = alphaTab.LayoutMode.Horizontal;
          // it has the sky and no more, however low the window is
          display.scale = Math.min(window.innerHeight / 1250, isNarrow ? 0.6 : 0.72);
          display.padding = [marginOf(clientWidth), 0, marginOf(clientWidth), 0];
        }
      };
      fit(scroller.current);
      settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
      settings.player.scrollElement = scroller.current;
      settings.player.scrollMode = alphaTab.ScrollMode.Off;
      // a click is ours to handle: a line that moves under the pointer would make a selection of every one
      settings.player.enableUserInteraction = false;
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
      // written over the first note, as it is on paper
      const first = score.tracks[0].staves[0].bars[0].voices[0].beats[0];
      setTempo({ bpm: Math.round(score.tempo), mark: score.tempoLabel || first.text || "" });
      first.text = null;
      score.stylesheet.barNumberDisplay = alphaTab.model.BarNumberDisplay.Hide;
      const api = new alphaTab.AlphaTabApi(container.current, settings);
      const output = api.player!.output as import("@coderline/alphatab").synth.IExternalMediaSynthOutput;
      let ready = false;
      let updatingFromAudio = false;
      output.handler = {
        get backingTrackDuration() {
          return Number.isFinite(audio.duration) ? audio.duration * 1000 : 0;
        },
        get playbackRate() {
          return audio.playbackRate;
        },
        set playbackRate(value) {
          if (audio.playbackRate !== value) audio.playbackRate = value;
        },
        get masterVolume() {
          return audio.volume;
        },
        set masterVolume(value) {
          if (audio.volume !== value) audio.volume = value;
        },
        seekTo(milliseconds) {
          if (ready && !updatingFromAudio) seekRef.current((milliseconds * audio.playbackRate) / 1000);
        },
        play() {
          if (ready && audio.paused) void audio.play().catch(() => api.pause());
        },
        pause() {
          if (ready && !audio.paused) audio.pause();
        },
      };
      let timer = 0;
      let frame = 0;
      let until = 0;
      let last = 0;
      /** where the score should be, or nothing until it is known */
      let goal: number | undefined;
      /** how far from there it still is, and how fast that changes */
      let off = 0;
      let speed = 0;
      /** until when a reader has it, if one does */
      let readUntil: number | undefined;
      const isStill = matchMedia("(prefers-reduced-motion: reduce)");

      /** Where the score is scrolled to when what sounds is in the middle, or as near to it as either end allows. */
      const middle = (box: HTMLElement): number => {
        const cursor = container.current?.querySelector(".at-cursor-beat")?.getBoundingClientRect();
        if (!cursor) return 0;
        const from = box.getBoundingClientRect();
        const [at, most] = sheetRef.current
          ? [
              cursor.top + cursor.height / 2 - from.top + box.scrollTop - box.clientHeight / 2,
              box.scrollHeight - box.clientHeight,
            ]
          : [cursor.left - from.left + box.scrollLeft - box.clientWidth / 2, box.scrollWidth - box.clientWidth];
        return Math.min(Math.max(at, 0), most);
      };
      /** Keeps up with the cursor while it moves, and glides after it when it jumps. */
      const follow = (now: number) => {
        const box = scroller.current;
        if (!box) return;
        const elapsed = Math.min((now - last) / 1000, 0.05);
        last = now;
        const next = middle(box);
        if (goal !== undefined && Math.abs(next - goal) > JUMP) off += goal - next;
        goal = next;
        if (readUntil !== undefined && !audio.paused && now > readUntil) readUntil = undefined;
        if (readUntil !== undefined) {
          off = (sheetRef.current ? box.scrollTop : box.scrollLeft) - goal;
          speed = 0;
        } else {
          const pull = speed + GLIDE * off;
          const fades = isStill.matches ? 0 : Math.exp(-GLIDE * elapsed);
          off = (off + pull * elapsed) * fades;
          speed = (speed - GLIDE * pull * elapsed) * fades;
          box.scrollTo({ [sheetRef.current ? "top" : "left"]: goal + off, behavior: "instant" });
        }
        point();
        const isMoving = !audio.paused || now < until || Math.abs(off) > 0.5;
        frame = isMoving && (readUntil === undefined || !audio.paused) ? requestAnimationFrame(follow) : 0;
      };
      const catchUp = (wait = 400) => {
        until = Math.max(until, performance.now() + wait);
        if (frame) return;
        last = performance.now();
        frame = requestAnimationFrame(follow);
      };
      const read = (event: Event) => {
        if (event instanceof WheelEvent) {
          const [by, at] = sheetRef.current ? [event.deltaY, box.scrollTop] : [event.deltaX, box.scrollLeft];
          if (!by || (by < 0 && at <= 0)) return;
        }
        // known once every listener has had it: the swipe that opened the sheet doesn't also scroll it
        setTimeout(() => {
          if (disposed || event.defaultPrevented) return;
          readUntil = performance.now() + READING;
          catchUp();
        });
      };

      /** where the mouse is, and the beat under it */
      let mouse: { x: number; y: number } | undefined;
      let pointed: import("@coderline/alphatab").model.Beat | undefined;
      const beatAt = (x: number, y: number) => {
        const from = container.current?.querySelector(".at-surface")?.getBoundingClientRect();
        return from && api.boundsLookup?.getBeatAtPos(x - from.left, y - from.top);
      };
      /** Lights up what a click would play from, in both hands. */
      const point = () => {
        const beat = (mouse && beatAt(mouse.x, mouse.y)) ?? undefined;
        if (beat === pointed) return;
        pointed = beat;
        const notes = container.current;
        for (const old of notes?.querySelectorAll(".is-pointed") ?? []) old.classList.remove("is-pointed");
        notes?.classList.toggle("can-play", beat !== undefined);
        if (!notes || !beat) return;
        for (const staff of score.tracks[0].staves)
          for (const voice of staff.bars[beat.voice.bar.index].voices)
            for (const { id, playbackStart } of voice.beats)
              if (playbackStart === beat.playbackStart)
                for (const part of notes.getElementsByClassName(`b${id}`)) part.classList.add("is-pointed");
      };
      const hover = ({ clientX, clientY, pointerType }: PointerEvent) => {
        mouse = pointerType === "mouse" ? { x: clientX, y: clientY } : undefined;
        point();
      };
      const leave = () => {
        mouse = undefined;
        point();
      };
      const playFrom = ({ clientX, clientY }: MouseEvent) => {
        const beat = beatAt(clientX, clientY);
        if (beat && api.tickCache) api.tickPosition = api.tickCache.getBeatStart(beat);
      };
      const box = scroller.current;
      const gestures = { wheel: read, touchmove: read, pointermove: hover, pointerleave: leave, click: playFrom };
      for (const [event, handler] of Object.entries(gestures))
        box.addEventListener(event, handler as EventListener, { passive: true });
      const update = () => {
        if (api.endTime <= 0) return;
        // Let the MP3 ring out and advance the queue itself. Reaching alphaTab's
        // musical end would otherwise stop and rewind the shared audio element.
        output.updatePosition(Math.min((audio.currentTime / audio.playbackRate) * 1000, api.endTime - 1));
      };
      const play = () => {
        window.clearInterval(timer);
        update();
        catchUp();
        api.play();
        timer = window.setInterval(update, 50);
      };
      const pause = () => {
        window.clearInterval(timer);
        api.pause();
        update();
      };
      const volume = () => {
        if (api.masterVolume !== audio.volume) api.masterVolume = audio.volume;
      };
      const rate = () => {
        if (api.playbackSpeed !== audio.playbackRate) api.playbackSpeed = audio.playbackRate;
        update();
      };
      const seeked = () => {
        if (api.endTime <= 0) return;
        // Mark a real seek so alphaTab renders and reveals distant systems too.
        updatingFromAudio = true;
        try {
          api.timePosition = Math.min((audio.currentTime / audio.playbackRate) * 1000, api.endTime - 1);
        } finally {
          updatingFromAudio = false;
        }
        update();
        readUntil = undefined;
        catchUp();
      };
      const listeners = {
        play,
        pause,
        ended: pause,
        timeupdate: update,
        seeked,
        volumechange: volume,
        ratechange: rate,
      };
      for (const [event, handler] of Object.entries(listeners)) audio.addEventListener(event, handler);
      cleanup = () => {
        window.clearInterval(timer);
        cancelAnimationFrame(frame);
        resized.disconnect();
        window.clearTimeout(resizing);
        arrangeRef.current = undefined;
        for (const [event, handler] of Object.entries(gestures))
          box.removeEventListener(event, handler as EventListener);
        for (const [event, handler] of Object.entries(listeners)) audio.removeEventListener(event, handler);
        // Destroying the notation must not stop the shared music player.
        output.handler = undefined;
        api.destroy();
      };
      const arrange = () => {
        if (disposed) return;
        setIsTurning(true);
        fit(box);
        pointed = undefined;
        api.updateSettings();
        api.render();
      };
      arrangeRef.current = arrange;
      let width = box.clientWidth;
      let resizing = 0;
      const resized = new ResizeObserver(() => {
        if (box.clientWidth === width) return;
        width = box.clientWidth;
        window.clearTimeout(resizing);
        resizing = window.setTimeout(arrange, 200);
      });
      resized.observe(box);
      api.error.on(() => {
        if (!disposed) setState("error");
      });
      api.postRenderFinished.on(() => {
        if (!disposed) {
          setState("ready");
          // where it was has no meaning on a sheet laid out anew
          goal = undefined;
          off = 0;
          speed = 0;
          readUntil = undefined;
          box.scrollTo({ top: 0, left: 0, behavior: "instant" });
          if (ready) seeked();
          else update();
          // the cursor takes a while to find its place on a whole sheet
          catchUp(2000);
          setIsTurning(false);
        }
      });
      api.playerReady.on(() => {
        // MIDI loading fires readiness before completing its transport reset.
        // Connect on the next microtask so those initialization seeks cannot
        // rewind audio that was already playing on another page.
        queueMicrotask(() => {
          if (disposed) return;
          volume();
          rate();
          ready = true;
          if (!audio.paused) play();
          else update();
          catchUp();
        });
      });
      api.renderScore(score);
    }
    void load().catch((error) => {
      if (!disposed) {
        console.error("Score rendering failed", error);
        setState("error");
      }
    });
    return () => {
      disposed = true;
      abort.abort();
      cleanup();
    };
  }, [source, audioRef, attempt]);

  useEffect(() => {
    if (sheetRef.current === isSheet) return;
    sheetRef.current = isSheet;
    arrangeRef.current?.();
  }, [isSheet]);

  return (
    <div className="score-player">
      <header className="score-heading">
        <h2>{title}</h2>
        <p className="score-tempo">
          {tempo && (
            <>
              {tempo.mark && <em>{tempo.mark}</em>}
              <span aria-label={`${tempo.bpm} beats per minute`}>♩ = {tempo.bpm}</span>
            </>
          )}
        </p>
        <p className="score-author">
          {author}, {year}
        </p>
      </header>
      <div
        ref={scroller}
        className="score-scroll"
        data-score-scroll
        tabIndex={0}
        role="region"
        aria-label={`${title} sheet music`}
        aria-busy={state === "loading"}
      >
        {state === "loading" && (
          <p className="score-message" role="status">
            Loading score…
          </p>
        )}
        {state === "error" && (
          <div className="score-message" role="alert">
            The score couldn’t be displayed.{" "}
            <button type="button" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </button>
          </div>
        )}
        <div
          ref={container}
          className={`score-notation ${isTurning ? "is-turning" : ""}`}
          aria-hidden="true"
          hidden={state === "error"}
        />
      </div>
    </div>
  );
}
