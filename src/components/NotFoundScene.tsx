import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
} from "react";
import { create } from "zustand";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionValue,
} from "motion/react";
import {
  IconArrowLeft,
  IconArrowsShuffle,
  IconArrowUpRight,
  IconCompass,
  IconHome,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import Magnet from "@/components/ui/Magnet";

/** Lightweight serializable post summary passed from `404.astro` at build time. */
export interface WaypointPost {
  id: string;
  title: string;
  description: string;
  category: string[];
  tags: string[];
  pinned?: number;
  dateLabel: string;
}

export interface NotFoundSceneProps {
  /** Pre-sorted blog posts used for broken-URL fuzzy matching, search, and random drift. */
  posts: WaypointPost[];
  /** Top blog tags for quick archive exploration. */
  topTags: string[];
}

/** Local Zustand store co-located with `NotFoundScene` per project conventions. */
interface NotFoundState {
  attemptedPath: string;
  query: string;
  pulses: number[];
  shufflingId: string | null;
  setAttemptedPath: (path: string) => void;
  setQuery: (query: string) => void;
  emitPulse: () => void;
  removePulse: (id: number) => void;
  setShufflingId: (id: string | null) => void;
}

let nextPulseSeq = 1;

const useNotFoundStore = create<NotFoundState>((set) => ({
  attemptedPath: "/unmapped-sector",
  query: "",
  pulses: [],
  shufflingId: null,
  setAttemptedPath: (attemptedPath) => set({ attemptedPath }),
  setQuery: (query) => set({ query }),
  emitPulse: () =>
    set((state) => ({
      pulses: [...state.pulses.slice(-5), nextPulseSeq++],
    })),
  removePulse: (id) =>
    set((state) => ({
      pulses: state.pulses.filter((item) => item !== id),
    })),
  setShufflingId: (shufflingId) => set({ shufflingId }),
}));

/**
 * Compositor-only orbital keyframes.
 * Scoped inside `@media (prefers-reduced-motion: no-preference)` so reduced-motion
 * users receive a calm static instrument dial by default.
 */
const ASTROLABE_CSS = `
@keyframes nf-orbit-cw {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes nf-orbit-ccw {
  from { transform: rotate(360deg); }
  to { transform: rotate(0deg); }
}
@media (prefers-reduced-motion: no-preference) {
  [data-nf-orbit="cw"] {
    animation: nf-orbit-cw 28s linear infinite;
  }
  [data-nf-orbit="ccw"] {
    animation: nf-orbit-ccw 20s linear infinite;
  }
}
`;

/** Extracts meaningful alphanumeric / CJK tokens from a URL path for fuzzy post matching. */
function tokenizePath(pathname: string): string[] {
  return decodeURIComponent(pathname)
    .toLowerCase()
    .split(/[\s/_.\-?&=#+]+/)
    .filter(
      (token) =>
        token.length >= 2 &&
        token !== "posts" &&
        token !== "blog" &&
        token !== "html" &&
        token !== "404",
    );
}

/** Scores a post against tokens extracted from the broken URL or user search input. */
function scorePost(post: WaypointPost, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const idLower = post.id.toLowerCase();
  const titleLower = post.title.toLowerCase();
  const descLower = post.description.toLowerCase();
  const tagLower = post.tags.map((t) => t.toLowerCase());
  const catLower = post.category.map((c) => c.toLowerCase());

  let score = 0;
  for (const token of tokens) {
    if (idLower.includes(token)) score += 6;
    if (titleLower.includes(token)) score += 5;
    if (tagLower.some((t) => t.includes(token))) score += 4;
    if (catLower.some((c) => c.includes(token))) score += 3;
    if (descLower.includes(token)) score += 2;
  }
  return score;
}

interface ParallaxDigitProps {
  digit: string;
  smoothX: MotionValue<number>;
  smoothY: MotionValue<number>;
  motionOff: boolean;
}

/**
 * Renders a display numeral with a layered depth shadow.
 * Instantiates dedicated derived `MotionValue`s per digit because Motion binds
 * each output `MotionValue` to a single `VisualElement` owner.
 */
function ParallaxDigit({
  digit,
  smoothX,
  smoothY,
  motionOff,
}: ParallaxDigitProps) {
  const fgX = useTransform(smoothX, [-1, 1], [-6, 6]);
  const fgY = useTransform(smoothY, [-1, 1], [-5, 5]);
  const shX = useTransform(smoothX, [-1, 0, 1], [14, 6, -12]);
  const shY = useTransform(smoothY, [-1, 0, 1], [11, 6, -9]);

  return (
    <div className="relative select-none">
      <motion.span
        suppressHydrationWarning
        style={motionOff ? undefined : { x: shX, y: shY }}
        className={`text-chart-2/30 dark:text-chart-2/35 pointer-events-none absolute top-0 left-0 block text-7xl leading-none font-bold sm:text-8xl md:text-9xl ${
          motionOff ? "translate-x-1.5 translate-y-1.5" : ""
        }`}
      >
        {digit}
      </motion.span>
      <motion.span
        suppressHydrationWarning
        style={motionOff ? undefined : { x: fgX, y: fgY }}
        className="text-card-foreground relative block text-7xl leading-none font-bold sm:text-8xl md:text-9xl"
      >
        {digit}
      </motion.span>
    </div>
  );
}

/**
 * Interactive 404 experience ("Drifted into the other 60%"):
 * - Pointer-tracked spring parallax `4 · [Astrolabe 0] · 4` telemetry card
 * - URL-aware waypoint matcher + instant archive filter + random post drift
 */
export default function NotFoundScene({ posts, topTags }: NotFoundSceneProps) {
  const searchInputId = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const {
    attemptedPath,
    query,
    pulses,
    shufflingId,
    setAttemptedPath,
    setQuery,
    emitPulse,
    removePulse,
    setShufflingId,
  } = useNotFoundStore();

  // Read the visitor's actual broken URL path on client mount
  useEffect(() => {
    const rawPath = `${window.location.pathname}${window.location.search}`;
    setAttemptedPath(rawPath || "/");
  }, [setAttemptedPath]);

  // Normalized pointer coordinates (-1..1) and compass azimuth (degrees)
  const normX = useMotionValue(0);
  const normY = useMotionValue(0);
  const compassAngle = useMotionValue(-35);

  const springConfig = { stiffness: 180, damping: 22, mass: 0.6 };
  const smoothX = useSpring(normX, springConfig);
  const smoothY = useSpring(normY, springConfig);
  const smoothAngle = useSpring(compassAngle, {
    stiffness: 140,
    damping: 18,
    mass: 0.7,
  });

  const effectiveMotionOff = Boolean(prefersReducedMotion);

  /** Updates parallax & astrolabe needle bearing as pointer glides over the stage. */
  const handleStagePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (effectiveMotionOff || event.pointerType === "touch") return;
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = event.clientX - cx;
      const dy = event.clientY - cy;

      const nx = Math.max(-1, Math.min(1, dx / Math.max(rect.width / 2, 1)));
      const ny = Math.max(-1, Math.min(1, dy / Math.max(rect.height / 2, 1)));
      normX.set(nx);
      normY.set(ny);

      // Compute unwrapped shortest-path angle so the spring needle never spins 360° across -180/+180
      const targetDeg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      const currentDeg = compassAngle.get();
      const delta = ((((targetDeg - currentDeg) % 360) + 540) % 360) - 180;
      compassAngle.set(currentDeg + delta);
    },
    [effectiveMotionOff, normX, normY, compassAngle],
  );

  const handleStagePointerLeave = useCallback(() => {
    normX.set(0);
    normY.set(0);
  }, [normX, normY]);

  /** Navigates to a random article in the digital garden with brief tactile feedback. */
  const handleRandomDrift = useCallback(() => {
    if (posts.length === 0) return;
    const pick = posts[Math.floor(Math.random() * posts.length)];
    if (!pick) return;
    setShufflingId(pick.id);
    window.setTimeout(
      () => {
        window.location.href = `/posts/${pick.id}/`;
      },
      effectiveMotionOff ? 0 : 220,
    );
  }, [posts, effectiveMotionOff, setShufflingId]);

  /** Steps back in browser history when available, falling back to the homepage. */
  const handleGoBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.href = "/";
    }
  }, []);

  // Compute recommended waypoints from either the active search query or broken URL slug
  const { visibleWaypoints, isUrlMatched } = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (trimmed) {
      const queryTokens = trimmed.split(/\s+/).filter(Boolean);
      const matched = posts
        .map((post) => ({ post, score: scorePost(post, queryTokens) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)
        .map((item) => item.post);
      return { visibleWaypoints: matched, isUrlMatched: false };
    }

    const urlTokens = tokenizePath(attemptedPath);
    const urlScored = posts
      .map((post) => ({ post, score: scorePost(post, urlTokens) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    if (urlScored.length > 0) {
      return {
        visibleWaypoints: urlScored.slice(0, 4).map((item) => item.post),
        isUrlMatched: true,
      };
    }

    // Default to pinned / featured waypoints first, then most recent posts
    const featured = [...posts]
      .sort((a, b) => {
        if (a.pinned != null && b.pinned != null) return a.pinned - b.pinned;
        if (a.pinned != null) return -1;
        if (b.pinned != null) return 1;
        return 0;
      })
      .slice(0, 4);

    return { visibleWaypoints: featured, isUrlMatched: false };
  }, [posts, query, attemptedPath]);

  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-10">
      <style>{ASTROLABE_CSS}</style>

      {/* Left Column: Interactive 404 Astrolabe Stage + Editorial Copy + Actions */}
      <div className="flex flex-col gap-7 lg:col-span-7">
        {/* Interactive Telemetry & Astrolabe Card */}
        <motion.div
          ref={stageRef}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          onPointerMove={handleStagePointerMove}
          onPointerLeave={handleStagePointerLeave}
          className="border-border/70 bg-card/85 text-card-foreground relative overflow-hidden rounded-3xl border shadow-xl backdrop-blur-md"
        >
          {/* Top Instrument Status Bar */}
          <div className="border-border/60 flex flex-wrap items-center gap-2.5 border-b px-4 py-3 sm:px-5">
            <span className="bg-destructive text-destructive-foreground inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold tracking-wider">
              <span
                aria-hidden="true"
                className="bg-destructive-foreground size-1.5 rounded-full"
              />
              HTTP 404
            </span>
            <span className="text-muted-foreground text-xs tracking-widest uppercase">
              CLOUD_COORDINATE_MISS
            </span>
          </div>

          {/* Sculptural 4 · [0 Astrolabe] · 4 Interactive Viewport */}
          <div className="relative flex min-h-56 flex-col items-center justify-center overflow-hidden px-4 py-8 sm:min-h-68 sm:py-10">
            {/* Subtle Coordinate Reticle Grid */}
            <svg
              aria-hidden="true"
              className="text-border/70 pointer-events-none absolute inset-0 h-full w-full"
            >
              <defs>
                <pattern
                  id="nf-reticle-grid"
                  width="48"
                  height="48"
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d="M 48 0 L 0 0 0 48"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="0.75"
                  />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#nf-reticle-grid)" />
            </svg>

            {/* Corner Azimuth Markers */}
            <span
              aria-hidden="true"
              className="text-muted-foreground/60 pointer-events-none absolute top-3 left-4 text-xs select-none"
            >
              AZ // 040.0°
            </span>
            <span
              aria-hidden="true"
              className="text-muted-foreground/60 pointer-events-none absolute top-3 right-4 text-xs select-none"
            >
              EL // +60.0°
            </span>

            {/* Giant Tactile 4-0-4 Composition */}
            <div
              aria-hidden="true"
              className="relative z-10 flex items-center justify-center gap-3 select-none sm:gap-6"
            >
              {/* Leading "4" with Symmetric Parallax Depth Shadow */}
              <ParallaxDigit
                digit="4"
                smoothX={smoothX}
                smoothY={smoothY}
                motionOff={effectiveMotionOff}
              />

              {/* Central Interactive Astrolabe "0" (Click to Emit Sonar Pulse) */}
              <motion.div
                tabIndex={-1}
                onClick={emitPulse}
                whileTap={effectiveMotionOff ? undefined : { scale: 0.93 }}
                transition={{ type: "spring", stiffness: 360, damping: 20 }}
                className="relative flex size-28 cursor-pointer items-center justify-center rounded-full outline-none sm:size-36 md:size-40"
              >
                {/* Concentric Sonar Pulse Ripples on Click */}
                <AnimatePresence>
                  {!effectiveMotionOff &&
                    pulses.map((pulseId) => (
                      <React.Fragment key={pulseId}>
                        <motion.span
                          initial={{ scale: 0.65, opacity: 0.85 }}
                          animate={{ scale: 1.65, opacity: 0 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.95, ease: "easeOut" }}
                          className="border-chart-2/75 pointer-events-none absolute inset-0 rounded-full border-2"
                        />
                        <motion.span
                          initial={{ scale: 0.55, opacity: 0.6 }}
                          animate={{ scale: 1.4, opacity: 0 }}
                          exit={{ opacity: 0 }}
                          transition={{
                            duration: 0.95,
                            delay: 0.14,
                            ease: "easeOut",
                          }}
                          onAnimationComplete={() => removePulse(pulseId)}
                          className="border-chart-3/60 pointer-events-none absolute inset-0 rounded-full border"
                        />
                      </React.Fragment>
                    ))}
                </AnimatePresence>

                <svg
                  viewBox="0 0 200 200"
                  className="h-full w-full overflow-visible"
                >
                  {/* Outer Fixed Degree Ring */}
                  <circle
                    cx="100"
                    cy="100"
                    r="90"
                    fill="none"
                    stroke="var(--border)"
                    strokeWidth="1.5"
                  />

                  {/* Cardinal Crosshairs */}
                  <line
                    x1="100"
                    y1="4"
                    x2="100"
                    y2="22"
                    stroke="var(--muted-foreground)"
                    strokeWidth="1.5"
                    strokeOpacity="0.5"
                  />
                  <line
                    x1="100"
                    y1="178"
                    x2="100"
                    y2="196"
                    stroke="var(--muted-foreground)"
                    strokeWidth="1.5"
                    strokeOpacity="0.5"
                  />
                  <line
                    x1="4"
                    y1="100"
                    x2="22"
                    y2="100"
                    stroke="var(--muted-foreground)"
                    strokeWidth="1.5"
                    strokeOpacity="0.5"
                  />
                  <line
                    x1="178"
                    y1="100"
                    x2="196"
                    y2="100"
                    stroke="var(--muted-foreground)"
                    strokeWidth="1.5"
                    strokeOpacity="0.5"
                  />

                  {/* Centered Orbital Assembly at (100, 100) */}
                  <g transform="translate(100, 100)">
                    {/* Clockwise Dashed Orbit (40% / 60% Arc Echo) */}
                    <g data-nf-orbit="cw">
                      <circle
                        cx="0"
                        cy="0"
                        r="74"
                        fill="none"
                        stroke="var(--chart-2)"
                        strokeWidth="2"
                        strokeDasharray="10 8"
                        strokeOpacity="0.85"
                      />
                      <circle cx="0" cy="-74" r="4" fill="var(--chart-2)" />
                    </g>

                    {/* Counter-Clockwise Segmented Telemetry Ring */}
                    <g data-nf-orbit="ccw">
                      <circle
                        cx="0"
                        cy="0"
                        r="54"
                        fill="none"
                        stroke="var(--chart-3)"
                        strokeWidth="3"
                        strokeDasharray="48 28 16 28"
                        strokeLinecap="round"
                        strokeOpacity="0.7"
                      />
                    </g>

                    {/* Inner Core Halo */}
                    <circle
                      cx="0"
                      cy="0"
                      r="34"
                      fill="var(--secondary)"
                      fillOpacity="0.55"
                      stroke="var(--border)"
                      strokeWidth="1.25"
                    />

                    {/* Pointer-Tracking Magnetic Compass Needle */}
                    <motion.g
                      suppressHydrationWarning
                      style={{
                        rotate: effectiveMotionOff ? -35 : smoothAngle,
                      }}
                    >
                      <polygon
                        points="0,-68 7,0 0,-8 -7,0"
                        fill="var(--chart-2)"
                      />
                      <polygon
                        points="0,68 6,0 0,8 -6,0"
                        fill="var(--muted-foreground)"
                        fillOpacity="0.4"
                      />
                    </motion.g>

                    {/* Center Pivot */}
                    <circle
                      cx="0"
                      cy="0"
                      r="5.5"
                      fill="var(--card-foreground)"
                    />
                    <circle cx="0" cy="0" r="2.2" fill="var(--card)" />
                  </g>
                </svg>
              </motion.div>

              {/* Trailing "4" with Symmetric Parallax Depth Shadow */}
              <ParallaxDigit
                digit="4"
                smoothX={smoothX}
                smoothY={smoothY}
                motionOff={effectiveMotionOff}
              />
            </div>

            {/* Subtle Interactive Hint */}
            <p className="text-muted-foreground/75 relative z-10 mt-5 text-center text-xs">
              Move cursor to steer the astrolabe · Click dial to emit pulse
            </p>
          </div>

          {/* Bottom Live URI Readout Bar */}
          <div className="border-border/60 bg-muted/45 text-muted-foreground flex items-center gap-2 border-t px-4 py-3 text-xs sm:px-5">
            <span className="shrink-0 font-semibold tracking-wider uppercase">
              URI:
            </span>
            <code className="border-border bg-card text-card-foreground truncate rounded-md border px-2 py-0.5 break-all">
              {attemptedPath}
            </code>
          </div>
        </motion.div>

        {/* Editorial Heading, Poetic Copy, and Escape Actions */}
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-4"
        >
          <h1 className="text-foreground text-3xl font-bold tracking-tight sm:text-4xl">
            Drifted into the other 60%.
          </h1>

          <div className="text-muted-foreground max-w-2xl space-y-2 text-base leading-relaxed sm:text-lg">
            <p>
              Only 40% of me is archived in this digital garden — the coordinate you requested
              either moved, never existed, or rests out in the unmapped cloud.
            </p>
            <p
              lang="zh-CN"
              className="text-muted-foreground/85 text-sm leading-relaxed sm:text-base"
            >
              这里的文字安放了 40% 的我，而你恰好漂流到了尚未落笔的那 60%
              云端空白。
            </p>
          </div>

          {/* Action Row: 1 Primary CTA + Secondary & Ghost Actions */}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            {/* Single Affirmative Action -> primary / primary-foreground */}
            <Magnet padding={64} magnetStrength={2.6} disabled={effectiveMotionOff}>
              <a
                href="/"
                className="bg-primary text-primary-foreground focus-visible:outline-ring inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <IconHome
                  aria-hidden="true"
                  className="size-4 shrink-0"
                  stroke={2}
                />
                <span>Back to Home</span>
              </a>
            </Magnet>

            {/* Lower-Emphasis Actions -> secondary / secondary-foreground */}
            <a
              href="/posts"
              className="bg-secondary text-secondary-foreground focus-visible:outline-ring inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <IconCompass
                aria-hidden="true"
                className="size-4 shrink-0"
                stroke={2}
              />
              <span>All Posts</span>
            </a>

            {posts.length > 0 && (
              <button
                type="button"
                onClick={handleRandomDrift}
                className="bg-secondary text-secondary-foreground focus-visible:outline-ring inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <motion.span
                  animate={
                    shufflingId && !effectiveMotionOff
                      ? { rotate: 180 }
                      : { rotate: 0 }
                  }
                  transition={{ type: "spring", stiffness: 260, damping: 16 }}
                  className="inline-flex"
                >
                  <IconArrowsShuffle
                    aria-hidden="true"
                    className="size-4 shrink-0"
                    stroke={2}
                  />
                </motion.span>
                <span>Random Drift</span>
              </button>
            )}

            {/* Ghost Back Button -> accent / accent-foreground on hover */}
            <button
              type="button"
              onClick={handleGoBack}
              className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-ring inline-flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <IconArrowLeft
                aria-hidden="true"
                className="size-4 shrink-0"
                stroke={2}
              />
              <span>Go Back</span>
            </button>
          </div>
        </motion.div>
      </div>

      {/* Right Column: Smart Waypoints Finder & Topic Directory */}
      <motion.aside
        aria-label="Suggested blog posts"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
        className="border-border/70 bg-card/85 text-card-foreground flex flex-col gap-4 rounded-3xl border p-5 shadow-lg backdrop-blur-md lg:col-span-5"
      >
        {/* Panel Header */}
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <h2 className="text-card-foreground text-lg font-bold tracking-tight">
              {query.trim()
                ? "Search Coordinates"
                : isUrlMatched
                  ? "Closest URL Matches"
                  : "Garden Waypoints"}
            </h2>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {query.trim()
                ? `${visibleWaypoints.length} matching notes found`
                : isUrlMatched
                  ? "Suggested from keywords in your requested URL"
                  : `${posts.length} notes indexed in the digital garden`}
            </p>
          </div>
        </div>

        {/* Accessible Instant Filter Form Field (uses `bg-input` strictly for form input) */}
        <div className="relative">
          <label htmlFor={searchInputId} className="sr-only">
            Filter blog posts by keyword or tag
          </label>
          <IconSearch
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2"
            stroke={1.75}
          />
          <input
            id={searchInputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a topic (e.g. STM32, SSH, PID)..."
            autoComplete="off"
            className="border-border bg-input/45 text-foreground placeholder:text-muted-foreground focus-visible:outline-ring h-10 w-full rounded-xl border pr-9 pl-9 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search filter"
              className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-ring absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:outline-2"
            >
              <IconX aria-hidden="true" className="size-3.5" stroke={2} />
            </button>
          )}
        </div>

        {/* Waypoint Post Rows (`role="list"` preserves list semantics in Safari with flex/list-none) */}
        {visibleWaypoints.length > 0 ? (
          <ul role="list" className="flex flex-col gap-2">
            {visibleWaypoints.map((post) => (
              <li key={post.id}>
                <a
                  href={`/posts/${post.id}/`}
                  className="group hover:border-border/70 hover:bg-accent hover:text-accent-foreground focus-visible:outline-ring flex items-start justify-between gap-3 rounded-2xl border border-transparent p-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {post.category[0] && (
                        <span className="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5 text-xs font-medium tracking-tight">
                          {post.category[0]}
                        </span>
                      )}
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {post.dateLabel}
                      </span>
                    </div>
                    <h3 className="text-card-foreground group-hover:text-accent-foreground line-clamp-1 text-sm font-semibold transition-colors">
                      {post.title}
                    </h3>
                    <p className="text-muted-foreground line-clamp-1 text-xs leading-relaxed">
                      {post.description}
                    </p>
                  </div>

                  <IconArrowUpRight
                    aria-hidden="true"
                    className="text-muted-foreground group-hover:text-accent-foreground mt-1 size-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transition-none"
                    stroke={2}
                  />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <div className="border-border/60 bg-muted/35 flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed px-4 py-8 text-center">
            <p className="text-muted-foreground text-sm">
              No notes matched{" "}
              <span className="text-card-foreground font-semibold">
                &ldquo;{query}&rdquo;
              </span>
              .
            </p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="bg-secondary text-secondary-foreground focus-visible:outline-ring inline-flex h-8 cursor-pointer items-center justify-center rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              Reset filter
            </button>
          </div>
        )}

        {/* Quick Archive Tag Pills */}
        {topTags.length > 0 && (
          <div className="border-border/60 border-t pt-3.5">
            <p className="text-muted-foreground mb-2.5 text-xs font-semibold tracking-wider uppercase">
              Popular Tags
            </p>
            <div className="flex flex-wrap gap-1.5">
              {topTags.map((tag) => (
                <a
                  key={tag}
                  href={`/posts?tag=${encodeURIComponent(tag)}`}
                  className="bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-ring rounded-full px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  #{tag}
                </a>
              ))}
            </div>
          </div>
        )}
      </motion.aside>
    </div>
  );
}
