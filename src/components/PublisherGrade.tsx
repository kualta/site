import { Button } from "@/components/arc/button/button";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { GRADE_APP } from "@/lib/publisher/archive-view";
import { wholePercent } from "@/lib/publisher/title";

/** How long the grade app gets to say it's there before the tab says it can't be reached. */
const PATIENCE = 8000;

interface Props {
  /** A clip to open, from the Footage tab; `n` tells the same clip asked for twice apart. */
  open: { clip: string; n: number } | null;
  /** The tab is the one shown: the app stays loaded behind the others. */
  active: boolean;
  /** How far the app's offload or export is, in percent, for the page's title; null with neither. */
  onProgress: (percent: number | null) => void;
  /** Opens the Footage tab at This Mac, which the app's status line links to for how its offload stands. */
  onFootage: () => void;
}

const theme = () => (document.documentElement.classList.contains("dark") ? "dark" : "light");

/**
 * The composer's Grade tab: the grade app on the Mac, in a frame. It stays a local app: the frame loads it from there, so
 * it reads the card and ~/Movies itself, previews on this browser's GPU and exports with ffmpeg on the Mac, as it does in
 * a tab of its own. Chrome asks once to let post.kualta.dev reach this
 * device (the frame is allowed local network access). Away from the Mac, or until that's allowed, it says so.
 */
export default function PublisherGrade({ open, active, onProgress, onFootage }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "away">("loading");
  const [attempt, setAttempt] = useState(0);
  // The composer's light or dark and the first clip asked for go in the address, set once in the browser; later clips
  // and themes go by message, so the app isn't loaded again. With the theme known from the start, the frame is never
  // drawn opaque in the other one before the app hears it.
  const [src, setSrc] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address is the first clip's, set once
  useEffect(() => {
    setSrc(`${GRADE_APP}/?theme=${theme()}${open ? `#clip=${encodeURIComponent(open.clip)}` : ""}`);
  }, []);
  const post = (message: unknown) => frame.current?.contentWindow?.postMessage(message, GRADE_APP);
  // The latest, for the listener set up once an attempt.
  const footage = useRef(onFootage);
  footage.current = onFootage;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt is the trigger to wait again
  useEffect(() => {
    setState("loading");
    const hear = (event: MessageEvent) => {
      if (event.origin !== GRADE_APP || event.source !== frame.current?.contentWindow) return;
      const { type, offload, export: exported } = event.data ?? {};
      // The offload first, as in the app's own status line.
      if (type === "grade-progress") onProgress(wholePercent(offload) ?? wholePercent(exported));
      if (type === "grade-footage") footage.current();
      if (type !== "grade-ready") return;
      setState("ready");
      post({ type: "theme", theme: theme() });
    };
    window.addEventListener("message", hear);
    const timer = window.setTimeout(() => setState((now) => (now === "ready" ? now : "away")), PATIENCE);
    return () => {
      window.removeEventListener("message", hear);
      clearTimeout(timer);
      onProgress(null);
    };
  }, [attempt]);

  // The composer's light or dark, as it changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: post reads the frame itself
  useEffect(() => {
    if (state !== "ready") return;
    const observer = new MutationObserver(() => post({ type: "theme", theme: theme() }));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [state]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: post reads the frame itself
  useEffect(() => {
    if (state === "ready" && open) post({ type: "open", clip: open.clip });
  }, [open, state]);

  // While the tab is shown, the app fills the window below the tabs, edge to edge, and the page doesn't scroll
  // (publisher.css): back at the top, it starts where the tabs end.
  useLayoutEffect(() => {
    if (!active) return;
    window.scrollTo(0, 0);
    const fit = () => {
      const tabs = document.querySelector(".publisher-tabs")?.getBoundingClientRect();
      if (tabs) box.current?.style.setProperty("--grade-top", `${Math.round(tabs.bottom)}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [active]);

  return (
    <section ref={box} className="publisher-grade" aria-label="Grade">
      {state === "away" && (
        <div className="publisher-grade-away" role="status">
          <p>The grade app runs on the Mac. Open this tab there, and allow local network access if Chrome asks.</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {src && (
        <iframe
          key={attempt}
          ref={frame}
          src={src}
          title="Grade app"
          allow="local-network-access; fullscreen"
          hidden={state === "away"}
        />
      )}
    </section>
  );
}
