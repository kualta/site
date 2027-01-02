import type { SceneLook } from "@flow-industries/ui/webgl";

/** A trial of the scene's looks: `?look=tv` opens a small switch that stays for the visit. */
const LOOKS: readonly SceneLook[] = ["pixel", "tv", "vhs"];
const KEPT = "look";

const isLook = (name: string | null): name is SceneLook => LOOKS.includes(name as SceneLook);

export function lookNow(): SceneLook {
  const asked = new URLSearchParams(location.search).get("look");
  if (isLook(asked)) sessionStorage.setItem(KEPT, asked);
  const kept = sessionStorage.getItem(KEPT);
  return isLook(kept) ? kept : "pixel";
}

export function offerLooks(pick: (look: SceneLook) => void): void {
  if (!sessionStorage.getItem(KEPT)) return;
  const bar = document.createElement("div");
  bar.className = "look-trial";
  const buttons = LOOKS.map((look) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = look;
    button.setAttribute("aria-pressed", String(look === lookNow()));
    button.addEventListener("click", () => {
      sessionStorage.setItem(KEPT, look);
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      pick(look);
    });
    return button;
  });
  bar.append(...buttons);
  const show = () => document.body.append(bar);
  show();
  document.addEventListener("astro:after-swap", show);
}
