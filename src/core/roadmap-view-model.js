export function createRoadmapViewModel({
  getNodes,
  isMastered,
  stageRank,
  importanceRank,
  normalizeSearch,
  stageOf = (node) => node.stage,
}) {
  function relations(node, nodes = getNodes()) {
    if (!node) return { parents: [], children: [] };
    const parentIds = new Set([...(node.required || []), ...(node.anyOf || [])]);
    return {
      parents: nodes.filter((candidate) => parentIds.has(candidate.id)),
      children: nodes.filter((candidate) => (candidate.required || []).includes(node.id)
        || (candidate.anyOf || []).includes(node.id)),
    };
  }

  function depth(node, nodeMap, memo = new Map(), trail = new Set()) {
    if (memo.has(node.id)) return memo.get(node.id);
    if (trail.has(node.id)) return 0;
    const nextTrail = new Set(trail).add(node.id);
    const dependencies = [...(node.required || []), ...(node.anyOf || [])]
      .map((id) => nodeMap.get(id))
      .filter(Boolean);
    const value = dependencies.length
      ? 1 + Math.max(...dependencies.map((dependency) => depth(dependency, nodeMap, memo, nextTrail)))
      : 0;
    memo.set(node.id, value);
    return value;
  }

  function sort(nodes, contextNodes = getNodes()) {
    const nodeMap = new Map(contextNodes.map((node) => [node.id, node]));
    const memo = new Map();
    return [...nodes].sort((left, right) =>
      (stageRank[stageOf(left)] ?? 99) - (stageRank[stageOf(right)] ?? 99)
      || depth(left, nodeMap, memo) - depth(right, nodeMap, memo)
      || (importanceRank[left.importance] ?? 99) - (importanceRank[right.importance] ?? 99)
      || left.title.localeCompare(right.title, "zh-CN"));
  }

  function filter({ nodes = getNodes(), query = "", mode = "related", current = null, stage = null }) {
    const normalizedQuery = normalizeSearch(query);
    if (normalizedQuery) {
      return sort(nodes.filter((node) => normalizeSearch(node.title).includes(normalizedQuery)
        || normalizeSearch(node.description).includes(normalizedQuery)), nodes);
    }

    let filtered = nodes;
    if (mode === "core") filtered = nodes.filter((node) => node.importance === "core");
    if (mode === "unfinished") filtered = nodes.filter((node) => !isMastered(node.id));
    if (mode === "stage" && stage) filtered = nodes.filter((node) => stageOf(node) === stage);
    if (mode === "related") {
      const related = relations(current, nodes);
      const visibleIds = new Set([
        current?.id,
        ...related.parents.map((node) => node.id),
        ...related.children.map((node) => node.id),
      ]);
      filtered = nodes.filter((node) => visibleIds.has(node.id));
    }
    return sort(filtered, nodes);
  }

  function routeWindow({ nodes = getNodes(), main = null, isUnlocked, limit = 7 }) {
    const sorted = sort(nodes, nodes);
    const active = sorted.filter((node) => isMastered(node.id) || isUnlocked(node));
    const candidates = active.length ? active : sorted;
    if (!candidates.length || candidates.length <= limit) return candidates;
    if (!main) return candidates.slice(-limit);
    const index = candidates.findIndex((node) => node.id === main.id);
    if (index < 0) return candidates.slice(0, limit);
    const start = Math.max(0, Math.min(index - Math.floor(limit / 2), candidates.length - limit));
    return candidates.slice(start, start + limit);
  }

  return { relations, depth, sort, filter, routeWindow };
}
