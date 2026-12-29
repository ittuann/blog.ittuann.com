import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { create } from "zustand";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from "motion/react";
import {
  IconArrowBack,
  IconArrowsUpDown,
  IconArrowUpRight,
  IconClock,
  IconFileText,
  IconFilterOff,
  IconFolder,
  IconHash,
  IconLoader2,
  IconSearch,
  IconSparkles,
  IconTags,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/* ============================================================================
 * Pagefind Client Runtime Types
 * ========================================================================== */

interface PagefindSubResult {
  title: string;
  url: string;
  excerpt: string;
}

interface PagefindResultData {
  url: string;
  excerpt: string;
  word_count: number;
  meta: {
    title?: string;
    description?: string;
    date?: string;
    image?: string;
    image_alt?: string;
    [key: string]: string | undefined;
  };
  filters: Record<string, string[]>;
  sub_results?: PagefindSubResult[];
}

interface PagefindSearchItem {
  id: string;
  score: number;
  data: () => Promise<PagefindResultData>;
}

type PagefindFilterCounts = Record<string, Record<string, number>>;

interface PagefindSearchOptions {
  filters?: Record<string, string | string[]>;
  sort?: Record<string, "asc" | "desc">;
}

interface PagefindSearchResponse {
  results: PagefindSearchItem[];
  unfilteredResultCount: number;
  filters: PagefindFilterCounts;
  totalFilters: PagefindFilterCounts;
  timings: {
    preload: number;
    search: number;
    total: number;
  };
}

interface PagefindModule {
  init: () => Promise<void>;
  options: (opts: { excerptLength?: number }) => Promise<void>;
  preload: (term: string, options?: PagefindSearchOptions) => Promise<void>;
  filters: () => Promise<PagefindFilterCounts>;
  search: (
    term: string | null,
    options?: PagefindSearchOptions,
  ) => Promise<PagefindSearchResponse>;
  debouncedSearch: (
    term: string | null,
    options?: PagefindSearchOptions,
    debounceTimeoutMs?: number,
  ) => Promise<PagefindSearchResponse | null>;
}

/** Hydrated result card rendered in the command palette. */
interface HydratedSearchResult {
  id: string;
  url: string;
  title: string;
  description: string;
  date: string;
  image?: string;
  categories: string[];
  tags: string[];
  excerpt: string;
  subResults: PagefindSubResult[];
  extraSectionCount: number;
}

/** Flattened keyboard-navigable entry (either a post card or an indented section link). */
interface NavigableEntry {
  key: string;
  domId: string;
  url: string;
  title: string;
}

/* ============================================================================
 * Constants & Helpers
 * ========================================================================== */

const RECENT_STORAGE_KEY = "blog-pagefind-recent";
const MAX_RECENT_QUERIES = 6;
const INITIAL_BATCH_SIZE = 10;
const BATCH_STEP = 10;
const MAX_SUB_RESULTS = 3;
const DEBOUNCE_MS = 140;

const QUICK_ROUTES = [
  { href: "/", label: "Home" },
  { href: "/posts", label: "All Blogs" },
  { href: "/about", label: "About" },
] as const;

const NAMED_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#x27;": "'",
  "&nbsp;": " ",
};

/** Decodes HTML character entities produced by Pagefind's excerpt serializer. */
function decodeHtmlEntities(input: string): string {
  return input
    .replace(
      /&(?:amp|lt|gt|quot|nbsp|#39|#x27);/gi,
      (entity) => NAMED_ENTITIES[entity.toLowerCase()] ?? entity,
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
}

/**
 * Safely converts Pagefind's `<mark>...</mark>` excerpt strings into React nodes
 * without touching `innerHTML` or `dangerouslySetInnerHTML`.
 */
function renderHighlightedExcerpt(excerpt: string): React.ReactNode {
  if (!excerpt) return null;

  const parts: React.ReactNode[] = [];
  const markPattern = /<mark>([\s\S]*?)<\/mark>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = markPattern.exec(excerpt)) !== null) {
    if (match.index > lastIndex) {
      const plain = decodeHtmlEntities(
        excerpt.slice(lastIndex, match.index).replace(/<[^>]*>/g, ""),
      );
      if (plain) parts.push(plain);
    }

    const highlighted = decodeHtmlEntities(
      match[1].replace(/<[^>]*>/g, ""),
    );
    if (highlighted) {
      parts.push(
        <mark
          key={`mark-${keyCounter++}`}
          className="bg-secondary text-primary dark:bg-primary/25 dark:text-primary rounded-xs px-1 py-0.5 font-semibold"
        >
          {highlighted}
        </mark>,
      );
    }

    lastIndex = markPattern.lastIndex;
  }

  if (lastIndex < excerpt.length) {
    const tail = decodeHtmlEntities(
      excerpt.slice(lastIndex).replace(/<[^>]*>/g, ""),
    );
    if (tail) parts.push(tail);
  }

  return parts;
}

/** Reads persisted recent search queries safely on the client. */
function readRecentQueries(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, MAX_RECENT_QUERIES);
  } catch {
    return [];
  }
}

/** Persists recent search queries safely to `localStorage`. */
function writeRecentQueries(queries: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(queries));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

/* ============================================================================
 * Top-Layer Exit Animation Detection (Modern Web Guidance)
 * ========================================================================== */

let cachedDisplayTransitionSupport: boolean | undefined;

/**
 * Probes whether the current browser actually transitions `display` with `allow-discrete`
 * (guards against Firefox parsing `allow-discrete` without transitioning `display`).
 */
function canTransitionDisplay(): boolean {
  if (cachedDisplayTransitionSupport !== undefined) {
    return cachedDisplayTransitionSupport;
  }
  if (
    typeof window === "undefined" ||
    !window.CSS?.supports?.("transition-behavior", "allow-discrete") ||
    !document.body
  ) {
    return false;
  }

  const probe = document.createElement("div");
  probe.style.cssText =
    "transition: display 1s allow-discrete !important; display: block;";
  document.body.appendChild(probe);
  window.getComputedStyle(probe).display;
  probe.style.display = "none";
  cachedDisplayTransitionSupport =
    window.getComputedStyle(probe).display === "block";
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.CSS?.supports?.("overlay", "auto")) &&
    canTransitionDisplay()
  );
}

/* ============================================================================
 * Lazy Pagefind Module Loader
 * ========================================================================== */

let pagefindPromise: Promise<PagefindModule> | null = null;

/** Lazily loads and initializes `/pagefind/pagefind.js` once per page session. */
function loadPagefind(): Promise<PagefindModule> {
  if (!pagefindPromise) {
    pagefindPromise = (async () => {
      const runtimeUrl = new URL(
        "/pagefind/pagefind.js",
        window.location.origin,
      ).href;
      const mod = (await import(
        /* @vite-ignore */ runtimeUrl
      )) as PagefindModule;
      await mod.options({ excerptLength: 22 });
      await mod.init();
      return mod;
    })().catch((error) => {
      // Allow retrying on subsequent opens if a transient network glitch occurred
      pagefindPromise = null;
      throw error;
    });
  }
  return pagefindPromise;
}

/* ============================================================================
 * Co-located Zustand Store
 * ========================================================================== */

interface SearchStoreState {
  isOpen: boolean;
  query: string;
  selectedCategory: string | null;
  selectedTag: string | null;
  activeIndex: number;
  recentQueries: string[];
  setIsOpen: (isOpen: boolean) => void;
  setQuery: (query: string) => void;
  setSelectedCategory: (category: string | null) => void;
  setSelectedTag: (tag: string | null) => void;
  clearFilters: () => void;
  setActiveIndex: (index: number) => void;
  hydrateRecent: () => void;
  recordRecentQuery: (query: string) => void;
  removeRecentQuery: (query: string) => void;
  clearRecentQueries: () => void;
}

const useSearchStore = create<SearchStoreState>((set) => ({
  isOpen: false,
  query: "",
  selectedCategory: null,
  selectedTag: null,
  activeIndex: 0,
  recentQueries: [],
  setIsOpen: (isOpen) => set({ isOpen }),
  setQuery: (query) => set({ query, activeIndex: 0 }),
  setSelectedCategory: (selectedCategory) =>
    set({ selectedCategory, activeIndex: 0 }),
  setSelectedTag: (selectedTag) => set({ selectedTag, activeIndex: 0 }),
  clearFilters: () =>
    set({ selectedCategory: null, selectedTag: null, activeIndex: 0 }),
  setActiveIndex: (activeIndex) => set({ activeIndex }),
  hydrateRecent: () => set({ recentQueries: readRecentQueries() }),
  recordRecentQuery: (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    set((state) => {
      const next = [
        trimmed,
        ...state.recentQueries.filter(
          (item) => item.toLowerCase() !== trimmed.toLowerCase(),
        ),
      ].slice(0, MAX_RECENT_QUERIES);
      writeRecentQueries(next);
      return { recentQueries: next };
    });
  },
  removeRecentQuery: (target) =>
    set((state) => {
      const next = state.recentQueries.filter((item) => item !== target);
      writeRecentQueries(next);
      return { recentQueries: next };
    }),
  clearRecentQueries: () => {
    writeRecentQueries([]);
    set({ recentQueries: [] });
  },
}));

/* ============================================================================
 * SiteSearch Component
 * ========================================================================== */

/**
 * Full-site static search command palette powered by Pagefind's headless JS API.
 *
 * Uses a native `<dialog closedby="any">` modal opened via `showModal()` for
 * top-layer accessibility, focus containment, and smooth `@starting-style` transitions.
 */
export default function SiteSearch() {
  const {
    isOpen,
    query,
    selectedCategory,
    selectedTag,
    activeIndex,
    recentQueries,
    setIsOpen,
    setQuery,
    setSelectedCategory,
    setSelectedTag,
    clearFilters,
    setActiveIndex,
    hydrateRecent,
    recordRecentQuery,
    removeRecentQuery,
    clearRecentQueries,
  } = useSearchStore();

  const prefersReducedMotion = useReducedMotion();
  const baseId = useId();
  const dialogTitleId = `${baseId}-title`;
  const listboxId = `${baseId}-results`;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsScrollerRef = useRef<HTMLDivElement>(null);
  const closingPromiseRef = useRef<Promise<void> | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 });
  const rawItemsRef = useRef<PagefindSearchItem[]>([]);
  const searchGenerationRef = useRef(0);

  const [engineState, setEngineState] = useState<
    "idle" | "loading" | "ready" | "unavailable"
  >("idle");
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [allFilters, setAllFilters] = useState<PagefindFilterCounts>({});
  const [activeFilterCounts, setActiveFilterCounts] =
    useState<PagefindFilterCounts>({});
  const [hydratedResults, setHydratedResults] = useState<
    HydratedSearchResult[]
  >([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [searchMs, setSearchMs] = useState<number | null>(null);

  /** Converts a raw Pagefind result payload into a normalized UI card model. */
  const normalizeResult = useCallback(
    async (item: PagefindSearchItem): Promise<HydratedSearchResult> => {
      const data = await item.data();
      const title = data.meta?.title?.trim() || "Untitled";
      const allSubs = (data.sub_results ?? []).filter(
        (sub) =>
          sub.url.includes("#") &&
          sub.title.trim().length > 0 &&
          sub.title.trim() !== title,
      );

      return {
        id: item.id,
        url: data.url,
        title,
        description: data.meta?.description?.trim() || "",
        date: data.meta?.date?.trim() || "",
        image: data.meta?.image,
        categories: data.filters?.category ?? [],
        tags: data.filters?.tag ?? [],
        excerpt: data.excerpt ?? "",
        subResults: allSubs.slice(0, MAX_SUB_RESULTS),
        extraSectionCount: Math.max(0, allSubs.length - MAX_SUB_RESULTS),
      };
    },
    [],
  );

  /** Warms up `/pagefind/pagefind.js` and loads global category/tag facets. */
  const ensureEngineReady = useCallback(async () => {
    if (engineState === "ready") return loadPagefind();
    setEngineState((prev) => (prev === "ready" ? prev : "loading"));
    try {
      const pf = await loadPagefind();
      const facets = await pf.filters();
      setAllFilters(facets);
      setActiveFilterCounts((prev) =>
        Object.keys(prev).length > 0 ? prev : facets,
      );
      setEngineState("ready");
      return pf;
    } catch {
      setEngineState("unavailable");
      return null;
    }
  }, [engineState]);

  /** Opens the native `<dialog>` in the top layer and focuses the search input. */
  const openDialog = useCallback(
    (initialQuery?: string) => {
      const dialog = dialogRef.current;
      if (!dialog) return;

      dialog.removeAttribute("data-closing");
      if (typeof initialQuery === "string") {
        setQuery(initialQuery);
      }

      if (!dialog.open) {
        dialog.showModal();
      }
      setIsOpen(true);
      void ensureEngineReady();

      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    },
    [ensureEngineReady, setIsOpen, setQuery],
  );

  /** Animates the dialog out of the top layer (with fallback where needed) before closing. */
  const closeDialog = useCallback(async () => {
    const dialog = dialogRef.current;
    if (!dialog || !dialog.open) {
      setIsOpen(false);
      return;
    }
    if (closingPromiseRef.current) {
      return closingPromiseRef.current;
    }

    const runClose = async () => {
      if (!supportsTopLayerExit()) {
        dialog.setAttribute("data-closing", "");
        const animations = dialog.getAnimations({ subtree: true });
        if (animations.length > 0) {
          await Promise.race([
            Promise.allSettled(animations.map((a) => a.finished)),
            new Promise((resolve) => window.setTimeout(resolve, 260)),
          ]);
        }
        if (!dialog.hasAttribute("data-closing")) return;
        dialog.removeAttribute("data-closing");
      }
      if (dialog.open) {
        dialog.close();
      }
      setIsOpen(false);
    };

    closingPromiseRef.current = runClose().finally(() => {
      closingPromiseRef.current = null;
    });
    return closingPromiseRef.current;
  }, [setIsOpen]);

  // Hydrate recent queries on client mount
  useEffect(() => {
    hydrateRecent();
  }, [hydrateRecent]);

  // Attach native `<dialog>` events + `closedby="any"` fallback for Safari
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      dialog.removeAttribute("data-closing");
      setIsOpen(false);
    };

    const handleCancel = (event: Event) => {
      if (!supportsTopLayerExit()) {
        event.preventDefault();
        void closeDialog();
      }
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("cancel", handleCancel);

    // Fallback for browsers that do not yet implement `<dialog closedby="any">`
    let cleanupLightDismiss: (() => void) | undefined;
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = e.target === dialog && isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && e.target === dialog && isOutside(e)) {
          void closeDialog();
        }
        pressedOutside = false;
      };
      dialog.addEventListener("pointerdown", onPointerDown);
      dialog.addEventListener("pointerup", onPointerUp);
      cleanupLightDismiss = () => {
        dialog.removeEventListener("pointerdown", onPointerDown);
        dialog.removeEventListener("pointerup", onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("cancel", handleCancel);
      cleanupLightDismiss?.();
    };
  }, [closeDialog, setIsOpen]);

  // Global keyboard shortcuts (`Cmd/Ctrl + K`, `/`) and programmatic `site-search:open` event
  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      return (
        target.isContentEditable ||
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT"
      );
    };

    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        if (dialogRef.current?.open) {
          void closeDialog();
        } else {
          openDialog();
        }
        return;
      }

      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !dialogRef.current?.open &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        openDialog();
      }
    };

    const handleCustomOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ query?: string }>).detail;
      openDialog(detail?.query);
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    window.addEventListener("site-search:open", handleCustomOpen);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
      window.removeEventListener("site-search:open", handleCustomOpen);
    };
  }, [closeDialog, openDialog]);

  const hasActiveCriteria =
    query.trim().length > 0 ||
    selectedCategory !== null ||
    selectedTag !== null;

  // Execute Pagefind search whenever query or active category/tag filters change
  useEffect(() => {
    if (!isOpen) return;

    const trimmed = query.trim();
    const hasFilters = selectedCategory !== null || selectedTag !== null;

    if (!trimmed && !hasFilters) {
      searchGenerationRef.current += 1;
      rawItemsRef.current = [];
      setHydratedResults([]);
      setTotalMatches(0);
      setSearchMs(null);
      setIsSearching(false);
      setActiveFilterCounts(allFilters);
      return;
    }

    const generation = ++searchGenerationRef.current;
    setIsSearching(true);

    const runSearch = async () => {
      const pf = await ensureEngineReady();
      if (!pf || generation !== searchGenerationRef.current) {
        setIsSearching(false);
        return;
      }

      const filters: Record<string, string[]> = {};
      if (selectedCategory) filters.category = [selectedCategory];
      if (selectedTag) filters.tag = [selectedTag];

      const searchOptions: PagefindSearchOptions = {
        filters,
        // Sort newest-first when browsing purely by category/tag without a search term
        ...(trimmed ? {} : { sort: { date: "desc" } }),
      };

      const response = trimmed
        ? await pf.debouncedSearch(trimmed, searchOptions, DEBOUNCE_MS)
        : await pf.search(null, searchOptions);

      // `debouncedSearch` resolves to `null` when superseded by a newer keystroke
      if (!response || generation !== searchGenerationRef.current) {
        return;
      }

      rawItemsRef.current = response.results;
      setTotalMatches(response.results.length);
      setActiveFilterCounts(response.filters);
      setSearchMs(Math.max(1, Math.round(response.timings.total)));

      const initialSlice = response.results.slice(0, INITIAL_BATCH_SIZE);
      const hydrated = await Promise.all(initialSlice.map(normalizeResult));

      if (generation !== searchGenerationRef.current) return;

      setHydratedResults(hydrated);
      setActiveIndex(0);
      setIsSearching(false);
      resultsScrollerRef.current?.scrollTo({ top: 0 });
    };

    void runSearch();
  }, [
    allFilters,
    ensureEngineReady,
    isOpen,
    normalizeResult,
    query,
    selectedCategory,
    selectedTag,
    setActiveIndex,
  ]);

  /** Hydrates the next batch of search results on demand. */
  const handleLoadMore = useCallback(async () => {
    if (isLoadingMore) return;
    const currentLen = hydratedResults.length;
    const remaining = rawItemsRef.current.slice(
      currentLen,
      currentLen + BATCH_STEP,
    );
    if (remaining.length === 0) return;

    const generation = searchGenerationRef.current;
    setIsLoadingMore(true);
    try {
      const nextBatch = await Promise.all(remaining.map(normalizeResult));
      if (generation === searchGenerationRef.current) {
        setHydratedResults((prev) => [...prev, ...nextBatch]);
      }
    } finally {
      setIsLoadingMore(false);
    }
  }, [hydratedResults.length, isLoadingMore, normalizeResult]);

  /** Flattened navigable entries across post cards and their deep section anchors. */
  const navigableEntries = useMemo<NavigableEntry[]>(() => {
    const list: NavigableEntry[] = [];
    for (const post of hydratedResults) {
      list.push({
        key: `post-${post.id}`,
        domId: `${baseId}-opt-post-${post.id}`,
        url: post.url,
        title: post.title,
      });
      post.subResults.forEach((sub, idx) => {
        list.push({
          key: `sub-${post.id}-${idx}`,
          domId: `${baseId}-opt-sub-${post.id}-${idx}`,
          url: sub.url,
          title: sub.title,
        });
      });
    }
    return list;
  }, [baseId, hydratedResults]);

  /** Lookup map from entry key (`post-...` / `sub-...`) to its flat navigation index. */
  const entryIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    navigableEntries.forEach((entry, index) => {
      map.set(entry.key, index);
    });
    return map;
  }, [navigableEntries]);

  const clampedActiveIndex =
    navigableEntries.length > 0
      ? Math.min(activeIndex, navigableEntries.length - 1)
      : -1;
  const activeEntry =
    clampedActiveIndex >= 0 ? navigableEntries[clampedActiveIndex] : null;

  /** Navigates to a selected result URL, handling same-page `#hash` jumps seamlessly. */
  const navigateToResult = useCallback(
    (targetUrl: string, openInNewTab = false) => {
      const trimmed = query.trim();
      if (trimmed) {
        recordRecentQuery(trimmed);
      }

      if (openInNewTab) {
        window.open(targetUrl, "_blank", "noopener,noreferrer");
        return;
      }

      const resolved = new URL(targetUrl, window.location.origin);
      const normalizePath = (p: string) => p.replace(/\/+$/, "") || "/";
      const isSamePageHash =
        resolved.origin === window.location.origin &&
        normalizePath(resolved.pathname) ===
          normalizePath(window.location.pathname) &&
        resolved.hash.length > 1;

      void closeDialog().then(() => {
        if (isSamePageHash) {
          const decodedHash = decodeURIComponent(resolved.hash.slice(1));
          window.history.pushState(null, "", resolved.hash);
          const headingEl =
            document.getElementById(decodedHash) ??
            document.getElementById(resolved.hash.slice(1));
          headingEl?.scrollIntoView({
            behavior: prefersReducedMotion ? "auto" : "smooth",
          });
          window.dispatchEvent(
            new CustomEvent("toc:navigate", { detail: { id: decodedHash } }),
          );
        } else {
          window.location.assign(targetUrl);
        }
      });
    },
    [closeDialog, prefersReducedMotion, query, recordRecentQuery],
  );

  /** Handles `ArrowDown`, `ArrowUp`, `Home`, `End`, and `Enter` inside the command palette. */
  const handleInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (navigableEntries.length === 0) return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const next = (clampedActiveIndex + 1) % navigableEntries.length;
        setActiveIndex(next);
        document
          .getElementById(navigableEntries[next].domId)
          ?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        const prev =
          (clampedActiveIndex - 1 + navigableEntries.length) %
          navigableEntries.length;
        setActiveIndex(prev);
        document
          .getElementById(navigableEntries[prev].domId)
          ?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" && activeEntry) {
        event.preventDefault();
        navigateToResult(activeEntry.url, event.metaKey || event.ctrlKey);
      }
    },
    [activeEntry, clampedActiveIndex, navigableEntries, navigateToResult, setActiveIndex],
  );

  /** Updates active index only when the pointer physically moves (prevents scroll-fight). */
  const handleItemPointerMove = useCallback(
    (event: React.PointerEvent, index: number) => {
      if (
        lastPointerPosRef.current.x === event.clientX &&
        lastPointerPosRef.current.y === event.clientY
      ) {
        return;
      }
      lastPointerPosRef.current = { x: event.clientX, y: event.clientY };
      if (index !== activeIndex) {
        setActiveIndex(index);
      }
    },
    [activeIndex, setActiveIndex],
  );

  // Sorted category and top tag facets for filter bar & empty-state discovery
  const sortedCategories = useMemo(() => {
    const source = allFilters.category ?? {};
    const live = activeFilterCounts.category ?? {};
    return Object.entries(source)
      .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
      .map(([name, total]) => ({
        name,
        count: hasActiveCriteria ? (live[name] ?? 0) : total,
      }));
  }, [activeFilterCounts.category, allFilters.category, hasActiveCriteria]);

  const topTags = useMemo(() => {
    const source = allFilters.tag ?? {};
    const live = activeFilterCounts.tag ?? {};
    return Object.entries(source)
      .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
      .slice(0, 14)
      .map(([name, total]) => ({
        name,
        count: hasActiveCriteria ? (live[name] ?? 0) : total,
      }));
  }, [activeFilterCounts.tag, allFilters.tag, hasActiveCriteria]);

  const remainingResultsCount = Math.max(
    0,
    totalMatches - hydratedResults.length,
  );

  return (
    <MotionConfig reducedMotion="user">
      {/* Header Trigger: compact command pill on desktop, icon button on mobile */}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Search blog posts"
        title="Search (/)"
        onMouseEnter={() => void ensureEngineReady()}
        onFocus={() => void ensureEngineReady()}
        onClick={() => openDialog()}
        className="text-primary hover:bg-secondary sm:hidden"
      >
        <IconSearch size={19} stroke={2} />
      </Button>

      <button
        type="button"
        aria-label="Search blog posts"
        title="Search (/)"
        onMouseEnter={() => void ensureEngineReady()}
        onFocus={() => void ensureEngineReady()}
        onClick={() => openDialog()}
        className="group border-border/70 bg-background/55 text-muted-foreground hover:border-primary/35 hover:bg-secondary/70 hover:text-primary focus-visible:ring-ring hidden h-7.5 cursor-pointer items-center gap-2 rounded-full border pr-2 pl-2.5 text-xs font-medium backdrop-blur-xs transition-all focus-visible:ring-2 focus-visible:outline-none sm:inline-flex"
      >
        <IconSearch
          size={14}
          stroke={2}
          className="text-primary shrink-0 transition-transform duration-200 group-hover:scale-110 motion-reduce:transform-none"
          aria-hidden="true"
        />
        <span>Search</span>
        <kbd className="border-border/80 bg-muted/75 text-muted-foreground group-hover:border-primary/25 group-hover:text-primary rounded-full border px-1.5 py-0.5 font-mono text-xs leading-none tracking-tight transition-colors">
          /
        </kbd>
      </button>

      {/* Native Top-Layer Modal Dialog (styled strictly with Tailwind CSS 4 & shadcn tokens) */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        {...({ closedby: "any" } as Record<string, string>)}
        className={cn(
          "border-border/80 bg-popover/94 text-popover-foreground dark:bg-popover/92 mx-auto mt-10 mb-auto w-[calc(100%-1.25rem)] max-w-2xl overflow-hidden rounded-2xl border p-0 shadow-2xl backdrop-blur-md focus:outline-none sm:mt-16",
          // Modal & ::backdrop scroll containment + backdrop surface via shadcn tokens
          "[&:modal]:overscroll-contain backdrop:overflow-hidden backdrop:overscroll-contain",
          "backdrop:bg-background/60 backdrop:backdrop-blur-xs",
          // Top-layer entry (@starting-style) & exit transitions via Tailwind CSS 4 variants
          "opacity-0 open:not-data-[closing]:opacity-100 starting:open:not-data-[closing]:opacity-0",
          "motion-safe:-translate-y-2 motion-safe:scale-97 motion-safe:open:not-data-[closing]:translate-y-0 motion-safe:open:not-data-[closing]:scale-100 starting:motion-safe:open:not-data-[closing]:-translate-y-2 starting:motion-safe:open:not-data-[closing]:scale-97",
          "transition-[opacity,translate,scale,display,overlay] duration-200 ease-out [transition-behavior:allow-discrete] motion-reduce:duration-100",
          "backdrop:opacity-0 open:not-data-[closing]:backdrop:opacity-100 starting:open:not-data-[closing]:backdrop:opacity-0",
          "backdrop:transition-[opacity,display,overlay] backdrop:duration-200 backdrop:ease-out backdrop:[transition-behavior:allow-discrete] motion-reduce:backdrop:duration-100",
        )}
      >
        <h1 id={dialogTitleId} className="sr-only">
          Search air wish Blog
        </h1>

        <div className="flex max-h-[82dvh] flex-col sm:max-h-156">
          {/* ================================================================
           * Top Command Input Bar
           * ================================================================ */}
          <div className="border-border/70 flex items-center gap-2.5 border-b px-3.5 py-2.5 sm:px-4">
            <div className="text-primary flex size-5 shrink-0 items-center justify-center">
              {isSearching || engineState === "loading" ? (
                <IconLoader2
                  size={18}
                  stroke={2}
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <IconSearch size={18} stroke={2} aria-hidden="true" />
              )}
            </div>

            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={navigableEntries.length > 0}
              aria-controls={listboxId}
              aria-activedescendant={activeEntry?.domId}
              aria-autocomplete="list"
              aria-label="Search posts, headings, and topics"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder='Search posts, headings, or "exact phrase"...'
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              className="text-popover-foreground placeholder:text-muted-foreground h-8 min-w-0 flex-1 bg-transparent text-sm outline-none sm:text-base"
            />

            {/* Live telemetry pill: match count + search duration */}
            {hasActiveCriteria && engineState === "ready" && !isSearching && (
              <span
                aria-live="polite"
                className="bg-secondary/75 text-secondary-foreground hidden shrink-0 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums sm:inline-flex"
              >
                {totalMatches} {totalMatches === 1 ? "hit" : "hits"}
                {searchMs !== null ? ` · ${searchMs}ms` : ""}
              </span>
            )}

            {/* Clear query control */}
            {query.length > 0 && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="text-muted-foreground hover:bg-secondary/70 hover:text-popover-foreground focus-visible:ring-ring inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <IconX size={15} stroke={2} aria-hidden="true" />
              </button>
            )}

            {/* Explicit visible close button */}
            <button
              type="button"
              aria-label="Close search dialog"
              onClick={() => void closeDialog()}
              className="border-border/80 bg-muted/65 text-muted-foreground hover:bg-secondary hover:text-secondary-foreground focus-visible:ring-ring inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              <span>ESC</span>
            </button>
          </div>

          {/* ================================================================
           * Active / Category Facet Filter Strip
           * ================================================================ */}
          {(sortedCategories.length > 0 || selectedTag !== null) && (
            <div className="border-border/55 bg-muted/25 flex flex-wrap items-center gap-1.5 border-b px-3.5 py-2 sm:px-4">
              <span className="text-muted-foreground mr-0.5 flex items-center gap-1 text-xs">
                <IconFolder size={13} stroke={2} aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Scope</span>
              </span>

              <button
                type="button"
                onClick={() => setSelectedCategory(null)}
                className={cn(
                  "inline-flex cursor-pointer items-center rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors",
                  "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                  selectedCategory === null
                    ? "bg-primary text-primary-foreground"
                    : "border-border/80 bg-background/60 text-muted-foreground hover:bg-secondary/70 hover:text-secondary-foreground border",
                )}
              >
                All
              </button>

              {sortedCategories.map((cat) => {
                const isSelected = selectedCategory === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() =>
                      setSelectedCategory(isSelected ? null : cat.name)
                    }
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors",
                      "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                      isSelected
                        ? "bg-primary text-primary-foreground"
                        : "border-border/80 bg-background/60 text-popover-foreground/85 hover:bg-secondary/70 hover:text-secondary-foreground border",
                    )}
                  >
                    <span>{cat.name}</span>
                    <span
                      className={cn(
                        "rounded-full px-1 text-xs leading-tight tabular-nums",
                        isSelected
                          ? "bg-primary-foreground/20 text-primary-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {cat.count}
                    </span>
                  </button>
                );
              })}

              {/* Active Tag Pill (removable) */}
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  aria-label={`Remove tag filter ${selectedTag}`}
                  className="bg-primary text-primary-foreground hover:bg-primary/85 focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span>#{selectedTag}</span>
                  <IconX size={12} stroke={2.25} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* ================================================================
           * Scrollable Results & Discovery Viewport
           * ================================================================ */}
          <div
            ref={resultsScrollerRef}
            id={listboxId}
            role="listbox"
            aria-label="Search results"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [scrollbar-width:thin] [scrollbar-color:color-mix(in_oklab,var(--muted-foreground)_40%,transparent)_transparent] sm:p-3.5"
          >
            {/* 1. Index unavailable state (e.g., fresh `pnpm dev` before `pnpm build`) */}
            {engineState === "unavailable" && (
              <div className="border-destructive/30 bg-destructive/10 text-destructive my-4 rounded-xl border p-4 text-sm">
                <p className="font-semibold">
                  Pagefind search index is not available yet.
                </p>
                <p className="text-popover-foreground/80 mt-1.5 text-xs leading-relaxed">
                  Run{" "}
                  <code className="bg-secondary text-secondary-foreground rounded-sm px-1.5 py-0.5 font-semibold">
                    pnpm build
                  </code>{" "}
                  once to generate{" "}
                  <code className="bg-secondary text-secondary-foreground rounded-sm px-1.5 py-0.5">
                    dist/pagefind/
                  </code>{" "}
                  so full-site search can be served in local development.
                </p>
              </div>
            )}

            {/* 2. Empty query + no filters: Recent Searches, Topic Chips & Quick Routes */}
            {engineState !== "unavailable" && !hasActiveCriteria && (
              <div className="space-y-5 py-1">
                {/* Recent Searches */}
                {recentQueries.length > 0 && (
                  <section aria-label="Recent searches">
                    <div className="mb-2 flex items-center justify-between px-1">
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase">
                        <IconClock size={13} stroke={2} aria-hidden="true" />
                        Recent Searches
                      </span>
                      <button
                        type="button"
                        onClick={clearRecentQueries}
                        className="text-muted-foreground hover:text-destructive inline-flex cursor-pointer items-center gap-1 text-xs transition-colors"
                      >
                        <IconTrash size={12} stroke={2} aria-hidden="true" />
                        Clear
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {recentQueries.map((recent) => (
                        <div
                          key={recent}
                          className="border-border/75 bg-muted/45 hover:border-primary/35 hover:bg-secondary/65 group inline-flex items-center rounded-full border text-xs transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setQuery(recent);
                              inputRef.current?.focus();
                            }}
                            className="text-popover-foreground group-hover:text-primary cursor-pointer py-1 pr-1.5 pl-2.5 font-medium transition-colors"
                          >
                            {recent}
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove "${recent}" from recent searches`}
                            onClick={() => removeRecentQuery(recent)}
                            className="text-muted-foreground hover:text-destructive cursor-pointer py-1 pr-2 pl-0.5 transition-colors"
                          >
                            <IconX size={12} stroke={2} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Explore by Tag */}
                {topTags.length > 0 && (
                  <section aria-label="Explore by tag">
                    <div className="mb-2 flex items-center gap-1.5 px-1">
                      <IconTags
                        size={13}
                        stroke={2}
                        className="text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                        Filter by Tag
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {topTags.map((tag) => (
                        <button
                          key={tag.name}
                          type="button"
                          onClick={() => {
                            setSelectedTag(tag.name);
                            inputRef.current?.focus();
                          }}
                          className="bg-secondary/70 text-primary hover:bg-secondary focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <span>#{tag.name}</span>
                          <span className="text-muted-foreground text-xs font-normal tabular-nums">
                            {tag.count}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {/* Quick Navigation */}
                <section aria-label="Quick navigation">
                  <div className="mb-2 flex items-center gap-1.5 px-1">
                    <IconSparkles
                      size={13}
                      stroke={2}
                      className="text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                      Quick Jump
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {QUICK_ROUTES.map((route) => (
                      <a
                        key={route.href}
                        href={route.href}
                        onClick={() => void closeDialog()}
                        className="group border-border/65 bg-muted/35 text-popover-foreground hover:border-primary/35 hover:bg-secondary/65 hover:text-primary focus-visible:ring-ring flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold no-underline transition-all focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <span>{route.label}</span>
                        <IconArrowUpRight
                          size={14}
                          stroke={2}
                          className="text-muted-foreground group-hover:text-primary transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transform-none"
                          aria-hidden="true"
                        />
                      </a>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {/* 3. Zero Matches State */}
            {engineState === "ready" &&
              hasActiveCriteria &&
              !isSearching &&
              hydratedResults.length === 0 && (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <div className="bg-secondary/75 text-primary mb-3 flex size-11 items-center justify-center rounded-2xl">
                    <IconFilterOff size={22} stroke={1.8} aria-hidden="true" />
                  </div>
                  <p className="text-popover-foreground text-sm font-semibold">
                    No matching posts found
                  </p>
                  <p className="text-muted-foreground mt-1 max-w-sm text-xs leading-relaxed">
                    Try another keyword, remove active category/tag filters, or
                    search with shorter terms.
                  </p>
                  {(selectedCategory !== null ||
                    selectedTag !== null ||
                    query.length > 0) && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {(selectedCategory !== null || selectedTag !== null) && (
                        <button
                          type="button"
                          onClick={() => {
                            clearFilters();
                            inputRef.current?.focus();
                          }}
                          className="bg-secondary text-secondary-foreground hover:bg-secondary/80 cursor-pointer rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          Clear filters
                        </button>
                      )}
                      {query.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuery("");
                            inputRef.current?.focus();
                          }}
                          className="bg-primary text-primary-foreground hover:bg-primary/85 cursor-pointer rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          Reset query
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

            {/* 4. Search Results List with Deep Section Sub-Results */}
            {hydratedResults.length > 0 && (
              <div className="space-y-2">
                <AnimatePresence initial={false}>
                  {hydratedResults.map((result) => {
                    const postKey = `post-${result.id}`;
                    const postNavIdx = entryIndexMap.get(postKey) ?? -1;
                    const isPostActive = postNavIdx === clampedActiveIndex;
                    const postDomId = `${baseId}-opt-post-${result.id}`;

                    return (
                      <motion.div
                        key={result.id}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.16, ease: "easeOut" }}
                        className="border-border/55 bg-card/55 dark:bg-card/40 overflow-hidden rounded-xl border"
                      >
                        {/* Main Post Entry */}
                        <a
                          id={postDomId}
                          role="option"
                          aria-selected={isPostActive}
                          href={result.url}
                          onPointerMove={(e) =>
                            handleItemPointerMove(e, postNavIdx)
                          }
                          onClick={(e) => {
                            if (
                              e.button === 0 &&
                              !e.shiftKey &&
                              !e.altKey
                            ) {
                              e.preventDefault();
                              navigateToResult(
                                result.url,
                                e.metaKey || e.ctrlKey,
                              );
                            }
                          }}
                          className={cn(
                            "group relative flex items-start gap-3 p-3 no-underline transition-colors",
                            isPostActive
                              ? "text-popover-foreground"
                              : "text-popover-foreground/90 hover:bg-secondary/35",
                          )}
                        >
                          {isPostActive && (
                            <motion.span
                              layoutId="site-search-active-bg"
                              aria-hidden="true"
                              className="bg-secondary/75 dark:bg-secondary/85 pointer-events-none absolute inset-0 rounded-t-xl"
                              transition={{
                                type: "spring",
                                stiffness: 420,
                                damping: 34,
                                mass: 0.75,
                              }}
                            />
                          )}
                          {isPostActive && (
                            <motion.span
                              layoutId="site-search-active-rail"
                              aria-hidden="true"
                              className="bg-primary pointer-events-none absolute top-2 bottom-2 left-1 w-0.5 rounded-full"
                              transition={{
                                type: "spring",
                                stiffness: 440,
                                damping: 34,
                                mass: 0.7,
                              }}
                            />
                          )}

                          <div className="bg-secondary/80 text-primary relative z-10 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg">
                            <IconFileText
                              size={15}
                              stroke={2}
                              aria-hidden="true"
                            />
                          </div>

                          <div className="relative z-10 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                className={cn(
                                  "text-sm leading-snug font-semibold transition-colors",
                                  isPostActive
                                    ? "text-primary"
                                    : "text-popover-foreground group-hover:text-primary",
                                )}
                              >
                                {result.title}
                              </span>

                              {result.categories.map((cat) => (
                                <span
                                  key={cat}
                                  className="bg-secondary text-primary rounded-full px-2 py-0.5 text-xs leading-none font-semibold"
                                >
                                  {cat}
                                </span>
                              ))}

                              {result.date && (
                                <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                                  {result.date}
                                </span>
                              )}
                            </div>

                            {/* Snippet excerpt (or post description when browsing by filter only) */}
                            {(result.excerpt || result.description) && (
                              <p className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed">
                                {query.trim().length > 0 && result.excerpt
                                  ? renderHighlightedExcerpt(result.excerpt)
                                  : result.description}
                              </p>
                            )}

                            {/* Post tags */}
                            {result.tags.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                {result.tags.slice(0, 5).map((tag) => (
                                  <span
                                    key={tag}
                                    className="text-muted-foreground text-xs"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </a>

                        {/* Deep Section Sub-Results (`#heading` anchors) */}
                        {query.trim().length > 0 &&
                          result.subResults.length > 0 && (
                            <div className="border-border/50 bg-muted/20 relative border-t py-1.5 pr-2.5 pl-7">
                              {/* Vertical guide rail connecting sub-results to parent post */}
                              <span
                                aria-hidden="true"
                                className="bg-border pointer-events-none absolute top-2 bottom-2 left-6.25 w-px"
                              />

                              <div className="space-y-0.5">
                                {result.subResults.map((sub, subIdx) => {
                                  const subKey = `sub-${result.id}-${subIdx}`;
                                  const subNavIdx =
                                    entryIndexMap.get(subKey) ?? -1;
                                  const isSubActive =
                                    subNavIdx === clampedActiveIndex;
                                  const subDomId = `${baseId}-opt-sub-${result.id}-${subIdx}`;

                                  return (
                                    <a
                                      key={subKey}
                                      id={subDomId}
                                      role="option"
                                      aria-selected={isSubActive}
                                      href={sub.url}
                                      onPointerMove={(e) =>
                                        handleItemPointerMove(e, subNavIdx)
                                      }
                                      onClick={(e) => {
                                        if (
                                          e.button === 0 &&
                                          !e.shiftKey &&
                                          !e.altKey
                                        ) {
                                          e.preventDefault();
                                          navigateToResult(
                                            sub.url,
                                            e.metaKey || e.ctrlKey,
                                          );
                                        }
                                      }}
                                      className={cn(
                                        "group/sub relative flex items-start gap-2 rounded-lg px-2.5 py-1.5 no-underline transition-colors",
                                        isSubActive
                                          ? "text-popover-foreground"
                                          : "text-muted-foreground hover:bg-secondary/35 hover:text-popover-foreground",
                                      )}
                                    >
                                      {isSubActive && (
                                        <motion.span
                                          layoutId="site-search-active-bg"
                                          aria-hidden="true"
                                          className="bg-secondary/75 dark:bg-secondary/85 pointer-events-none absolute inset-0 rounded-lg"
                                          transition={{
                                            type: "spring",
                                            stiffness: 420,
                                            damping: 34,
                                            mass: 0.75,
                                          }}
                                        />
                                      )}
                                      {isSubActive && (
                                        <motion.span
                                          layoutId="site-search-active-rail"
                                          aria-hidden="true"
                                          className="bg-primary pointer-events-none absolute top-1.5 bottom-1.5 left-0.5 w-0.5 rounded-full"
                                          transition={{
                                            type: "spring",
                                            stiffness: 440,
                                            damping: 34,
                                            mass: 0.7,
                                          }}
                                        />
                                      )}

                                      <IconHash
                                        size={13}
                                        stroke={2}
                                        className={cn(
                                          "relative z-10 mt-0.5 shrink-0 transition-colors",
                                          isSubActive
                                            ? "text-primary"
                                            : "text-muted-foreground group-hover/sub:text-primary",
                                        )}
                                        aria-hidden="true"
                                      />
                                      <div className="relative z-10 min-w-0 flex-1">
                                        <div
                                          className={cn(
                                            "truncate text-xs font-semibold",
                                            isSubActive
                                              ? "text-primary"
                                              : "text-popover-foreground/90 group-hover/sub:text-primary",
                                          )}
                                        >
                                          {sub.title}
                                        </div>
                                        {sub.excerpt && (
                                          <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs leading-snug">
                                            {renderHighlightedExcerpt(
                                              sub.excerpt,
                                            )}
                                          </p>
                                        )}
                                      </div>
                                    </a>
                                  );
                                })}

                                {result.extraSectionCount > 0 && (
                                  <p className="text-muted-foreground px-2.5 pt-0.5 text-xs">
                                    +{result.extraSectionCount} more matching{" "}
                                    {result.extraSectionCount === 1
                                      ? "section"
                                      : "sections"}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}
                      </motion.div>
                    );
                  })}
                </AnimatePresence>

                {/* Progressive pagination button for large result sets */}
                {remainingResultsCount > 0 && (
                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      disabled={isLoadingMore}
                      onClick={() => void handleLoadMore()}
                      className="border-border/80 bg-secondary/65 text-primary hover:bg-secondary focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
                    >
                      {isLoadingMore && (
                        <IconLoader2
                          size={13}
                          stroke={2}
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        Show {Math.min(BATCH_STEP, remainingResultsCount)} more
                        ({remainingResultsCount} remaining)
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ================================================================
           * Footer Keyboard Hints & Attribution
           * ================================================================ */}
          <div className="border-border/60 bg-muted/30 text-muted-foreground flex items-center justify-between gap-3 border-t px-3.5 py-2 text-xs sm:px-4">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <kbd className="border-border bg-background/70 inline-flex size-5 items-center justify-center rounded-md border">
                  <IconArrowsUpDown size={11} stroke={2} aria-hidden="true" />
                </kbd>
                <span>Navigate</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="border-border bg-background/70 inline-flex size-5 items-center justify-center rounded-md border">
                  <IconArrowBack size={11} stroke={2} aria-hidden="true" />
                </kbd>
                <span>Open</span>
              </span>
              <span className="hidden items-center gap-1 sm:inline-flex">
                <kbd className="border-border bg-background/70 rounded-md border px-1.5 py-0.5 text-xs leading-none">
                  /
                </kbd>
                <span>Quick focus</span>
              </span>
            </div>
          </div>
        </div>
      </dialog>
    </MotionConfig>
  );
}
