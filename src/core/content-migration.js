import { contentEntries, contentSignature } from "./content-identity.js";

export function migrateLearningContent(input, { presetNodes, criteriaMap, subtaskMap, historicalContent, contentVersion }) {
  const result = structuredClone(input);
  const customIds = new Set((result.customNodes || []).map(node => node.id));
  const nodes = new Map([...presetNodes, ...(result.customNodes || [])].map(node => [node.id, node]));
  const sourceVersion = input.contentVersion || "legacy";
  const relabeled = input.routeMigration?.fromVersion && input.routeMigration.fromVersion !== sourceVersion
    && Number(input.schemaVersion || 1) < 5;
  const history = !relabeled && historicalContent[sourceVersion];
  const pending = new Map((input.routeMigration?.pending || []).map(item => [item.nodeId, item]));
  for (const [id, progress] of Object.entries(result.progress || {})) {
    const node = nodes.get(id);
    if (!node) continue; // 不认识的历史节点原样保留，不能支撑当前资格。
    const target = contentEntries(node, criteriaMap, subtaskMap);
    let source = progress.contentSnapshot;
    const stable = Boolean(source);
    if (!source && customIds.has(id)) source = contentEntries(node, criteriaMap, subtaskMap);
    if (!source && history && !(sourceVersion === "2026.09-accessibility-v13" && id === "backend-java-sql-project")) {
      source = contentEntries(node, history.criteriaMap, history.subtaskMap);
      // 已知旧步骤表不意味着旧标准已知，不能引用当前标准冒充历史语义。
      if (history.uncertainCriteria?.includes(id)) source.criteria = [];
    }
    function mapDone(values, kind) {
      return [...new Set((values || []).flatMap(value => {
        const index = kind === "steps" ? /^step-(\d+)$/.exec(String(value))?.[1] : Number.isInteger(value) ? value : null;
        const from = source && (stable ? source[kind].find(item => item.id === value) : index != null ? source[kind][Number(index)] : null);
        if (!from) return [];
        const same = item => item.title === from.title && item.type === from.type && (!stable || item.id === from.id);
        const matches = target[kind].filter(same);
        const duplicates = source[kind].filter(item => item.title === from.title && item.type === from.type);
        return matches.length === 1 && duplicates.length === 1 ? [matches[0].id] : [];
      }))];
    }
    const steps = mapDone(progress.subtaskDone, "steps"), criteria = mapDone(progress.criteriaDone, "criteria");
    const changed = !source || contentSignature(source) !== contentSignature(target)
      || steps.length !== (progress.subtaskDone || []).length || criteria.length !== (progress.criteriaDone || []).length;
    const complete = target.steps.every(item => steps.includes(item.id)) && target.criteria.every(item => criteria.includes(item.id));
    if (stable && progress.status === "mastered" && progress.masteredContent !== contentSignature(source)) progress.needsRevalidation = true;
    if (!stable || changed) {
      progress.legacyCompletion ??= { sourceVersion, steps: [...(progress.subtaskDone || [])], criteria: [...(progress.criteriaDone || [])],
        ...(source ? { content: source } : {}) };
      if (changed || progress.status === "mastered" && !complete) {
        progress.needsRevalidation = true;
        pending.set(id, { nodeId: id, title: node.title,
          reason: !source ? "缺少可靠的旧内容身份，历史成果已保留" : "内容要求变化或旧成果不完整，需重新验证",
          retainedSteps: steps.length, retainedCriteria: criteria.length });
      }
    }
    progress.subtaskDone = steps;
    progress.criteriaDone = criteria;
    progress.contentSnapshot = target;
    if (!progress.needsRevalidation && complete && progress.status === "mastered") progress.masteredContent = contentSignature(target);
  }
  result.customNodes = (result.customNodes || []).map(node => {
    const content = contentEntries(node, criteriaMap, subtaskMap);
    return { ...node, subtasks: content.steps, criteria: content.criteria };
  });
  for (const assessments of Object.values(result.stageAssessments || {})) {
    for (const record of Object.values(assessments)) if (record.passedAt && !record.acceptedBasis) record.invalidated = true;
  }
  return { state: result, pending: [...pending.values()], sourceVersion, contentVersion };
}
