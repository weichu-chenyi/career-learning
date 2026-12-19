function cleanInline(value) {
  return String(value || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/([\\`*_[\]<>])/g, "\\$1")
    .replace(/\|/g, "\\|")
    .trim();
}

function safeUrl(value) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

export function portfolioFilename(roleName, date = new Date()) {
  const role = String(roleName || "岗位").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-|-$/g, "") || "岗位";
  const day = new Date(date).toISOString().slice(0, 10);
  return `${role}-学习作品集-${day}.md`;
}

export function buildPortfolioMarkdown({
  roleName,
  routeVersion,
  generatedAt,
  corePercent = 0,
  phases = [],
  skills = [],
  projects = [],
  deliverables = [],
  nextSteps = [],
}) {
  const generated = new Date(generatedAt || Date.now());
  const generatedText = Number.isFinite(generated.getTime())
    ? generated.toLocaleString("zh-CN", { hour12: false })
    : "未知时间";
  const completedDeliverables = deliverables.filter((item) => item.done);
  const lines = [
    `# ${cleanInline(roleName)}学习作品集`,
    "",
    "> 由岗位学习依赖规划器在本地生成。分享前请检查其中的个人说明与链接。",
    "",
    "## 概览",
    "",
    `- 目标岗位：${cleanInline(roleName)}`,
    `- 路线版本：${cleanInline(routeVersion)}`,
    `- 岗位核心完成度：${Math.max(0, Math.min(100, Math.round(Number(corePercent) || 0)))}%`,
    `- 已通过阶段：${phases.filter((phase) => phase.accepted).length}/${phases.length}`,
    `- 已完成求职交付物：${completedDeliverables.length}/${deliverables.length}`,
    `- 生成时间：${generatedText}`,
    "",
    "## 阶段进度",
    "",
    "| 阶段 | 节点进度 | 验收状态 | 里程碑 |",
    "| --- | ---: | --- | --- |",
    ...phases.map((phase) => `| ${cleanInline(phase.name)} | ${Number(phase.mastered) || 0}/${Number(phase.total) || 0} | ${phase.accepted ? "已通过" : phase.complete ? "待验收" : "进行中"} | ${cleanInline(phase.milestone)} |`),
    "",
    "## 已验证核心能力",
    "",
  ];

  if (skills.length) {
    const phaseOrder = [...new Set(skills.map((skill) => skill.phase))];
    phaseOrder.forEach((phase) => {
      lines.push(`### ${cleanInline(phase)}`, "");
      skills.filter((skill) => skill.phase === phase).forEach((skill) => {
        lines.push(`- **${cleanInline(skill.title)}**${skill.evidence ? `：${cleanInline(skill.evidence)}` : ""}`);
      });
      lines.push("");
    });
  } else {
    lines.push("当前还没有完成并验证的岗位核心能力。", "");
  }

  lines.push("## 项目与成果证据", "");
  if (projects.length) {
    projects.forEach((project) => {
      lines.push(`### ${cleanInline(project.title)}`, "");
      if (project.evidence) lines.push(cleanInline(project.evidence), "");
      const resources = (project.resources || []).map((resource) => ({ ...resource, url: safeUrl(resource.url) })).filter((resource) => resource.url);
      if (resources.length) {
        lines.push("相关链接：", "");
        resources.forEach((resource) => lines.push(`- [${cleanInline(resource.title || resource.url)}](${resource.url})`));
        lines.push("");
      }
    });
  } else {
    lines.push("尚未记录项目成果证据。可在项目节点中补充作品说明或链接。", "");
  }

  lines.push("## 求职交付物", "");
  if (deliverables.length) {
    deliverables.forEach((item) => {
      lines.push(`- [${item.done ? "x" : " "}] **${cleanInline(item.title)}**${item.note ? `：${cleanInline(item.note)}` : ` — ${cleanInline(item.description)}`}`);
    });
    lines.push("");
  } else {
    lines.push("尚未配置求职交付物。", "");
  }

  lines.push("## 下一步", "");
  if (nextSteps.length) nextSteps.forEach((item) => lines.push(`- ${cleanInline(item)}`));
  else lines.push("- 完善项目证据，并根据目标岗位要求更新作品集。 ");
  lines.push("", "---", "", `路线版本：${cleanInline(routeVersion)} · 本文件不包含网页中的完整本地备份数据。`, "");
  return lines.join("\n");
}
