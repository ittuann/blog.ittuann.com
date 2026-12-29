import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AstroIntegration } from "astro";
import * as pagefind from "pagefind";

/** MIME types served by the local `astro dev` middleware for `/pagefind/*` assets. */
const MIME_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".pagefind": "application/octet-stream",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pf_filter": "application/octet-stream",
};

/**
 * Astro integration that builds the static Pagefind search index at `astro:build:done`
 * and serves previously built `dist/pagefind/*` assets during `astro dev`.
 */
export default function pagefindIntegration(): AstroIntegration {
  let outDirPath: string | null = null;

  return {
    name: "pagefind-search",
    hooks: {
      "astro:config:done": ({ config }) => {
        outDirPath = fileURLToPath(config.outDir);
      },

      "astro:server:setup": ({ server, logger }) => {
        if (!outDirPath) return;
        const pagefindDir = path.resolve(outDirPath, "pagefind");

        // Serve `/pagefind/*` from `dist/pagefind/` in dev mode so search works locally
        // after a single `pnpm build`, without polluting `public/` or git history.
        server.middlewares.use((req, res, next) => {
          if (!req.url) {
            next();
            return;
          }

          const [pathname] = req.url.split("?");
          if (!pathname.startsWith("/pagefind/")) {
            next();
            return;
          }

          const relativeAssetPath = decodeURIComponent(
            pathname.slice("/pagefind/".length),
          );
          const resolvedFile = path.resolve(pagefindDir, relativeAssetPath);

          // Prevent directory traversal outside `dist/pagefind`
          const relativeCheck = path.relative(pagefindDir, resolvedFile);
          if (
            relativeCheck.startsWith("..") ||
            path.isAbsolute(relativeCheck)
          ) {
            res.statusCode = 403;
            res.end("Forbidden");
            return;
          }

          if (
            !fs.existsSync(resolvedFile) ||
            !fs.statSync(resolvedFile).isFile()
          ) {
            if (relativeAssetPath === "pagefind.js") {
              logger.warn(
                "dist/pagefind/ not found. Run `pnpm build` once to enable Pagefind search in `pnpm dev`.",
              );
            }
            res.statusCode = 404;
            res.end("Pagefind index not built yet");
            return;
          }

          const ext = path.extname(resolvedFile).toLowerCase();
          res.setHeader(
            "Content-Type",
            MIME_TYPES[ext] ?? "application/octet-stream",
          );
          res.setHeader("Cache-Control", "no-cache");
          fs.createReadStream(resolvedFile).pipe(res);
        });
      },

      "astro:build:done": async ({ dir, logger }) => {
        const targetDir = fileURLToPath(dir);
        const outputPath = path.join(targetDir, "pagefind");

        try {
          // Force unified `zh-cn` index so mixed Chinese (CJK word segmentation)
          // and English technical terms are searchable together across all pages.
          const { index, errors: createErrors } = await pagefind.createIndex({
            forceLanguage: "zh-cn",
            excludeSelectors: [
              // Avoid duplicate equation text from KaTeX's hidden MathML tree
              ".katex-mathml",
              // Exclude decorative heading anchor links appended by rehype-heading-anchors
              "[data-heading-anchor]",
            ],
          });

          if (!index || createErrors.length > 0) {
            throw new Error(
              `Failed to initialize Pagefind index: ${createErrors.join("; ")}`,
            );
          }

          const { page_count, errors: indexErrors } = await index.addDirectory({
            path: targetDir,
          });
          if (indexErrors.length > 0) {
            for (const err of indexErrors) {
              logger.warn(err);
            }
          }

          const { errors: writeErrors } = await index.writeFiles({
            outputPath,
          });
          if (writeErrors.length > 0) {
            throw new Error(
              `Failed to write Pagefind bundle: ${writeErrors.join("; ")}`,
            );
          }

          logger.info(
            `Indexed ${page_count} pages into ${path.relative(process.cwd(), outputPath)}`,
          );
        } finally {
          // Always shut down the Pagefind background binary so builds exit cleanly
          await pagefind.close();
        }
      },
    },
  };
}
