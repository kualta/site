import { useEffect, useState } from "react";
import { ArrowLeftIcon } from "@/components/icons";

/**
 * `path` arrives from the server so the link is in the markup on first paint.
 * It used to start as "/" on every page, which rendered an empty box and left
 * the site with no link home for anything that does not run scripts.
 */
export function BackButton({ path: initial = "/" }: { path?: string }) {
  const [path, setPath] = useState(initial);

  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    update();
    document.addEventListener("astro:after-swap", update);
    return () => document.removeEventListener("astro:after-swap", update);
  }, []);

  if (path === "/") {
    return <div className="w-8 h-8" />;
  }

  // an article is read from the feed, so that is where back leads
  const article = path.startsWith("/posts/");

  return (
    <div className="w-8 h-8 flex items-center justify-center rounded-xl active:text-secondary-text">
      <a href={article ? "/posts" : "/"} aria-label={article ? "All articles" : "Home"}>
        <ArrowLeftIcon size={22} aria-hidden="true" />
      </a>
    </div>
  );
}
