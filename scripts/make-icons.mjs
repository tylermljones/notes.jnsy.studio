// One-off: renders src/app/icon.svg to the PNG icons in public/icons/. Output is committed.
// Run with: node scripts/make-icons.mjs
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";

const svg = readFileSync("src/app/icon.svg", "utf8");
const bg = "#2a3be8"; // same as the art's own background
mkdirSync("public/icons", { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();

// `art` is the share of the canvas the drawing fills; the maskable icon keeps it inside the safe zone.
async function render(file, size, art) {
  await page.setViewportSize({ width: size, height: size });
  const inner = Math.round(size * art);
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  await page.setContent(
    `<body style="margin:0;background:${bg};display:grid;place-items:center;width:${size}px;height:${size}px">` +
      `<img src="${dataUrl}" width="${inner}" height="${inner}" style="display:block"></body>`,
  );
  await page.waitForFunction(() => document.images[0].complete);
  writeFileSync(`public/icons/${file}`, await page.screenshot({ clip: { x: 0, y: 0, width: size, height: size } }));
}

await render("icon-192.png", 192, 1);
await render("icon-512.png", 512, 1);
await render("apple-touch-icon.png", 180, 1);
await render("icon-maskable-512.png", 512, 0.6);
await browser.close();
