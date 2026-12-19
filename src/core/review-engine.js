const DAY_MS = 86_400_000;

export function buildReviewCard({ node, criteria = [], metadata = {} }) {
  const reflection = metadata.reflection || {};
  const customQuestions = Array.isArray(metadata.reviewQuestions)
    ? metadata.reviewQuestions.map((item) => String(item).trim()).filter(Boolean)
    : [];
  const masteryPrompts = criteria.map((item) => `请说明或演示：${item}`);
  const uncertainPrompt = String(reflection.uncertain || "").trim()
    ? [`上次仍不确定的问题现在能否回答：${reflection.uncertain.trim()}`]
    : [];
  const prompts = [...new Set([...customQuestions, ...uncertainPrompt, ...masteryPrompts])].slice(0, 6);
  const pitfalls = [
    ["遇到的问题", reflection.problem],
    ["最终原因", reflection.cause],
    ["解决方法", reflection.solution],
    ["快速判断", reflection.nextCheck],
  ].filter(([, value]) => String(value || "").trim())
    .map(([label, value]) => ({ label, value: String(value).trim() }));
  const resources = (metadata.resources || [])
    .filter((resource) => ["练习", "项目"].includes(resource.type))
    .slice(0, 3)
    .map((resource) => ({ title: resource.title || resource.url, url: resource.url }));
  return {
    nodeId: node.id,
    title: node.title,
    prompts: prompts.length ? prompts : [`不看资料，用自己的话解释“${node.title}”并举一个实际例子。`],
    evidence: String(metadata.evidenceNote || "").trim(),
    pitfalls,
    resources,
    personalized: Boolean(customQuestions.length || uncertainPrompt.length || pitfalls.length
      || String(metadata.evidenceNote || "").trim() || resources.length),
  };
}

export function createReviewEngine({ getSettings, now = () => Date.now() }) {
  function reviewDate(level, multiplier = 1, baseTime = now()) {
    const intervals = getSettings().reviewIntervals;
    const index = Math.min(Math.max(0, level), intervals.length - 1);
    const days = (intervals[index] || 1) * multiplier;
    return new Date(baseTime + Math.max(0.25, days) * DAY_MS).toISOString();
  }

  function dueNodes(nodes, getProgress, baseTime = now()) {
    if (!getSettings().reviewEnabled) return [];
    return nodes
      .filter((node) => {
        const progress = getProgress(node.id);
        return progress.status === "mastered"
          && progress.nextReviewAt
          && new Date(progress.nextReviewAt).getTime() <= baseTime;
      })
      .sort((a, b) => new Date(getProgress(a.id).nextReviewAt) - new Date(getProgress(b.id).nextReviewAt));
  }

  function applyRating(progress, rating, baseTime = now()) {
    const currentLevel = progress.reviewLevel || 0;
    const outcomes = {
      remember: { level: currentLevel + 1, multiplier: 1, label: "记得很清楚" },
      fuzzy: { level: Math.max(0, currentLevel - 1), multiplier: 0.6, label: "有些模糊" },
      forgot: { level: 0, multiplier: 0.25, label: "已经忘记" },
      impression: { level: Math.max(0, currentLevel - 1), multiplier: 0.5, label: "有印象但不会做" },
      can_do: { level: currentLevel, multiplier: 0.8, label: "可以完成但不熟练" },
      fluent: { level: currentLevel + 1, multiplier: 1, label: "已经熟练" },
    };
    const outcome = outcomes[rating];
    if (!outcome) throw new Error("未知的复习反馈");
    return {
      label: outcome.label,
      progress: {
        ...progress,
        reviewLevel: outcome.level,
        lastReviewedAt: new Date(baseTime).toISOString(),
        lastReviewRating: rating,
        nextReviewAt: reviewDate(outcome.level, outcome.multiplier, baseTime),
      },
    };
  }

  return { reviewDate, dueNodes, applyRating };
}
