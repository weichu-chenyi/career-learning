const TITLE_ALIASES = {
  js: "javascript",
  javascript: "javascript",
  git: "git-basic",
  sql: "sql-basic",
  html: "html",
  css: "css-layout",
  linux: "linux-basic",
  docker: "docker",
  网络: "network-basic",
  接口测试: "api-testing",
  自动化测试: "automation-testing",
  springboot: "springboot",
  vue: "vue",
  react: "react",
};

const SECTION_RULES = [
  { labels: ["入门与工具", "全局公共前置", "公共前置"], stage: "foundation", phase: "entry", importance: "core" },
  { labels: ["岗位基础", "通用基础", "公共基础", "基础技能", "基础阶段"], stage: "foundation", phase: "foundation", importance: "core" },
  { labels: ["核心技术", "核心技能", "岗位核心", "核心能力", "必学内容"], stage: "core", phase: "core", importance: "core" },
  { labels: ["工程能力", "进阶技能", "进阶能力", "进阶阶段"], stage: "advanced", phase: "engineering", importance: "core" },
  { labels: ["项目与求职", "项目实战", "项目阶段", "实战项目"], stage: "project", phase: "career", importance: "core" },
  { labels: ["辅助了解", "辅助内容", "了解内容"], stage: "core", phase: "core", importance: "support" },
  { labels: ["拓展选学", "拓展内容", "选学内容", "余力拓展"], stage: "advanced", phase: "engineering", importance: "optional" },
];

function sectionRule(text) {
  const normalized = normalizeSearch(text).replace(/(?:模块|内容|阶段)$/g, "");
  return SECTION_RULES.find((rule) => rule.labels.some((label) => normalized === normalizeSearch(label))) || null;
}

function inferItemMeta(text, fallback) {
  const value = String(text || "").trim();
  const hasCoreTag = /🔥|必学|岗位核心/.test(value);
  const hasSupportTag = /📖|辅助了解|只需了解/.test(value);
  const hasOptionalTag = /⏭|拓展选学|余力选学|可选/.test(value);
  let importance = fallback.importance;
  if (hasCoreTag) importance = "core";
  else if (hasSupportTag) importance = "support";
  else if (hasOptionalTag) importance = "optional";
  const title = value
    .replace(/^\s*(?:🔥|📖|⏭️?)\s*/u, "")
    .replace(/^\s*[【\[]?(?:岗位核心必学|岗位辅助了解|余力拓展选学|必学|辅助了解|拓展选学)[】\]]?\s*[:：-]?\s*/u, "")
    .trim();
  let stage = fallback.stage;
  let phase = fallback.phase;
  if (/(?:项目|实战|作品|交付)(?:专题|实践|演练|验收)?$/u.test(title)) {
    stage = "project";
    phase = "career";
    if (!hasCoreTag && !hasSupportTag && !hasOptionalTag) importance = "core";
  } else if (/(?:进阶|高级)(?:专题|实践|能力)?$/u.test(title)) {
    stage = "advanced";
    phase = "engineering";
  } else if (/(?:基础|入门|通识)(?:专题|知识|技能|认知)?$/u.test(title) && fallback.stage === "advanced") {
    stage = "foundation";
    phase = "foundation";
  }
  return { title, stage, phase, importance };
}

export function normalizeSearch(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\s·：:()（）/\\_-]+/g, "");
}

export function normalizeTitle(text) {
  return normalizeSearch(text).replace(/基础|入门|学习/g, "");
}

export function titleSimilarity(left, right) {
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) return 0;
  const bigrams = (text) => Array.from({ length: text.length - 1 }, (_, index) => text.slice(index, index + 2));
  const source = bigrams(left);
  const pool = bigrams(right);
  let matches = 0;
  source.forEach((item) => {
    const index = pool.indexOf(item);
    if (index >= 0) {
      matches += 1;
      pool.splice(index, 1);
    }
  });
  return 2 * matches / (source.length + bigrams(right).length);
}

export function matchExistingNode(title, role, nodes) {
  const normalized = normalizeTitle(title);
  if (normalized.length < 2) return null;
  const roleNodes = nodes.filter((node) => node.roles.includes(role));
  const aliasId = TITLE_ALIASES[normalized];
  if (aliasId) return roleNodes.find((node) => node.id === aliasId) || null;
  const candidates = roleNodes
    .map((node) => ({ node, score: titleSimilarity(normalized, normalizeTitle(node.title)) }))
    .sort((left, right) => right.score - left.score);
  return candidates[0]?.score >= 0.72 ? candidates[0].node : null;
}

export function parseLearningOutline({ text, role, nodes, idPrefix = `custom-${Date.now()}` }) {
  const lines = String(text || "").split(/\r?\n/).filter((line) => line.trim()).slice(0, 80);
  const records = [];
  const explicitDependencies = [];
  let currentMeta = { stage: "advanced", phase: "engineering", importance: "support" };
  let previousSequentialTitle = "";

  function addRecord(rawTitle, { sequential = false } = {}) {
    const meta = inferItemMeta(rawTitle, currentMeta);
    if (meta.title.length <= 1 || meta.title.length >= 80) return;
    records.push({
      ...meta,
      recommendedTitle: sequential ? previousSequentialTitle : "",
    });
    previousSequentialTitle = sequential ? meta.title : "";
  }

  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    const chain = line.split(/\s*(?:→|->|⇒)\s*/).filter(Boolean);
    if (chain.length > 1) {
      chain.forEach((title, index) => {
        addRecord(title);
        if (index) explicitDependencies.push([chain[index - 1], title]);
      });
      previousSequentialTitle = "";
      return;
    }

    const sectionMatch = line.match(/^([^：:]{2,18})[：:]\s*(.*)$/u);
    const section = sectionRule(sectionMatch?.[1] || line);
    if (section) {
      currentMeta = { stage: section.stage, phase: section.phase, importance: section.importance };
      previousSequentialTitle = "";
      const content = sectionMatch?.[2]?.trim();
      if (content) content.split(/[、,，;；]+/u).map((item) => item.trim()).filter(Boolean)
        .forEach((item) => addRecord(item));
      return;
    }

    const numbered = /^\s*(?:\d+[.)、]|[一二三四五六七八九十]+[、.])\s*/u.test(line);
    const bulleted = /^\s*[-*•]\s*/u.test(line);
    const title = line.replace(/^\s*(?:[-*•]|\d+[.)、]|[一二三四五六七八九十]+[、.])\s*/u, "");
    addRecord(title, { sequential: numbered || !bulleted });
  });

  const seen = new Set();
  const uniqueRecords = records.filter((record) => {
      const key = normalizeTitle(record.title);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  const ids = new Map();
  const draft = uniqueRecords.map((record, index) => {
    const match = matchExistingNode(record.title, role, nodes);
    const id = match?.id || `${idPrefix}-${index}`;
    ids.set(normalizeTitle(record.title), id);
    const recommendedId = ids.get(normalizeTitle(record.recommendedTitle));
    return match
      ? { kind: "matched", id, title: match.title, stage: match.stage, phase: match.phase, importance: match.importance }
      : {
          kind: "new",
          id,
          title: record.title,
          role,
          stage: record.stage,
          phase: record.phase,
          importance: record.importance,
          required: [],
          recommended: recommendedId ? [recommendedId] : [],
        };
  });

  explicitDependencies.forEach(([sourceTitle, targetTitle]) => {
    const target = draft.find((item) => normalizeTitle(item.title) === normalizeTitle(targetTitle));
    const dependencyId = ids.get(normalizeTitle(sourceTitle));
    if (target && dependencyId) {
      target.required = [dependencyId];
      target.recommended = [];
    }
  });
  return draft;
}

export function resolveDependencyIds({ text, role, currentId, nodes }) {
  const names = String(text || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  const visible = nodes.filter((node) => node.roles.includes(role) && node.id !== currentId);
  return names.map((name) => {
    const key = normalizeTitle(name);
    const match = visible.find((node) => node.id === name || normalizeTitle(node.title) === key);
    if (!match) throw new Error(`找不到前置知识点“${name}”`);
    return match.id;
  }).filter((id, index, values) => values.indexOf(id) === index);
}

const PHASE_TO_STAGE = {
  entry: "foundation",
  foundation: "foundation",
  core: "core",
  engineering: "advanced",
  career: "project",
};

function splitDependencyNames(text) {
  return String(text || "")
    .split(/[\r\n,，、;；]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function initializeImportDraft(draft, nodes) {
  const titleById = new Map([
    ...nodes.map((node) => [node.id, node.title]),
    ...draft.map((item) => [item.id, item.title]),
  ]);
  return draft.map((item) => {
    if (item.kind !== "new") return { ...item, originalTitle: item.title };
    const dependencyIds = item.required?.length ? item.required : item.recommended || [];
    return {
      ...item,
      originalTitle: item.title,
      selected: true,
      minutes: Number(item.minutes) || 90,
      dependencyMode: item.required?.length ? "required" : item.recommended?.length ? "recommended" : "none",
      dependencyText: dependencyIds.map((id) => titleById.get(id) || id).join("\n"),
    };
  });
}

export function prepareImportNodes({ draft, nodes, role }) {
  const selected = draft.filter((item) => item.kind === "new" && item.selected !== false);
  if (!selected.length) throw new Error("请至少选择一个要导入的知识点");

  const existingForRole = nodes.filter((node) => node.roles.includes(role));
  const existingByTitle = new Map(existingForRole.map((node) => [normalizeTitle(node.title), node]));
  const selectedByTitle = new Map();
  const selectedReferenceByTitle = new Map();
  const draftByTitle = new Map(draft.flatMap((item) => [item.title, item.originalTitle]
    .filter(Boolean).map((title) => [normalizeTitle(title), item])));

  selected.forEach((item) => {
    const title = String(item.title || "").trim();
    const key = normalizeTitle(title);
    if (!title || title.length > 100 || key.length < 2) throw new Error("知识点名称应为 2 到 100 个字符");
    if (existingByTitle.has(key)) throw new Error(`“${title}”已存在于当前岗位路线`);
    if (selectedByTitle.has(key)) throw new Error(`待导入内容中存在重复知识点“${title}”`);
    if (!Object.hasOwn(PHASE_TO_STAGE, item.phase)) throw new Error(`“${title}”的阶段无效`);
    if (!new Set(["core", "support", "optional"]).has(item.importance)) throw new Error(`“${title}”的优先级无效`);
    const minutes = Number(item.minutes);
    if (!Number.isFinite(minutes) || minutes < 15 || minutes > 20000) throw new Error(`“${title}”的预计时长应在 15 到 20000 分钟之间`);
    selectedByTitle.set(key, item);
    selectedReferenceByTitle.set(key, item);
    if (item.originalTitle) selectedReferenceByTitle.set(normalizeTitle(item.originalTitle), item);
  });

  return selected.map((item) => {
    const title = item.title.trim();
    const mode = ["required", "recommended", "none"].includes(item.dependencyMode)
      ? item.dependencyMode
      : "none";
    const dependencyIds = mode === "none" ? [] : splitDependencyNames(item.dependencyText).map((name) => {
      const key = normalizeTitle(name);
      const selectedMatch = selectedReferenceByTitle.get(key);
      const existingMatch = existingForRole.find((node) => node.id === name) || existingByTitle.get(key);
      const anyDraftMatch = draftByTitle.get(key);
      const match = selectedMatch || existingMatch;
      if (selectedMatch?.id === item.id || item.id === name) throw new Error(`“${title}”不能依赖自身`);
      if (!match && anyDraftMatch?.kind === "new" && anyDraftMatch.selected === false) {
        throw new Error(`“${title}”的前置知识点“${name}”未选择导入`);
      }
      if (!match) throw new Error(`“${title}”找不到前置知识点“${name}”`);
      return match.id;
    }).filter((id, index, values) => values.indexOf(id) === index);

    return {
      id: item.id,
      title,
      roles: [role],
      importance: item.importance,
      stage: PHASE_TO_STAGE[item.phase],
      phase: item.phase,
      minutes: Math.round(Number(item.minutes)),
      required: mode === "required" ? dependencyIds : [],
      recommended: mode === "recommended" ? dependencyIds : [],
      anyOf: [],
      description: "从个人学习大纲导入，请结合目标岗位补充实践细节与成果证据。",
      criteria: [
        `能解释“${title}”解决的核心问题`,
        `能脱离教程完成至少一个“${title}”相关练习`,
        `能用作品、文档或验证结果证明已经掌握“${title}”`,
      ],
      subtasks: [
        { type: "understand", title: `理解“${title}”的核心概念与适用场景` },
        { type: "practice", title: `完成一个“${title}”动手练习` },
        { type: "artifact", title: `提交“${title}”成果与复盘记录` },
      ],
    };
  });
}
