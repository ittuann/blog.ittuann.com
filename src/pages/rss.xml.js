import rss from "@astrojs/rss";
import { getCollection } from "astro:content";

/**
 * Generates the RSS 2.0 feed with posts sorted newest-first by `pubDate`.
 * @param {import("astro").APIContext} context
 */
export async function GET(context) {
  const posts = (await getCollection("posts")).sort(
    (a, b) =>
      b.data.pubDate.valueOf() - a.data.pubDate.valueOf() ||
      a.id.localeCompare(b.id),
  );
  return rss({
    title: "air wish Blog",
    description: "air wish (@ittuann) Blog",
    site: context.site,
    items: posts.map((post) => ({
      ...post.data,
      link: `/posts/${post.id}/`,
    })),
  });
}
