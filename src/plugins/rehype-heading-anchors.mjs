// @ts-check

/** @type {Set<string>} */
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

/**
 * Tailwind CSS 4 utility classes applied to each heading element (`h1`–`h6`).
 * Provides sticky-header scroll offset, named group state, and transient target highlight.
 */
const HEADING_CLASSES = [
  "group/heading",
  "scroll-mt-20",
  "rounded-md",
  "transition-[background-color,box-shadow]",
  "duration-700",
  "ease-out",
  "focus:outline-none",
  "focus-visible:ring-2",
  "focus-visible:ring-ring",
  "focus-visible:ring-offset-2",
  "focus-visible:ring-offset-background",
  "data-[anchor-highlight=true]:bg-secondary/80",
  "data-[anchor-highlight=true]:ring-4",
  "data-[anchor-highlight=true]:ring-secondary/80",
  "data-[anchor-highlight=true]:duration-150",
  "motion-reduce:transition-none",
];

/**
 * Tailwind CSS 4 utility classes for the inline heading anchor link.
 * Uses `not-prose` to opt out of Tailwind Typography link overrides cleanly.
 */
const ANCHOR_CLASSES = [
  "not-prose",
  "relative",
  "ms-[0.35em]",
  "inline-flex",
  "size-[1.35em]",
  "items-center",
  "justify-center",
  "rounded-md",
  "align-middle",
  "text-[length:clamp(1rem,0.78em,1.625rem)]",
  "leading-none",
  "font-normal",
  "text-muted-foreground",
  "no-underline",
  "opacity-55",
  "transition-all",
  "duration-200",
  "ease-out",
  "pointer-fine:opacity-0",
  "pointer-fine:-translate-x-1",
  "pointer-fine:scale-90",
  "group-hover/heading:translate-x-0",
  "group-hover/heading:scale-100",
  "group-hover/heading:opacity-100",
  "group-focus-within/heading:translate-x-0",
  "group-focus-within/heading:scale-100",
  "group-focus-within/heading:opacity-100",
  "group-target/heading:translate-x-0",
  "group-target/heading:scale-100",
  "group-target/heading:bg-secondary",
  "group-target/heading:text-secondary-foreground",
  "group-target/heading:opacity-100",
  "hover:scale-105",
  "hover:bg-accent",
  "hover:text-accent-foreground",
  "hover:opacity-100",
  "active:scale-95",
  "focus-visible:bg-accent",
  "focus-visible:text-accent-foreground",
  "focus-visible:opacity-100",
  "focus-visible:ring-2",
  "focus-visible:ring-ring",
  "focus-visible:ring-offset-2",
  "focus-visible:ring-offset-background",
  "focus-visible:outline-none",
  "motion-reduce:transition-none",
  "motion-reduce:translate-x-0",
  "motion-reduce:scale-100",
];

/** Tailwind CSS 4 utility classes for the Tabler `#` anchor icon. */
const HASH_ICON_CLASSES = ["size-[0.8em]"];

/**
 * Recursively extracts plain text from a HAST node for accessible labels.
 * @param {any} node
 * @returns {string}
 */
function extractText(node) {
  if (!node) return "";
  if (node.type === "text" && typeof node.value === "string") {
    return node.value;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(extractText).join("");
  }
  return "";
}

/**
 * Normalizes a HAST element's className property into a string array.
 * @param {unknown} className
 * @returns {string[]}
 */
function normalizeClasses(className) {
  if (Array.isArray(className)) {
    return className.map(String);
  }
  if (typeof className === "string") {
    return className.split(/\s+/).filter(Boolean);
  }
  return [];
}

/**
 * Builds a Tabler-style inline SVG HAST node for the heading anchor icon.
 * @param {string[]} classes
 * @param {string[]} paths
 * @param {string} strokeWidth
 */
function createIconSvg(classes, paths, strokeWidth = "2") {
  return {
    type: "element",
    tagName: "svg",
    properties: {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      ariaHidden: "true",
      className: classes,
    },
    children: paths.map((d) => ({
      type: "element",
      tagName: "path",
      properties: { d },
      children: [],
    })),
  };
}

/**
 * Walks a HAST tree and invokes a callback on every element node.
 * @param {any} node
 * @param {(el: any) => void} visitor
 */
function walkElements(node, visitor) {
  if (!node || typeof node !== "object") return;
  if (node.type === "element") {
    visitor(node);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      walkElements(child, visitor);
    }
  }
}

/**
 * Rehype plugin that appends accessible, Tailwind-styled anchor links to all
 * Markdown and MDX headings (`h1`–`h6`) with generated IDs. Must run after `rehypeHeadingIds`.
 */
export default function rehypeHeadingAnchors() {
  /**
   * @param {any} tree
   */
  return function transformer(tree) {
    walkElements(tree, (node) => {
      if (!HEADING_TAGS.has(node.tagName)) return;

      const properties = node.properties ?? (node.properties = {});
      const id = typeof properties.id === "string" ? properties.id.trim() : "";
      if (!id) return;

      const classes = normalizeClasses(properties.className);
      // Skip screen-reader-only headings such as GFM's footnote section label
      if (classes.includes("sr-only")) return;

      // Avoid double-inserting if the plugin runs more than once
      const hasAnchor =
        Array.isArray(node.children) &&
        node.children.some(
          /** @param {any} child */
          (child) =>
            child?.type === "element" &&
            child?.properties?.dataHeadingAnchor !== undefined,
        );
      if (hasAnchor) return;

      const headingText = extractText(node).trim();

      for (const cls of HEADING_CLASSES) {
        if (!classes.includes(cls)) {
          classes.push(cls);
        }
      }
      properties.className = classes;
      // Allow programmatic focus when jumping via in-page section navigation links
      if (properties.tabIndex === undefined) {
        properties.tabIndex = -1;
      }

      // Tabler IconHash paths for visual consistency with @tabler/icons-react
      const hashIcon = createIconSvg(
        HASH_ICON_CLASSES,
        ["M5 9l14 0", "M5 15l14 0", "M11 4l-4 16", "M17 4l-4 16"],
        "2",
      );

      const anchorNode = {
        type: "element",
        tagName: "a",
        properties: {
          href: `#${id}`,
          className: ANCHOR_CLASSES,
          ariaLabel: headingText
            ? `Link to section: ${headingText}`
            : "Link to section",
          title: "Link to section",
          dataHeadingAnchor: "",
          dataHeadingId: id,
        },
        children: [hashIcon],
      };

      node.children = Array.isArray(node.children)
        ? [...node.children, anchorNode]
        : [anchorNode];
    });
  };
}
