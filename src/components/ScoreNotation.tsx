import { useEffect, useRef, useState, type RefObject } from "react";
import bravuraUrl from "@coderline/alphatab/font/Bravura.woff2?url";

interface Props {
  source: string;
  title: string;
  author: string;
  audioRef: RefObject<HTMLAudioElement | null>;
  onSeek: (seconds: number) => void;
}

/** How far from the left the notes sound: just inside the fade, with the rest of the line to read ahead. */
const playheadOf = (width: number): number => Math.max(width * 0.17, 104);

/** Notation follows the persistent audio element; no synthesizer or second player. */
export function ScoreNotation({ source, title, author, audioRef, onSeek }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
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
      // one line that drifts by, with what is sounding on the left, where the clef fits before it
      settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
      // it has the sky and no more, however low the window is
      settings.display.scale = Math.min(window.innerHeight / 1250, scroller.current.clientWidth < 640 ? 0.6 : 0.72);
      const { clientWidth } = scroller.current;
      settings.display.padding = [playheadOf(clientWidth), 0, clientWidth, 0];
      settings.player.playerMode = alphaTab.PlayerMode.EnabledExternalMedia;
      settings.player.scrollElement = scroller.current;
      settings.player.scrollMode = alphaTab.ScrollMode.Off;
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
      /** Keeps the cursor in its place while it moves, and for a moment after. */
      const follow = () => {
        const cursor = container.current?.querySelector(".at-cursor-beat");
        if (cursor && scroller.current)
          scroller.current.scrollLeft =
            new DOMMatrix(getComputedStyle(cursor).transform).m41 - playheadOf(scroller.current.clientWidth);
        frame = !audio.paused || performance.now() < until ? requestAnimationFrame(follow) : 0;
      };
      const catchUp = () => {
        until = performance.now() + 400;
        if (!frame) frame = requestAnimationFrame(follow);
      };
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
        for (const [event, handler] of Object.entries(listeners)) audio.removeEventListener(event, handler);
        // Destroying the notation must not stop the shared music player.
        output.handler = undefined;
        api.destroy();
      };
      api.error.on(() => {
        if (!disposed) setState("error");
      });
      api.postRenderFinished.on(() => {
        if (!disposed) {
          setState("ready");
          update();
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
        <p className="score-author">{author}</p>
      </header>
      <div
        ref={scroller}
        className="score-scroll"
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
        <div ref={container} className="score-notation" aria-hidden="true" hidden={state === "error"} />
      </div>
    </div>
  );
}
