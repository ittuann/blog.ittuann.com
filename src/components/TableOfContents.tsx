import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
} from "motion/react";
import {
  IconArrowUp,
  IconChevronUp,
  IconListTree,
  IconX,
} from "@tabler/icons-react";
import { cn } from "@/lib/utils";

/** Heading entry produced by Astro's Markdown/MDX renderer. */
export interface TocHeading {
  depth: number;
  slug: string;
  text: string;
}

interface TableOfContentsProps {
  headings: TocHeading[];
}

interface TocState {
  activeSlug: string;
  progress: number;
  mobileOpen: boolean;
  desktopCollapsed: boolean;
  showBackToTop: boolean;
  setActiveSlug: (slug: string) => void;
  setProgress: (progress: number) => void;
  setMobileOpen: (open: boolean) => void;
  toggleMobileOpen: () => void;
  toggleDesktopCollapsed: () => void;
  setShowBackToTop: (show: boolean) => void;
  reset: (initialSlug: string) => void;
}

/** Local Zustand store managing active section, reading telemetry, and collapse/drawer states. */
const useTocStore = create<TocState>((set) => ({
  activeSlug: "",
  progress: 0,
  mobileOpen: false,
  desktopCollapsed: false,
  showBackToTop: false,
  setActiveSlug: (activeSlug) => set({ activeSlug }),
  setProgress: (progress) => set({ progress }),
  setMobileOpen: (mobileOpen) => set({ mobileOpen }),
  toggleMobileOpen: () => set((state) => ({ mobileOpen: !state.mobileOpen })),
  toggleDesktopCollapsed: () =>
    set((state) => ({ desktopCollapsed: !state.desktopCollapsed })),
  setShowBackToTop: (showBackToTop) => set({ showBackToTop }),
  reset: (initialSlug) =>
    set({
      activeSlug: initialSlug,
      progress: 0,
      mobileOpen: false,
      desktopCollapsed: false,
      showBackToTop: false,
    }),
}));

/** Vertical viewport offset (px) below the sticky header where a heading becomes active. */
const ACTIVATION_OFFSET = 112;
/** Scroll distance (px) after which the "Back to top" action becomes emphasized. */
const BACK_TO_TOP_THRESHOLD = 280;
/** Maximum duration (ms) to hold click-selected state during smooth scrolling. */
const CLICK_LOCK_MS = 650;

/** Tailwind padding classes mapped to normalized heading depth levels (0..3). */
const INDENT_CLASSES: readonly string[] = ["ps-4", "ps-6.5", "ps-9", "ps-11"];

/** Shared Tailwind CSS 4 utility classes for the scrollable TOC container. */
const SCROLLER_BASE_CLASSES =
  "overflow-y-auto overscroll-contain scroll-py-6 pe-2 [scrollbar-width:thin] [scrollbar-color:color-mix(in_oklch,var(--muted-foreground)_45%,transparent)_transparent]";

/** Formats an integer index/count with a leading zero for clean monospace alignment. */
function formatIndex(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Miniature SVG circular reading progress ring.
 * Purely decorative (`aria-hidden`) — paired with visible percentage telemetry.
 */
function ReadingProgressRing({
  progress,
  className,
}: {
  progress: number;
  className?: string;
}) {
  const radius = 7.5;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const dashOffset = circumference * (1 - clamped);
  const isComplete = clamped >= 0.99;

  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={cn("size-4.5 shrink-0", className)}
    >
      {/* Background track */}
      <circle
        cx="10"
        cy="10"
        r={radius}
        fill="none"
        className="stroke-border"
        strokeWidth="2"
      />
      {/* Active progress arc */}
      <circle
        cx="10"
        cy="10"
        r={radius}
        fill="none"
        className="stroke-primary transition-[stroke-dashoffset] duration-150 ease-out motion-reduce:transition-none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        transform="rotate(-90 10 10)"
      />
      {/* Subtle center completion dot when the reader reaches the end */}
      <circle
        cx="10"
        cy="10"
        r="2"
        className={cn(
          "fill-primary origin-center transition-all duration-300 motion-reduce:transition-none",
          isComplete ? "scale-100 opacity-100" : "scale-0 opacity-0",
        )}
      />
    </svg>
  );
}

/**
 * Tracks whether a scrollable container has overflowing content above or below
 * the current scrollport so Tailwind CSS 4 `mask-t-from-*` / `mask-b-from-*`
 * fade hints appear only in scrollable directions.
 */
function useScrollEdges(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  const [edges, setEdges] = useState({
    canScrollUp: false,
    canScrollDown: false,
  });

  useEffect(() => {
    if (!enabled) {
      setEdges({ canScrollUp: false, canScrollDown: false });
      return;
    }

    const scroller = scrollerRef.current;
    if (!scroller) return;

    const updateEdges = () => {
      const { scrollTop, scrollHeight, clientHeight } = scroller;
      const canScrollUp = scrollTop > 2;
      const canScrollDown = scrollTop + clientHeight < scrollHeight - 2;
      setEdges((prev) =>
        prev.canScrollUp === canScrollUp && prev.canScrollDown === canScrollDown
          ? prev
          : { canScrollUp, canScrollDown },
      );
    };

    updateEdges();

    scroller.addEventListener("scroll", updateEdges, { passive: true });
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateEdges)
        : null;
    resizeObserver?.observe(scroller);

    return () => {
      scroller.removeEventListener("scroll", updateEdges);
      resizeObserver?.disconnect();
    };
  }, [scrollerRef, enabled]);

  return edges;
}

interface TocListProps {
  headings: TocHeading[];
  minDepth: number;
  activeSlug: string;
  layoutPrefix: string;
  onItemClick: (slug: string) => void;
}

/**
 * Shared hierarchical heading list rendered inside both the desktop right-rail
 * and the mobile/tablet floating popover.
 */
function TocList({
  headings,
  minDepth,
  activeSlug,
  layoutPrefix,
  onItemClick,
}: TocListProps) {
  const activeIndex = Math.max(
    0,
    headings.findIndex((h) => h.slug === activeSlug),
  );
  // Ratio of sections traversed so the subtle vertical rail trace fills progressively.
  const railFillRatio =
    headings.length > 1 ? activeIndex / (headings.length - 1) : 1;

  return (
    <div className="relative">
      {/* Vertical architectural guide rail */}
      <div
        aria-hidden="true"
        className="bg-border/70 pointer-events-none absolute top-2 bottom-2 left-1.5 w-px overflow-hidden rounded-full"
      >
        <div
          className="bg-primary/45 h-full w-full origin-top transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{ transform: `scaleY(${railFillRatio})` }}
        />
      </div>

      <ul className="flex flex-col gap-0.5">
        {headings.map((heading) => {
          const level = Math.min(Math.max(heading.depth - minDepth, 0), 3);
          const isActive = heading.slug === activeSlug;

          return (
            <li key={heading.slug} className="relative">
              <a
                href={`#${heading.slug}`}
                data-toc-link=""
                data-toc-slug={heading.slug}
                data-active={isActive ? "true" : undefined}
                aria-current={isActive ? "location" : undefined}
                title={heading.text}
                onClick={() => onItemClick(heading.slug)}
                className={cn(
                  "group relative flex min-h-7.5 items-center gap-2 rounded-lg py-1.5 pe-2.5 text-xs leading-snug no-underline transition-colors duration-200",
                  "focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none",
                  INDENT_CLASSES[level],
                  isActive
                    ? "text-primary font-semibold"
                    : level === 0
                      ? "text-card-foreground/80 hover:bg-secondary/45 hover:text-card-foreground font-medium"
                      : "text-muted-foreground hover:bg-secondary/45 hover:text-card-foreground font-normal",
                )}
              >
                {/* Fluid spring-animated active row backdrop */}
                {isActive && (
                  <motion.span
                    layoutId={`${layoutPrefix}-active-bg`}
                    aria-hidden="true"
                    className="bg-secondary/70 dark:bg-secondary/85 pointer-events-none absolute inset-0 -z-10 rounded-lg"
                    transition={{
                      type: "spring",
                      stiffness: 380,
                      damping: 32,
                      mass: 0.75,
                    }}
                  />
                )}

                {/* Fluid spring-animated active rail indicator */}
                {isActive && (
                  <motion.span
                    layoutId={`${layoutPrefix}-active-rail`}
                    aria-hidden="true"
                    className="bg-primary pointer-events-none absolute top-1.5 bottom-1.5 left-1.25 w-0.5 rounded-full"
                    transition={{
                      type: "spring",
                      stiffness: 420,
                      damping: 34,
                      mass: 0.7,
                    }}
                  />
                )}

                {/* Minimal hierarchy branch node for nested headings */}
                {level > 0 && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1 shrink-0 rounded-full transition-all duration-200",
                      isActive
                        ? "bg-primary scale-125"
                        : "bg-muted-foreground/40 group-hover:bg-primary/70",
                    )}
                  />
                )}

                <span className="line-clamp-2 break-normal wrap-break-word transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transform-none">
                  {heading.text}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Interactive blog post Table of Contents.
 *
 * - Desktop (`xl+`): Collapsible sticky right-rail panel with live reading telemetry,
 *   Motion-driven scroll progress bar, spring-animated active indicator,
 *   Tailwind CSS 4 scroll-edge fade masks, and quick return-to-top control.
 * - Mobile/Tablet (`< xl`): Translucent bottom-right floating telemetry pill
 *   that opens an accessible animated section drawer.
 */
export default function TableOfContents({ headings }: TableOfContentsProps) {
  const {
    activeSlug,
    progress,
    mobileOpen,
    desktopCollapsed,
    showBackToTop,
    setActiveSlug,
    setProgress,
    setMobileOpen,
    toggleMobileOpen,
    toggleDesktopCollapsed,
    setShowBackToTop,
    reset,
  } = useTocStore();

  const prefersReducedMotion = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const smoothScrollProgress = useSpring(scrollYProgress, {
    stiffness: 260,
    damping: 32,
    restDelta: 0.001,
  });

  const desktopLabelId = useId();
  const desktopBodyId = useId();
  const mobileLabelId = useId();
  const mobilePanelId = useId();

  const desktopScrollerRef = useRef<HTMLDivElement>(null);
  const mobileScrollerRef = useRef<HTMLDivElement>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileCloseRef = useRef<HTMLButtonElement>(null);
  const clickLockRef = useRef<{ slug: string; timer: number } | null>(null);

  const desktopEdges = useScrollEdges(
    desktopScrollerRef,
    !desktopCollapsed && headings.length > 0,
  );
  const mobileEdges = useScrollEdges(
    mobileScrollerRef,
    mobileOpen && headings.length > 0,
  );

  const minDepth = useMemo(
    () =>
      headings.length > 0 ? Math.min(...headings.map((h) => h.depth)) : 1,
    [headings],
  );

  const currentSlug = activeSlug || headings[0]?.slug || "";
  const activeIndex = useMemo(() => {
    const idx = headings.findIndex((h) => h.slug === currentSlug);
    return idx >= 0 ? idx : 0;
  }, [headings, currentSlug]);

  const activeHeading = headings[activeIndex] ?? headings[0];
  const progressPercent = Math.round(progress * 100);

  // Reset store when navigating to a different set of headings.
  useEffect(() => {
    reset(headings[0]?.slug ?? "");
  }, [headings, reset]);

  // Track reading progress and active heading on scroll, resize, and hash changes.
  useEffect(() => {
    if (headings.length === 0) return;

    let rafId = 0;

    const computeState = () => {
      rafId = 0;
      const scrollY = window.scrollY;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const nextProgress = Math.max(0, Math.min(1, scrollY / maxScroll));
      setProgress(nextProgress);
      setShowBackToTop(scrollY > BACK_TO_TOP_THRESHOLD);

      // Respect temporary click-lock while smoothly scrolling to a clicked heading.
      if (clickLockRef.current) {
        return;
      }

      // If the reader reached the bottom of the page, activate the last heading.
      const atBottom =
        scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 4;
      if (atBottom) {
        setActiveSlug(headings[headings.length - 1].slug);
        return;
      }

      let nextSlug = headings[0].slug;
      for (const heading of headings) {
        const el = document.getElementById(heading.slug);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= ACTIVATION_OFFSET) {
          nextSlug = heading.slug;
        } else {
          break;
        }
      }
      setActiveSlug(nextSlug);
    };

    const scheduleUpdate = () => {
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(computeState);
      }
    };

    const releaseClickLock = () => {
      if (clickLockRef.current) {
        window.clearTimeout(clickLockRef.current.timer);
        clickLockRef.current = null;
      }
      scheduleUpdate();
    };

    // Sync initial state on mount (including direct hashed URL visits).
    computeState();

    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    window.addEventListener("hashchange", scheduleUpdate);
    document.addEventListener("scrollend", releaseClickLock);

    // Observe article height shifts (e.g. lazy images or interactive MDX blocks).
    const articleEl = document.querySelector<HTMLElement>(
      "[data-article-content]",
    );
    const resizeObserver =
      articleEl && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(scheduleUpdate)
        : null;
    if (articleEl && resizeObserver) {
      resizeObserver.observe(articleEl);
    }

    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      if (clickLockRef.current) {
        window.clearTimeout(clickLockRef.current.timer);
        clickLockRef.current = null;
      }
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("hashchange", scheduleUpdate);
      document.removeEventListener("scrollend", releaseClickLock);
      resizeObserver?.disconnect();
    };
  }, [headings, setActiveSlug, setProgress, setShowBackToTop]);

  // Gently keep the active link visible inside the desktop TOC scroller without
  // hijacking the main page scroll.
  useEffect(() => {
    const scroller = desktopScrollerRef.current;
    if (!scroller || !currentSlug) return;
    if (scroller.scrollHeight <= scroller.clientHeight) return;

    const activeLink = scroller.querySelector<HTMLElement>(
      `a[data-toc-slug="${CSS.escape(currentSlug)}"]`,
    );
    if (!activeLink) return;

    const scrollerRect = scroller.getBoundingClientRect();
    const linkRect = activeLink.getBoundingClientRect();
    const relativeTop = linkRect.top - scrollerRect.top;
    const relativeBottom = linkRect.bottom - scrollerRect.top;
    const buffer = scroller.clientHeight * 0.24;

    if (
      relativeTop < buffer ||
      relativeBottom > scroller.clientHeight - buffer
    ) {
      const targetScrollTop =
        scroller.scrollTop +
        relativeTop -
        scroller.clientHeight / 2 +
        linkRect.height / 2;
      scroller.scrollTo({
        top: Math.max(0, targetScrollTop),
        behavior: prefersReducedMotion ? "auto" : "smooth",
      });
    }
  }, [currentSlug, prefersReducedMotion]);

  // Handle Escape key and initial focus when the mobile TOC drawer opens.
  useEffect(() => {
    if (!mobileOpen) return;

    // Move focus to the close button so keyboard users land inside the popover.
    mobileCloseRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
        mobileTriggerRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, setMobileOpen]);

  const handleSelectHeading = useCallback(
    (slug: string, closeMobile: boolean) => {
      if (clickLockRef.current) {
        window.clearTimeout(clickLockRef.current.timer);
      }

      setActiveSlug(slug);
      clickLockRef.current = {
        slug,
        timer: window.setTimeout(() => {
          clickLockRef.current = null;
        }, CLICK_LOCK_MS),
      };

      if (closeMobile) {
        setMobileOpen(false);
      }

      // Notify heading-anchors.ts so repeat clicks on the current hash still
      // trigger the target arrival highlight.
      window.dispatchEvent(
        new CustomEvent("toc:navigate", { detail: { id: slug } }),
      );
    },
    [setActiveSlug, setMobileOpen],
  );

  const handleBackToTop = useCallback(
    (closeMobile = false) => {
      if (closeMobile) {
        setMobileOpen(false);
      }
      window.scrollTo({
        top: 0,
        behavior: prefersReducedMotion ? "auto" : "smooth",
      });
    },
    [prefersReducedMotion, setMobileOpen],
  );

  if (headings.length === 0) return null;

  return (
    <MotionConfig reducedMotion="user">
      {/* ====================================================================
       * Desktop Right-Rail Section Navigation (xl+)
       * ==================================================================== */}
      <aside className="hidden xl:sticky xl:top-18 xl:block">
        <nav
          aria-labelledby={desktopLabelId}
          className="border-border/60 bg-card/70 text-card-foreground dark:bg-card/45 rounded-2xl border p-4 backdrop-blur-sm transition-colors"
        >
          {/* Header row: progress ring, title, live percentage telemetry, collapse button */}
          <div className="flex items-center justify-between gap-2 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <ReadingProgressRing progress={progress} />
              <h2
                id={desktopLabelId}
                className="text-card-foreground truncate text-xs font-semibold tracking-wide uppercase"
              >
                Table of contents
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <span
                aria-label={`Reading progress ${progressPercent} percent`}
                className="bg-secondary/75 text-secondary-foreground rounded-full px-2 py-0.5 text-xs leading-none font-medium tabular-nums"
              >
                {progressPercent}%
              </span>
              <button
                type="button"
                onClick={toggleDesktopCollapsed}
                aria-expanded={!desktopCollapsed}
                aria-controls={desktopBodyId}
                aria-label={
                  desktopCollapsed
                    ? "Expand table of contents"
                    : "Collapse table of contents"
                }
                title={desktopCollapsed ? "Expand" : "Collapse"}
                className="text-muted-foreground hover:bg-secondary/60 hover:text-card-foreground focus-visible:ring-ring inline-flex size-6 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <IconChevronUp
                  className={cn(
                    "size-3.5 transition-transform duration-200 motion-reduce:transition-none",
                    desktopCollapsed && "rotate-180",
                  )}
                  stroke={2}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Razor-thin reading progress divider driven by Motion */}
          <div
            aria-hidden="true"
            className={cn(
              "bg-border/60 relative h-0.5 w-full overflow-hidden rounded-full transition-[margin] duration-200",
              desktopCollapsed ? "mb-2.5" : "mb-3",
            )}
          >
            <motion.div
              className="bg-primary/85 absolute inset-0 origin-left rounded-full"
              style={{
                scaleX: prefersReducedMotion
                  ? scrollYProgress
                  : smoothScrollProgress,
              }}
            />
          </div>

          {/* Collapsible body: full section outline + footer telemetry */}
          <AnimatePresence initial={false} mode="wait">
            {desktopCollapsed ? (
              <motion.button
                key="toc-desktop-collapsed-preview"
                type="button"
                onClick={toggleDesktopCollapsed}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="group/preview hover:bg-secondary/45 focus-visible:ring-ring flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <span className="text-primary flex min-w-0 items-center gap-1.5 text-xs font-medium">
                  <span
                    aria-hidden="true"
                    className="bg-primary size-1.5 shrink-0 rounded-full"
                  />
                  <span className="truncate">
                    {activeHeading?.text ?? "Table of contents"}
                  </span>
                </span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {formatIndex(activeIndex + 1)}/{formatIndex(headings.length)}
                </span>
              </motion.button>
            ) : (
              <motion.div
                key="toc-desktop-expanded-body"
                id={desktopBodyId}
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden"
              >
                {/* Scrollable section outline with Tailwind CSS 4 fade masks */}
                <div
                  ref={desktopScrollerRef}
                  className={cn(
                    SCROLLER_BASE_CLASSES,
                    "max-h-[calc(100dvh-16rem)]",
                    desktopEdges.canScrollUp && "mask-t-from-90%",
                    desktopEdges.canScrollDown && "mask-b-from-90%",
                  )}
                >
                  <TocList
                    headings={headings}
                    minDepth={minDepth}
                    activeSlug={currentSlug}
                    layoutPrefix="toc-desktop"
                    onItemClick={(slug) => handleSelectHeading(slug, false)}
                  />
                </div>

                {/* Footer telemetry: section index + return-to-top trigger */}
                <div className="border-border/50 mt-3 flex items-center justify-between gap-2 border-t pt-2.5">
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {formatIndex(activeIndex + 1)} /{" "}
                    {formatIndex(headings.length)}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleBackToTop(false)}
                    aria-label="Scroll back to top"
                    className={cn(
                      "group/top inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-all duration-200",
                      "focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none",
                      showBackToTop
                        ? "text-muted-foreground hover:bg-secondary/60 hover:text-primary opacity-100"
                        : "text-muted-foreground/55 hover:bg-secondary/40 hover:text-card-foreground opacity-70",
                    )}
                  >
                    <IconArrowUp
                      className="size-3.5 transition-transform duration-200 group-hover/top:-translate-y-0.5 motion-reduce:transform-none"
                      stroke={2}
                      aria-hidden="true"
                    />
                    <span>Top</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </nav>
      </aside>

      {/* ====================================================================
       * Mobile & Tablet Floating Telemetry Pill + Drawer (< xl)
       * ==================================================================== */}
      <div className="xl:hidden">
        <AnimatePresence>
          {mobileOpen && (
            <>
              {/* Subtle translucent backdrop scrim */}
              <motion.div
                key="toc-mobile-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                aria-hidden="true"
                onClick={() => {
                  setMobileOpen(false);
                  mobileTriggerRef.current?.focus();
                }}
                className="bg-background/30 fixed inset-0 z-40 backdrop-blur-xs"
              />

              {/* Animated translucent section navigation popover */}
              <motion.div
                key="toc-mobile-panel"
                id={mobilePanelId}
                role="dialog"
                aria-modal="false"
                aria-labelledby={mobileLabelId}
                initial={{ opacity: 0, scale: 0.94, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{
                  type: "spring",
                  stiffness: 420,
                  damping: 32,
                  mass: 0.8,
                }}
                className="border-border/70 bg-popover/78 text-popover-foreground ring-border/35 dark:bg-popover/72 fixed right-4 bottom-19 z-50 w-[min(20rem,calc(100vw-2rem))] origin-bottom-right rounded-2xl border p-3.5 ring-1 backdrop-blur-md"
              >
                <div className="border-border/60 mb-2.5 flex items-center justify-between gap-2 border-b pb-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <IconListTree
                      className="text-primary size-4 shrink-0"
                      stroke={2}
                      aria-hidden="true"
                    />
                    <h2
                      id={mobileLabelId}
                      className="text-popover-foreground truncate text-xs font-semibold tracking-wide uppercase"
                    >
                      Table of contents
                    </h2>
                    <span className="bg-secondary/75 text-secondary-foreground rounded-full px-1.5 py-0.5 text-xs leading-none font-medium tabular-nums">
                      {progressPercent}%
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleBackToTop(true)}
                      aria-label="Scroll back to top"
                      title="Back to top"
                      className="text-muted-foreground hover:bg-secondary/70 hover:text-primary focus-visible:ring-ring inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <IconArrowUp className="size-4" stroke={2} />
                    </button>
                    <button
                      ref={mobileCloseRef}
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        mobileTriggerRef.current?.focus();
                      }}
                      aria-label="Close table of contents"
                      className="text-muted-foreground hover:bg-secondary/70 hover:text-popover-foreground focus-visible:ring-ring inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <IconX className="size-4" stroke={2} />
                    </button>
                  </div>
                </div>

                <nav aria-label="Article sections">
                  <div
                    ref={mobileScrollerRef}
                    className={cn(
                      SCROLLER_BASE_CLASSES,
                      "max-h-[min(55dvh,24rem)]",
                      mobileEdges.canScrollUp && "mask-t-from-90%",
                      mobileEdges.canScrollDown && "mask-b-from-90%",
                    )}
                  >
                    <TocList
                      headings={headings}
                      minDepth={minDepth}
                      activeSlug={currentSlug}
                      layoutPrefix="toc-mobile"
                      onItemClick={(slug) => handleSelectHeading(slug, true)}
                    />
                  </div>
                </nav>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* Translucent bottom-right floating trigger pill */}
        <button
          ref={mobileTriggerRef}
          type="button"
          onClick={toggleMobileOpen}
          aria-expanded={mobileOpen}
          aria-controls={mobilePanelId}
          className={cn(
            "border-border/70 text-popover-foreground ring-border/35 hover:border-primary/40 focus-visible:ring-ring focus-visible:ring-offset-background fixed right-4 bottom-5 z-50 inline-flex min-h-11 max-w-[min(17.5rem,calc(100vw-2rem))] cursor-pointer items-center gap-2.5 rounded-full border px-3.5 py-2 ring-1 backdrop-blur-md transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
            mobileOpen
              ? "bg-popover/85 dark:bg-popover/80"
              : "bg-popover/65 hover:bg-popover/80 dark:bg-popover/60 dark:hover:bg-popover/75",
          )}
        >
          <ReadingProgressRing progress={progress} />

          <div className="relative min-w-0 flex-1 overflow-hidden text-left">
            <span className="sr-only">Table of contents: </span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={activeHeading?.slug ?? "toc"}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                className="block truncate text-xs font-medium"
              >
                {activeHeading?.text ?? "Table of contents"}
              </motion.span>
            </AnimatePresence>
          </div>

          <IconChevronUp
            className={cn(
              "text-muted-foreground size-4 shrink-0 transition-transform duration-200",
              mobileOpen && "rotate-180",
            )}
            stroke={2}
            aria-hidden="true"
          />
        </button>
      </div>
    </MotionConfig>
  );
}
