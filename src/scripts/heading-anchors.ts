/**
 * Client-side enhancement for article heading anchor links.
 *
 * Works together with `src/plugins/rehype-heading-anchors.mjs`:
 * - Native `<a href="#id">` navigation handles URL hash updates and smooth scrolling.
 * - This script adds a brief arrival highlight on the target heading whenever a reader
 *   lands on a hashed URL, navigates between hashes, or clicks a heading anchor link.
 */

/** Duration (ms) to keep `data-anchor-highlight="true"` before fading back out. */
const HIGHLIGHT_DURATION_MS = 500;

/**
 * Tracks active clear-timeout IDs per heading element.
 * Using a WeakMap avoids holding references to detached DOM nodes and lets
 * repeated clicks on the same heading cleanly extend its highlight window.
 */
const highlightTimers = new WeakMap<HTMLElement, number>();

/**
 * Briefly marks a heading with `data-anchor-highlight="true"` so Tailwind's
 * `data-[anchor-highlight=true]:*` utilities transition the highlight in and out.
 */
function highlightHeading(heading: HTMLElement): void {
  const existingTimer = highlightTimers.get(heading);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
  }

  heading.setAttribute("data-anchor-highlight", "true");

  const timer = window.setTimeout(() => {
    heading.removeAttribute("data-anchor-highlight");
    highlightTimers.delete(heading);
  }, HIGHLIGHT_DURATION_MS);

  highlightTimers.set(heading, timer);
}

/**
 * Resolves the heading element referenced by the current URL `#hash`
 * (including percent-encoded Unicode/Chinese slugs) if it lives inside `container`.
 */
function findHeadingFromHash(container: HTMLElement): HTMLElement | null {
  const rawHash = window.location.hash.slice(1);
  if (!rawHash) return null;

  let decodedId = rawHash;
  try {
    // Decode percent-encoded slugs (e.g. Chinese headings) to match raw DOM `id`
    decodedId = decodeURIComponent(rawHash);
  } catch {
    // Fall back to the raw hash if the URL contains malformed percent-encoding
  }

  const target =
    document.getElementById(decodedId) ?? document.getElementById(rawHash);

  return target && container.contains(target) ? target : null;
}

/**
 * Initializes heading anchor arrival highlights inside the article content area.
 */
export function initHeadingAnchors(): void {
  const container = document.querySelector<HTMLElement>(
    "[data-article-content]",
  );
  if (!container) return;

  /** Highlights the heading matching the current URL hash, if present. */
  const highlightCurrentHash = (): void => {
    const target = findHeadingFromHash(container);
    if (target) {
      highlightHeading(target);
    }
  };

  // Highlight immediately when a visitor opens a URL that already includes `#hash`
  highlightCurrentHash();

  // Delegate clicks on heading anchors so re-clicking the same `#hash` still highlights
  container.addEventListener("click", (event: MouseEvent) => {
    // Leave modified or non-primary clicks (e.g. Ctrl/Cmd/middle-click) untouched
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const targetEl = event.target as HTMLElement | null;
    const anchor = targetEl?.closest<HTMLAnchorElement>(
      "a[data-heading-anchor]",
    );
    if (!anchor || !container.contains(anchor)) return;

    const id =
      anchor.dataset.headingId || anchor.getAttribute("href")?.slice(1) || "";
    if (!id) return;

    const heading = document.getElementById(id);
    if (heading) {
      highlightHeading(heading);
    }
  });

  // Highlight whenever the user navigates between sections via hash or browser history
  window.addEventListener("hashchange", highlightCurrentHash);

  // Also highlight when a reader clicks a TOC link targeting the already-active hash
  window.addEventListener("toc:navigate", (event: Event) => {
    const id = (event as CustomEvent<{ id?: string }>).detail?.id;
    if (!id) return;
    const heading = document.getElementById(id);
    if (heading && container.contains(heading)) {
      highlightHeading(heading);
    }
  });
}
