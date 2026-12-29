import { useState, useEffect, useMemo } from "react";
import type { CollectionEntry } from "astro:content";
import {
  IconTags,
  IconSparkleHighlight,
  IconSearch,
} from "@tabler/icons-react";

interface Props {
  posts: CollectionEntry<"posts">[];
  // Astro optimized hero image src for each post, keyed by post id (produced via Astro's getImage()).
  heroImages: Record<string, string>;
}

export default function PostsList({ posts, heroImages }: Props) {
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tag = params.get("tag");
    setSelectedTag(tag);
  }, []);

  const handleTagChange = (tag: string | null) => {
    setSelectedTag(tag);
    const url = new URL(window.location.href);
    if (tag) {
      url.searchParams.set("tag", tag);
    } else {
      url.searchParams.delete("tag");
    }
    window.history.replaceState({}, "", url.toString());
  };

  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const post of posts) {
      for (const tag of post.data.tags) {
        counts[tag] = (counts[tag] ?? 0) + 1;
      }
    }
    return counts;
  }, [posts]);

  const filteredPosts = useMemo(() => {
    if (!selectedTag) return posts;
    return posts.filter((p) => p.data.tags.includes(selectedTag));
  }, [posts, selectedTag]);

  const yearGroups = useMemo(() => {
    const map = new Map<number, CollectionEntry<"posts">[]>();
    for (const post of filteredPosts) {
      const y = new Date(post.data.pubDate).getFullYear();
      if (!map.has(y)) map.set(y, []);
      map.get(y)!.push(post);
    }
    return [...map.entries()].sort(([a], [b]) => b - a);
  }, [filteredPosts]);

  const sortedTags = Object.entries(tagCounts).sort(
    ([a, countA], [b, countB]) => countB - countA || a.localeCompare(b),
  );

  return (
    <section className="mx-auto max-w-280 px-4 py-8 sm:px-6 sm:py-12">
      {/* Tag Filter Bar & Full-Text Search Trigger */}
      {sortedTags.length > 0 && (
        <div className="mb-8 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("site-search:open"))
            }
            aria-label="Open full-text search"
            className="border-primary/30 bg-secondary/75 text-primary hover:bg-secondary focus-visible:ring-ring flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <IconSearch size={15} stroke={2} aria-hidden="true" />
            <span>Search</span>
          </button>

          <button
            type="button"
            onClick={() => handleTagChange(null)}
            className={[
              "flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
              !selectedTag
                ? "bg-primary text-primary-foreground"
                : "border-border text-foreground hover:bg-secondary/50 border",
            ].join(" ")}
          >
            All
            <span
              className={[
                "rounded-full px-1.5 py-0.5 text-xs leading-none",
                !selectedTag
                  ? "bg-primary-foreground/20 text-primary-foreground"
                  : "bg-muted text-muted-foreground",
              ].join(" ")}
            >
              {posts.length}
            </span>
          </button>

          {sortedTags.map(([tag, count]) => (
            <button
              key={tag}
              type="button"
              onClick={() => handleTagChange(tag)}
              className={[
                "flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                selectedTag === tag
                  ? "bg-primary text-primary-foreground"
                  : "border-border text-foreground hover:bg-secondary/50 border",
              ].join(" ")}
            >
              {tag}
              <span
                className={[
                  "rounded-full px-1.5 py-0.5 text-xs leading-none",
                  selectedTag === tag
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground",
                ].join(" ")}
              >
                {count}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Posts Timeline */}
      {yearGroups.length === 0 ? (
        <p className="text-muted-foreground py-12 text-center text-sm">
          No posts found.
        </p>
      ) : (
        yearGroups.map(([year, yearPosts]) => (
          <div key={year} className="mb-4">
            <div className="mb-2 flex items-center py-3">
              <span className="text-foreground/50 w-12 shrink-0 pr-1 text-right text-xl font-bold sm:w-16">
                {year}
              </span>
              <div className="flex w-5 shrink-0 items-center justify-center sm:w-6">
                <div className="border-primary/40 bg-background size-3 rounded-full border-2" />
              </div>
              <div className="bg-border/50 ml-1 h-px flex-1" />
            </div>

            <div className="relative">
              <div className="bg-border/40 absolute top-0 bottom-6 left-14.5 w-px sm:left-19" />
              {yearPosts.map((post) => {
                const d = new Date(post.data.pubDate);
                const dateStr = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

                return (
                  <div key={post.id} className="mb-5 flex items-center">
                    <span className="text-muted-foreground/80 w-12 shrink-0 pr-1.5 text-right text-xs tabular-nums sm:w-16 sm:pr-2 sm:text-sm">
                      {dateStr}
                    </span>
                    <div className="z-10 flex w-5 shrink-0 items-center justify-center sm:w-6">
                      {post.data.pinned !== undefined ? (
                        <IconSparkleHighlight
                          size={16}
                          stroke={2}
                          className="text-primary"
                        />
                      ) : (
                        <div className="bg-border size-2 rounded-full" />
                      )}
                    </div>
                    <article className="group hover:border-border/30 hover:bg-muted/40 has-[a:focus-visible]:outline-ring relative -mr-2.5 ml-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl border border-transparent p-2 transition-all has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 sm:ml-2 sm:gap-3 sm:p-2.5">
                      <div className="aspect-4/3 w-16 shrink-0 overflow-hidden rounded-xl sm:w-18">
                        <img
                          src={heroImages[post.id]}
                          alt=""
                          width={144}
                          height={108}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <h3 className="text-foreground group-hover:text-primary text-sm leading-snug font-semibold transition-colors">
                          <a
                            href={`/posts/${post.id}/`}
                            className="after:absolute after:inset-0 focus-visible:outline-none"
                          >
                            <span className="line-clamp-2">
                              {post.data.title}
                            </span>
                          </a>
                        </h3>
                        <p className="text-muted-foreground line-clamp-2 text-xs leading-snug">
                          {post.data.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          {post.data.category.map((cat) => (
                            <span
                              key={cat}
                              className="bg-secondary text-primary rounded-full px-2 py-0.5 text-xs font-medium tracking-tight"
                            >
                              {cat}
                            </span>
                          ))}
                          {post.data.tags.length > 0 && (
                            <span className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                              <IconTags size={14} stroke={2} aria-hidden="true" />
                              {post.data.tags.map((tag) => (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => handleTagChange(tag)}
                                  className="hover:text-primary relative z-10 cursor-pointer transition-colors"
                                >
                                  #{tag}
                                </button>
                              ))}
                            </span>
                          )}
                        </div>
                      </div>
                    </article>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
