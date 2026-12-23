import { basename } from "node:path";

const editor = {
  title: "Pliant",
  description:
    "3D sculpting in your browser and VR. Shape digital clay, design parts for 3D printing and export STL, 3MF or GLB.",
};
const about = {
  path: "about",
  title: "About Pliant · 3D sculpting in your browser and VR",
  description:
    "Meet Pip, a little clay monster you can download and sculpt in Pliant. Try 3D sculpting in your browser or in VR.",
};
const imageAlt =
  "Pliant — 3D sculpting in your browser and VR. Two blobs of green and orange clay merge.";
const escapeAttribute = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

// Give each static page its own discoverable link response. Preview crawlers
// never need the editor bundle, JavaScript, or access to a local project.
export function socialHead({ title, description, path = "" }, env = process.env) {
  const site =
    env.PLIANT_SITE_URL || new URL(env.CENTRA_PAGES_BASE || "/", "https://pliantsculpt.com/").href;
  const base = site.endsWith("/") ? site : `${site}/`;
  const canonical = new URL(path.replace(/(^|\/)index\.html$/, "$1"), base);
  const image = new URL("pliant-share.png", base).href;
  const fileName = path ? `${basename(path, ".html")}.oembed.json` : "oembed.json";
  const endpoint = new URL(fileName, canonical);
  endpoint.searchParams.set("url", canonical.href);
  const oembed = JSON.stringify({
    version: "1.0",
    type: "link",
    title,
    provider_name: "Pliant",
    provider_url: base,
    thumbnail_url: image,
    thumbnail_width: 1200,
    thumbnail_height: 630,
  });
  const head = `<meta name="description" content="${escapeAttribute(description)}">
    <link rel="canonical" href="${escapeAttribute(canonical.href)}">
    <link rel="alternate" type="application/json+oembed" href="${escapeAttribute(endpoint.href)}" title="${escapeAttribute(title)}">
    <meta property="og:site_name" content="Pliant">
    <meta property="og:type" content="${path.startsWith("read-the-docs/") ? "article" : "website"}">
    <meta property="og:url" content="${escapeAttribute(canonical.href)}">
    <meta property="og:title" content="${escapeAttribute(title)}">
    <meta property="og:description" content="${escapeAttribute(description)}">
    <meta property="og:image" content="${escapeAttribute(image)}">
    <meta property="og:image:type" content="image/png">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="${escapeAttribute(imageAlt)}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeAttribute(title)}">
    <meta name="twitter:description" content="${escapeAttribute(description)}">
    <meta name="twitter:image" content="${escapeAttribute(image)}">
    <meta name="twitter:image:alt" content="${escapeAttribute(imageAlt)}">`;
  return { head, fileName, oembed };
}

export function socialPlugin() {
  const pages = [
    { placeholder: "<!-- pliant-social -->", ...socialHead(editor) },
    { placeholder: "<!-- pliant-about-social -->", ...socialHead(about) },
  ];
  return {
    name: "pliant-social",
    transformIndexHtml(html) {
      for (const { placeholder, head } of pages) html = html.replace(placeholder, () => head);
      return html;
    },
    generateBundle() {
      for (const { fileName, oembed } of pages) {
        this.emitFile({ type: "asset", fileName, source: oembed });
      }
    },
    configureServer(server) {
      for (const { fileName, oembed } of pages) {
        server.middlewares.use(server.config.base + fileName, (_req, res) => {
          res.writeHead(200, { "Content-Type": "application/json" }).end(oembed);
        });
      }
    },
  };
}
