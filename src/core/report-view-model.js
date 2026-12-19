export function remainingMinutes(nodes, nodeProgressRatio) {
  return Math.round(nodes.reduce(
    (total, node) => total + node.minutes * (1 - nodeProgressRatio(node)),
    0,
  ));
}

export function forecastRange(minutes, settings) {
  if (minutes <= 0) return "已完成";
  const sessionMinutes = Number(settings.sessionMinutes) || 60;
  const studyDays = Number(settings.studyDaysPerWeek) || 5;
  const weeklyMinutes = Math.max(30, sessionMinutes * studyDays);
  const weeks = minutes / weeklyMinutes;
  const low = Math.max(1, Math.ceil(weeks * 0.85));
  const high = Math.max(low, Math.ceil(weeks * 1.25));
  return low === high ? `约 ${low} 周` : `约 ${low}～${high} 周`;
}

export function buildReportViewModel({
  nodes,
  metrics,
  settings,
  roleName,
  nodeProgressRatio,
  isMastered,
  isUnlocked,
  missingPrerequisites,
  dueCount,
  focusTitle = "",
  snoozedCount = 0,
  stageRank,
  stageNames,
}) {
  const percent = (value, total) => total ? Math.min(100, Math.round(value / total * 100)) : 0;
  const corePercent = percent(metrics.coreDone, metrics.coreTotal);
  const timePercent = percent(metrics.doneMinutes, metrics.totalMinutes);
  const coreNodes = nodes.filter((node) => node.importance === "core");
  const mainNodes = nodes.filter((node) => node.importance !== "optional");
  const coreMinutes = remainingMinutes(coreNodes, nodeProgressRatio);
  const mainMinutes = remainingMinutes(mainNodes, nodeProgressRatio);
  const sessionMinutes = Number(settings.sessionMinutes) || 60;
  const studyDays = Number(settings.studyDaysPerWeek) || 5;

  const bars = [
    { label: "岗位核心", value: metrics.coreDone, total: metrics.coreTotal, color: "" },
    { label: "全部知识", value: metrics.done, total: metrics.total, color: "blue" },
    { label: "预计学习时长", value: metrics.doneMinutes, total: metrics.totalMinutes, color: "amber", isTime: true },
  ].map((bar) => ({
    ...bar,
    percent: percent(bar.value, bar.total),
    valueText: bar.isTime
      ? `${Math.round(bar.value / 60)} / ${Math.round(bar.total / 60)} 小时`
      : `${bar.value} / ${bar.total}`,
  }));

  const routeOrder = new Map(nodes.map((node, index) => [node.id, index]));
  const ordered = (items) => [...items].sort((left, right) =>
    (stageRank[left.stage] ?? 99) - (stageRank[right.stage] ?? 99)
    || routeOrder.get(left.id) - routeOrder.get(right.id));
  const attention = nodes
    .filter((node) => !isMastered(node.id) && node.importance === "core")
    .sort((left, right) => Number(isUnlocked(right)) - Number(isUnlocked(left))
      || (stageRank[left.stage] ?? 99) - (stageRank[right.stage] ?? 99)
      || routeOrder.get(left.id) - routeOrder.get(right.id))
    .slice(0, 8)
    .map((node) => {
      const unlocked = isUnlocked(node);
      const missing = missingPrerequisites(node);
      return {
        node,
        unlocked,
        stageLabel: stageNames[node.stage],
        description: unlocked
          ? "已经解锁，可以开始"
          : `仍需完成：${missing.length ? missing.join("、") : "前置知识"}`,
      };
    });

  const detailGroups = [
    {
      key: "ready",
      title: "当前可学习",
      description: "前置条件已经满足，可以立即开始。",
      nodes: ordered(nodes.filter((node) => !isMastered(node.id) && isUnlocked(node))),
    },
    {
      key: "locked-core",
      title: "岗位核心待解锁",
      description: "仍需先完成必要前置，按路线顺序推进即可。",
      nodes: ordered(nodes.filter((node) => !isMastered(node.id) && !isUnlocked(node) && node.importance === "core")),
    },
    {
      key: "mastered",
      title: "已掌握知识点",
      description: "已经通过步骤与掌握证据验证。",
      nodes: ordered(nodes.filter((node) => isMastered(node.id))),
    },
    {
      key: "optional",
      title: "拓展选学内容",
      description: "不影响主路线完成，可在时间充足时学习。",
      nodes: ordered(nodes.filter((node) => node.importance === "optional")),
    },
  ].map((group) => ({
    ...group,
    items: group.nodes.map((node) => ({
      node,
      stageLabel: stageNames[node.stage],
      progressPercent: Math.round(nodeProgressRatio(node) * 100),
      missing: !isMastered(node.id) && !isUnlocked(node) ? missingPrerequisites(node) : [],
    })),
  }));

  return {
    roleName,
    corePercent,
    timePercent,
    summary: metrics.corePending
      ? `还有 ${metrics.corePending} 个岗位核心知识点未完成。系统会继续从已解锁内容中选择下一步。`
      : "岗位核心内容已经完成，可以进入项目巩固或拓展内容。",
    bars,
    forecast: {
      headline: `岗位核心 ${forecastRange(coreMinutes, settings)}`,
      detail: `按每次 ${sessionMinutes} 分钟、每周 ${studyDays} 天计算；必学与辅助主路线 ${forecastRange(mainMinutes, settings)}。这是学习负荷区间，不是完成承诺。`,
      coreMinutes,
      mainMinutes,
    },
    stats: [
      ["已掌握知识点", metrics.done],
      ["当前已解锁", metrics.ready],
      ["等待前置条件", metrics.locked],
      ["拓展选学内容", metrics.optional],
      ["时间进度", `${timePercent}%`],
      ["每周计划", `${studyDays} 天 × ${sessionMinutes} 分钟`],
      ["本周重点", focusTitle || "未设置"],
      ["暂时搁置", `${snoozedCount} 个`],
      ["到期复习", dueCount],
    ],
    attention,
    detailGroups,
  };
}
