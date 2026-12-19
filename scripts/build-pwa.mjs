import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildServiceWorker } from './pwa-worker.mjs';

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourceDir = resolve(root, "dist");
const outputDir = resolve(root, "pwa-dist");
const roadmapSource = readFileSync(resolve(root, "src/data/roadmaps.js"), "utf8");
const contentVersion = roadmapSource.match(/CONTENT_VERSION="([^"]+)"/)?.[1] || "unknown";

mkdirSync(outputDir, { recursive: true });
const htmlPath = resolve(outputDir, "index.html");
const html = readFileSync(resolve(sourceDir, "index.html"), "utf8").replace(
  "</head>",
  '  <link rel="manifest" href="./manifest.webmanifest">\n  <meta name="apple-mobile-web-app-capable" content="yes">\n  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n</head>',
);
writeFileSync(htmlPath, html);

writeFileSync(resolve(outputDir, "manifest.webmanifest"), JSON.stringify({
  id: "./index.html",
  name: "路径 · 岗位学习规划器",
  short_name: "岗位学习路径",
  description: "按真实就业岗位组织知识依赖，只推荐当前最值得学习的下一步。",
  lang: "zh-CN",
  start_url: "./index.html",
  scope: "./",
  display: "standalone",
  orientation: "any",
  background_color: "#07131f",
  theme_color: "#07131f",
  icons: [
    { src: "./icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
    { src: "./icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
  ],
}, null, 2));

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function createIcon(size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  const setPixel = (x, y, [red, green, blue, alpha = 255]) => {
    const offset = y * (size * 4 + 1) + 1 + x * 4;
    rows[offset] = red; rows[offset + 1] = green; rows[offset + 2] = blue; rows[offset + 3] = alpha;
  };
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const edge = Math.min(x, y, size - 1 - x, size - 1 - y);
      const radius = size * 0.18;
      const cornerX = x < size / 2 ? x : size - 1 - x;
      const cornerY = y < size / 2 ? y : size - 1 - y;
      const outsideCorner = cornerX < radius && cornerY < radius
        && (cornerX - radius) ** 2 + (cornerY - radius) ** 2 > radius ** 2;
      setPixel(x, y, outsideCorner ? [0, 0, 0, 0] : edge < size * 0.025 ? [24, 58, 76] : [7, 19, 31]);
    }
  }
  const stroke = Math.max(6, Math.round(size * 0.075));
  const paintRect = (x1, y1, x2, y2, color) => {
    for (let y = Math.max(0, y1); y < Math.min(size, y2); y += 1) {
      for (let x = Math.max(0, x1); x < Math.min(size, x2); x += 1) setPixel(x, y, color);
    }
  };
  const mint = [79, 224, 193, 255];
  paintRect(Math.round(size * .25), Math.round(size * .26), Math.round(size * .25) + stroke, Math.round(size * .68), mint);
  paintRect(Math.round(size * .25), Math.round(size * .26), Math.round(size * .50), Math.round(size * .26) + stroke, mint);
  paintRect(Math.round(size * .50) - stroke, Math.round(size * .26), Math.round(size * .50), Math.round(size * .50), mint);
  paintRect(Math.round(size * .50), Math.round(size * .50) - stroke, Math.round(size * .75), Math.round(size * .50), mint);
  paintRect(Math.round(size * .75) - stroke, Math.round(size * .50), Math.round(size * .75), Math.round(size * .74), mint);
  const dot = (cx, cy, radius, color) => {
    for (let y = cy - radius; y <= cy + radius; y += 1) for (let x = cx - radius; x <= cx + radius; x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) setPixel(x, y, color);
    }
  };
  dot(Math.round(size * .25 + stroke / 2), Math.round(size * .26 + stroke / 2), Math.round(size * .065), [255, 180, 84, 255]);
  dot(Math.round(size * .75 - stroke / 2), Math.round(size * .74 - stroke / 2), Math.round(size * .065), mint);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

writeFileSync(resolve(outputDir, "icon-192.png"), createIcon(192));
writeFileSync(resolve(outputDir, "icon-512.png"), createIcon(512));

const appHash = createHash("sha256").update(html).digest("hex").slice(0, 12);
const cacheName = `job-path-planner-${contentVersion.replace(/[^a-zA-Z0-9._-]/g, "-")}-${appHash}`;
writeFileSync(resolve(outputDir, "sw.js"), buildServiceWorker(`${contentVersion}-${appHash}`));

console.log(`PWA 增强包已生成：pwa-dist（缓存版本 ${contentVersion}）`);
