import { existsSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";

const directory = new URL("../pwa-dist/", import.meta.url);
const required = ["index.html", "manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png"];
const failures = required.filter((name) => !existsSync(new URL(name, directory))).map((name) => `PWA 缺少 ${name}`);
if (!failures.length) {
  const roadmap = readFileSync(new URL("../src/data/roadmaps.js", import.meta.url), "utf8");
  const contentVersion = roadmap.match(/CONTENT_VERSION="([^"]+)"/)?.[1];
  const html = readFileSync(new URL("index.html", directory), "utf8");
  const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", directory), "utf8"));
  const worker = readFileSync(new URL("sw.js", directory), "utf8");
  if (!html.includes('rel="manifest"')) failures.push("PWA 页面未关联 manifest");
  if (/<script[^>]+src=/.test(html) || /<link[^>]+rel=["']stylesheet["']/.test(html)) failures.push("PWA 主页面不再是内联单 HTML");
  if (manifest.display !== "standalone" || manifest.icons?.length < 2) failures.push("PWA manifest 不完整");
  if (!worker.includes("SKIP_WAITING") || !worker.includes("caches.open")) failures.push("Service Worker 缺少离线缓存或更新机制");
  if (!contentVersion || !worker.includes(contentVersion)) failures.push("Service Worker 缓存版本未与路线内容同步");
  if (!worker.includes(createHash("sha256").update(html).digest("hex").slice(0, 12))) failures.push("Service Worker 缓存版本未与页面内容同步");
  if (statSync(new URL("icon-192.png", directory)).size < 500 || statSync(new URL("icon-512.png", directory)).size < 1000) failures.push("PWA 图标生成异常");
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("PWA 增强包检查通过：安装清单、离线缓存、更新机制和应用图标均正常");
