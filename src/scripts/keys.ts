import type { Way } from "@/lib/site-map";
import { EDITABLE } from "./vertical-stops";

const WAYS: Record<string, Way> = {
  ArrowLeft: "left",
  ArrowDown: "down",
  ArrowUp: "up",
  ArrowRight: "right",
  h: "left",
  j: "down",
  k: "up",
  l: "right",
};

/** The way an arrow, or its letter in vim, points. */
export function wayOf({ key }: KeyboardEvent): Way | undefined {
  return WAYS[key.length === 1 ? key.toLowerCase() : key];
}

/** Whether a key is the page's to act on: nothing has handled it, is being typed in, or is open over the page. */
export function isForPage(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (event.target instanceof Element && event.target.closest(EDITABLE)) return false;
  return !document.querySelector("dialog[open]");
}
