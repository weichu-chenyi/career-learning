// 身份由内容确定，与显示位置无关；自定义编辑遇到重复语义时不推断归属。
export function fingerprint(value) {
  let hash = 14695981039346656037n;
  for (const char of JSON.stringify(value)) {
    hash ^= BigInt(char.codePointAt(0));
    hash = BigInt.asUintN(64, hash * 1099511628211n);
  }
  return hash.toString(16);
}

export function contentEntries(node, criteriaMap = {}, subtaskMap = {}) {
  const criteria = node.criteria?.length ? node.criteria : criteriaMap[node.id] || [
    `能用自己的话解释“${node.title}”的核心作用`,
    `能独立完成至少一个与“${node.title}”有关的练习`,
    `能说明它与后续岗位任务之间的关系`,
  ];
  const steps = node.subtasks?.length ? node.subtasks : subtaskMap[node.id] || [
    "理解核心概念并整理一页笔记", "跟随示例完成一次基础练习", "脱离教程完成一次独立验证",
  ];
  function entries(items, kind) {
    const counts = new Map();
    return items.map((item, index) => {
      const title = typeof item === "string" ? item : item.title;
      const type = kind === "step" ? item.type || (index === 0 ? "understand" : index === items.length - 1 ? "artifact" : "practice") : undefined;
      const base = `${kind}-${fingerprint([node.id, title.trim(), ...(type ? [type] : [])])}`;
      const count = counts.get(base) || 0;
      counts.set(base, count + 1);
      return { id: typeof item === "object" && item.id ? item.id : `${base}${count ? `-${count}` : ""}`,
        title: title.trim(), ...(type ? { type } : {}) };
    });
  }
  return { steps: entries(steps, "step"), criteria: entries(criteria, "criterion") };
}

export function contentSignature(content) {
  return fingerprint({ steps: content.steps.map(item => [item.id, item.title, item.type]).sort(),
    criteria: content.criteria.map(item => [item.id, item.title]).sort() });
}

export function editContent(node, oldContent, criteriaMap, subtaskMap) {
  const subtasks = node.subtasks?.map(item => {
    if (typeof item !== "string") return item;
    const matches = oldContent.steps.filter(old => old.title === item.trim());
    return matches.length === 1 ? { title: item, type: matches[0].type } : item;
  });
  const next = contentEntries({ ...node, ...(subtasks ? { subtasks } : {}) }, criteriaMap, subtaskMap);
  function identify(items, previous) {
    return items.map(item => {
      const matches = previous.filter(old => old.title === item.title && old.type === item.type);
      const unique = items.filter(other => other.title === item.title && other.type === item.type).length === 1;
      if (matches.length === 1 && unique) return { ...item, id: matches[0].id };
      if (matches.length > 1 || !unique) return { ...item, id: `${item.id}-${crypto.randomUUID()}` };
      if (previous.some(old => old.id === item.id)) return { ...item, id: `changed-${fingerprint([node.id, item.title, item.type])}` };
      return item;
    });
  }
  return { steps: identify(next.steps, oldContent.steps), criteria: identify(next.criteria, oldContent.criteria) };
}
