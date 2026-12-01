import { jest } from "@jest/globals";
import { createTmpProject } from "./helpers/tmp-project.mjs";
import { templateHtml } from "./helpers/fixtures.mjs";
import { EXPORT_SIZES } from "../lib/sizes.mjs";

// Exercises the localization function the renderer actually runs in the page
// (captured from page.evaluate) against a minimal DOM, so RTL handling and
// locale number formatting are covered without launching Chrome.

let mockPage;
jest.unstable_mockModule("puppeteer", () => ({
  launch: jest.fn(async () => {
    const context = { newPage: jest.fn(async () => mockPage) };
    const browser = { connected: true, createBrowserContext: jest.fn(async () => context), newPage: context.newPage, close: jest.fn(async () => {}) };
    mockPage = Object.assign(mockPage, { browser: () => browser });
    return browser;
  }),
}));

function newMockPage() {
  return {
    setViewport: jest.fn(async () => {}),
    goto: jest.fn(async () => {}),
    evaluate: jest.fn(async () => {}),
    screenshot: jest.fn(async () => Buffer.from("png")),
    close: jest.fn(async () => {}),
    isClosed: jest.fn(() => false),
    createCDPSession: jest.fn(async () => ({ send: jest.fn(async () => {}) })),
  };
}

const { renderScreenshot, closeBrowser } = await import("../lib/renderer.mjs");

/** A tiny DOM: elements with text-node children, enough for the walker. */
function fakeDom(texts) {
  const root = { attrs: {}, lang: "", style: {}, removeAttribute() {} };
  const nodes = texts.map((t) => {
    const parent = {
      attrs: {},
      get dir() { return this.attrs.dir; },
      set dir(v) { this.attrs.dir = v; },
      hasAttribute(n) { return n in this.attrs; },
    };
    return { textContent: t, parentElement: parent };
  });
  const document = {
    documentElement: root,
    createTreeWalker: () => {
      let i = -1;
      return { nextNode: () => ++i < nodes.length, get currentNode() { return nodes[i]; } };
    },
  };
  return { document, nodes, root };
}

async function localize(texts, strings, locale, direction, prep = () => {}) {
  const { dir, cleanup } = createTmpProject(null, { "t.html": templateHtml });
  mockPage = newMockPage();
  try {
    await renderScreenshot(dir, "t.html", 10, 10, 10, 10, { localization: { strings, locale, direction } });
  } finally {
    cleanup();
    await closeBrowser();
  }
  const call = mockPage.evaluate.mock.calls.find((c) => c.length === 4 && c[2] === locale);
  expect(call).toBeDefined();
  const dom = fakeDom(texts);
  prep(dom);
  const saved = { document: globalThis.document, NodeFilter: globalThis.NodeFilter, window: globalThis.window };
  Object.assign(globalThis, { document: dom.document, NodeFilter: { SHOW_TEXT: 4 }, window: {} });
  try {
    call[0](call[1], call[2], call[3]);
  } finally {
    Object.assign(globalThis, saved);
  }
  return dom;
}

describe("in-page localization", () => {
  test.each([
    ["en", "1,234,567.5"],
    ["de", "1.234.567,5"],
    ["fr", "1 234 567,5"],
    ["ar-EG", "١٬٢٣٤٬٥٦٧٫٥"],
    ["hi-IN", "12,34,567.5"],
  ])("formats {{n:...}} numbers for %s", async (locale, expected) => {
    const dom = await localize(["{{count}}"], { count: "{{n:1234567.5}}" }, locale, "ltr");
    expect(dom.nodes[0].textContent).toBe(expected);
    expect(dom.root.lang).toBe(locale);
  });

  test("RTL sets dir on the text's parent, never on the root", async () => {
    const dom = await localize(["{{title}}", "static"], { title: "مرحبا" }, "ar", "rtl");
    expect(dom.nodes[0].textContent).toBe("مرحبا");
    expect(dom.nodes[0].parentElement.dir).toBe("rtl");
    expect(dom.nodes[1].parentElement.dir).toBeUndefined();
    expect(dom.root.attrs.dir).toBeUndefined();
  });

  test("LTR never sets dir and unknown keys stay literal", async () => {
    const dom = await localize(["{{title}} {{nope}}"], { title: "Hi" }, "en", "ltr");
    expect(dom.nodes[0].textContent).toBe("Hi {{nope}}");
    expect(dom.nodes[0].parentElement.dir).toBeUndefined();
  });

  test("RTL keeps an explicit dir the template set", async () => {
    const dom = await localize(["{{title}}"], { title: "שלום" }, "he", "rtl", (d) => {
      d.nodes[0].parentElement.attrs.dir = "ltr";
    });
    expect(dom.nodes[0].textContent).toBe("שלום");
    expect(dom.nodes[0].parentElement.dir).toBe("ltr");
  });
});

// Regression snapshot of the size table: a changed store size must be a
// deliberate edit to this list, not a drive-by.
describe("export size matrix", () => {
  test("matches the known store sizes", () => {
    const matrix = Object.fromEntries(EXPORT_SIZES.map((s) => [`${s.platform}/${s.name}`, `${s.width}x${s.height}`]));
    expect(matrix).toEqual({
      "App Store/iphone-6.9": "1320x2868",
      "App Store/iphone-6.7": "1290x2796",
      "App Store/iphone-6.5": "1284x2778",
      "App Store/iphone-6.1": "1179x2556",
      "App Store/ipad-13": "2064x2752",
      "App Store/ipad-12.9": "2048x2732",
      "App Store/app-icon": "1024x1024",
      "Mac App Store/mac-retina": "2880x1800",
      "Play Store/phone": "1080x1920",
      "Play Store/phone-tall": "1080x2400",
      "Play Store/tablet-7": "1200x1920",
      "Play Store/tablet-10": "1600x2560",
      "Play Store/feature-graphic": "1024x500",
      "Play Store/play-icon": "512x512",
      "Product Hunt/product-hunt": "1270x760",
      "Slack/slack-app-icon": "512x512",
      "Web/og": "1200x630",
      "Web/twitter-card": "1200x675",
      "Web/pwa-512": "512x512",
      "Web/pwa-192": "192x192",
      "Web/apple-touch-icon": "180x180",
      "Web/favicon-32": "32x32",
      "Web/favicon-16": "16x16",
    });
  });

  test("names are unique per platform and dimensions are positive integers", () => {
    const seen = new Set();
    for (const s of EXPORT_SIZES) {
      const id = `${s.platform}/${s.name}`;
      expect(seen.has(id)).toBe(false);
      seen.add(id);
      expect(Number.isInteger(s.width) && s.width > 0).toBe(true);
      expect(Number.isInteger(s.height) && s.height > 0).toBe(true);
    }
  });
});
