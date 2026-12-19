import { readFileSync, statSync } from "node:fs";
import { CONTENT_VERSION } from "../src/data/roadmaps.js";

const output = new URL("../dist/index.html", import.meta.url);
const html = readFileSync(output, "utf8");
const failures = [];

if (!/^<!doctype html>/i.test(html.trim())) failures.push("缺少 HTML 文档入口");
if (!html.includes("岗位学习依赖规划器")) failures.push("缺少产品标题");
if (!html.includes("job-path-planner-v1")) failures.push("本地数据兼容键丢失");
if (/<script[^>]+src=/.test(html)) failures.push("仍存在外部脚本引用");
if (/<link[^>]+rel=[\"']stylesheet[\"']/.test(html)) failures.push("仍存在外部样式引用");
if (!html.includes("dagre")) failures.push("未打包 DAG 布局模块");
if (!html.includes("spiderweb") || !html.includes("spider-ring") || !html.includes("适应画布")) failures.push("后端蛛网路线与缩放功能未完整打包");
if (!html.includes("graph-arrow-active") || !html.includes("graph-arrow-done")) failures.push("图谱状态箭头未完整打包");
if (!html.includes("当前显示") || !html.includes("完整路线")) failures.push("路线图数量提示缺失");
if (!html.includes("成果记录") || !html.includes("本周重点") || !html.includes("搁置 3 天")) {
  failures.push("学习闭环功能未完整打包");
}
if (!html.includes(CONTENT_VERSION)) failures.push("路线内容版本未打包");
if (!html.includes("Java + SQL 小型应用")) failures.push("后端核心项目未打包");
if (!html.includes("求职交付物") || !html.includes("deliverables-list")) failures.push("求职交付物闭环未完整打包");
if (!html.includes("基础情境小测") || !html.includes("weekly-plan-list")) failures.push("诊断与周计划未完整打包");
if (!html.includes("智能复习卡") || !html.includes("detail-review-card")) failures.push("智能复习卡未完整打包");
if (!html.includes("推荐分数明细") || !html.includes("score-factor-list")) failures.push("推荐评分解释未完整打包");
if (!html.includes("知识—练习—作品") || !html.includes("structure-summary")) failures.push("三级学习结构未完整打包");
if (!html.includes("导入确认工作台") || !html.includes("import-workbench") || !html.includes("确认导入所选内容")) failures.push("半自动导入确认工作台未完整打包");
if (!html.includes("更新记录与数据兼容") || !html.includes("旧节点 ID 映射表") || !html.includes("migration-status")) failures.push("路线变更日志与迁移状态未完整打包");
if (!html.includes("求职作品集摘要") || !html.includes("portfolio-preview") || !html.includes("下载 Markdown")) failures.push("作品集摘要导出未完整打包");
if (!html.includes("安装到桌面") || !html.includes("SKIP_WAITING")) failures.push("可选 PWA 客户端能力未完整打包");
if (!html.includes("高对比度") || !html.includes("aria-keyshortcuts") || !html.includes("ArrowLeft ArrowRight")) failures.push("无障碍显示与路线键盘导航未完整打包");
if (!html.includes("stage-overview") || !html.includes("只看当前阶段") || !html.includes("里程碑")) {
  failures.push("阶段化路线导航未完整打包");
}
if (html.includes("source-file-redirect") || html.includes("./dist/index.html")) failures.push("开发入口跳转被错误打包进离线成品");
if (statSync(output).size > 2_500_000) failures.push("单文件体积超过 2.5 MB");

const ids = [...html.matchAll(/\bid=\"([^\"]+)\"/g)].map((match) => match[1]);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicates.length) failures.push(`存在重复 HTML ID：${[...new Set(duplicates)].join("、")}`);

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log(`单文件构建检查通过：${Math.round(statSync(output).size / 1024)} KB，${ids.length} 个唯一 ID`);
