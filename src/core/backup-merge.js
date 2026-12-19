import { contentEntries, contentSignature, fingerprint } from "./content-identity.js";

const union = (left = [], right = []) => [...new Set([...left, ...right])];
const equal = (left, right) => fingerprint(left ?? null) === fingerprint(right ?? null);
function resources(left = [], right = [], removed = []) {
  return [...left, ...right].filter((item, index, items) => !removed.includes(item.url)
    && items.findIndex(other => other.url === item.url) === index);
}

// 输入已经完成格式和内容迁移；预览与应用均不修改输入。
export function buildMerge(current, incoming, { presetNodes, criteriaMap, subtaskMap, careerDeliverables, phaseNames }, choices = {}) {
  const output = structuredClone(current), conflicts = [];
  const nodeMap = new Map([...presetNodes, ...incoming.customNodes, ...current.customNodes].map(node => [node.id, node]));
  function choose(key, title, reason, local, imported) {
    conflicts.push({ key, title, reason, options: ["local", "incoming"] });
    return choices[key] === "incoming" ? imported : local;
  }
  const settingsNames = { energy:'学习精力', sessionMinutes:'单次时长', frontendFramework:'前端框架',
    weeklyFocus:'本周重点', recommendationMode:'推荐偏好', studyDaysPerWeek:'每周学习天数', reviewIntervals:'复习间隔' };
  for (const key of Object.keys(incoming.settings)) {
    if (!equal(current.settings[key], incoming.settings[key])) output.settings[key] = structuredClone(
      choose(`settings:${key}`, settingsNames[key] || '设置：'+key, '两份学习设置不同', current.settings[key], incoming.settings[key]));
  }
  output.reviewHistory = [...(current.reviewHistory || []), ...(incoming.reviewHistory || [])]
    .filter((item,index,items) => items.findIndex(other=>other.id===item.id)===index)
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).slice(-500);
  output.recommendationFeedback = [...(current.recommendationFeedback || []), ...(incoming.recommendationFeedback || [])]
    .filter((item,index,items)=>items.findIndex(other=>other.id===item.id)===index)
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).slice(-200);
  const definition = node => node && { content: contentSignature(contentEntries(node, criteriaMap, subtaskMap)),
    required: node.required || [], anyOf: node.anyOf || [], roles: node.roles, stage: node.stage, phase: node.phase,
    importance: node.importance, requiresEvidence: Boolean(node.requiresEvidence) };
  const progressMeaning = progress => ({ status: progress?.status || "not_started", needsRevalidation: Boolean(progress?.needsRevalidation),
    revokedAt: progress?.revokedAt || null, masteredContent: progress?.masteredContent || null,
    steps: [...(progress?.subtaskDone || [])].sort(), criteria: [...(progress?.criteriaDone || [])].sort() });
  const ids = union(union(Object.keys(current.progress), Object.keys(incoming.progress)),
    union(union(Object.keys(current.nodeMeta), Object.keys(incoming.nodeMeta)),
      union(current.customNodes.map(node => node.id), incoming.customNodes.map(node => node.id))));
  for (const id of ids) {
    const localNode = current.customNodes.find(node => node.id === id), importedNode = incoming.customNodes.find(node => node.id === id);
    const local = current.progress[id], imported = incoming.progress[id];
    const localMeta = current.nodeMeta[id] || {}, importedMeta = incoming.nodeMeta[id] || {};
    const definitionConflict = localNode && importedNode && !equal(definition(localNode), definition(importedNode));
    const progressConflict = local && imported && !equal(progressMeaning(local), progressMeaning(imported))
      && (local.status !== imported.status || local.revokedAt || imported.revokedAt || local.needsRevalidation || imported.needsRevalidation
        || !equal(local.contentSnapshot, imported.contentSnapshot));
    const noteConflict = (localMeta.evidenceNote || importedMeta.evidenceNote)
      && localMeta.evidenceNote !== undefined && importedMeta.evidenceNote !== undefined && localMeta.evidenceNote !== importedMeta.evidenceNote;
    const removedConflict = (localMeta.resourceTombstones || []).some(url => importedMeta.resources?.some(item => item.url === url))
      || (importedMeta.resourceTombstones || []).some(url => localMeta.resources?.some(item => item.url === url));
    const isConflict = definitionConflict || progressConflict || noteConflict || removedConflict;
    if (isConflict) {
      const selected = choose(`node:${id}`, nodeMap.get(id)?.title || id,
        definitionConflict ? "两份记录的任务要求不同" : "掌握、撤回或成果记录不同，需要确认保留哪份学习结果",
        "local", "incoming");
      const source = selected === "incoming" ? incoming : current;
      if (source.progress[id]) output.progress[id] = structuredClone(source.progress[id]); else delete output.progress[id];
      output.nodeMeta[id] = structuredClone(source.nodeMeta[id] || {});
      // 选择决定成果及定义；笔记和复习资料中不同的内容另行归档，防止丢失。
      const otherMeta = selected === "incoming" ? localMeta : importedMeta;
      const { mergeHistory: otherHistory = [], ...otherFields } = otherMeta;
      if (!equal(output.nodeMeta[id], otherFields) && Object.keys(otherFields).length) {
        const archived = union((output.nodeMeta[id].mergeHistory || []).map(item => JSON.stringify(item)),
          [...otherHistory.map(item => JSON.stringify(item)), JSON.stringify(otherFields)]);
        output.nodeMeta[id].mergeHistory = archived.map(item => JSON.parse(item)).slice(-30);
      }
      const otherProgress = selected === "incoming" ? local : imported;
      if (otherProgress && output.progress[id]) {
        const { mergeHistory: history = [], ...record } = otherProgress;
        output.progress[id].mergeHistory = union((output.progress[id].mergeHistory || []).map(item => JSON.stringify(item)),
          [...history.map(item => JSON.stringify(item)), JSON.stringify(record)]).map(item => JSON.parse(item)).slice(-30);
      }
      if (localNode || importedNode) {
        output.customNodes = output.customNodes.filter(node => node.id !== id);
        const selectedNode = source.customNodes.find(node => node.id === id);
        if (selectedNode) output.customNodes.push(structuredClone(selectedNode));
      }
      continue;
    }
    if (importedNode && !localNode) output.customNodes.push(structuredClone(importedNode));
    if (!local && imported) output.progress[id] = structuredClone(imported);
    else if (local && imported) output.progress[id] = { ...imported, ...local,
      subtaskDone: union(local.subtaskDone, imported.subtaskDone), criteriaDone: union(local.criteriaDone, imported.criteriaDone),
      masteryHistory: union((local.masteryHistory || []).map(JSON.stringify), (imported.masteryHistory || []).map(JSON.stringify)).map(item => JSON.parse(item)).slice(-30) };
    const removed = union(localMeta.resourceTombstones, importedMeta.resourceTombstones);
    output.nodeMeta[id] = { ...importedMeta, ...localMeta, resources: resources(localMeta.resources, importedMeta.resources, removed),
      ...(removed.length ? { resourceTombstones: removed } : {}) };
    for (const key of ["notes", "reviewQuestions", "reflection"]) {
      if (localMeta[key] != null && importedMeta[key] != null && !equal(localMeta[key], importedMeta[key])) {
        output.nodeMeta[id].mergeHistory = union((localMeta.mergeHistory || []).map(item => JSON.stringify(item)),
          [JSON.stringify({ [key]: importedMeta[key] })]).map(item => JSON.parse(item)).slice(-30);
      }
    }
  }
  for (const collection of ["stageAssessments", "deliverables"]) {
    for (const [role, records] of Object.entries(incoming[collection] || {})) {
      output[collection][role] ??= {};
      for (const [id, record] of Object.entries(records)) {
        const local = current[collection]?.[role]?.[id];
        const title = collection === "deliverables" ? careerDeliverables[role]?.find(item => item.id === id)?.title || id : phaseNames[id] || id;
        output[collection][role][id] = structuredClone(local && !equal(local, record)
          ? choose(`${collection}:${role}:${id}`, title, "两份验收或交付成果记录不同", local, record) : local || record);
      }
    }
  }
  output.activityLog = [...incoming.activityLog, ...current.activityLog]
    .filter((event, index, items) => items.findIndex(item => item.nodeId === event.nodeId && item.role === event.role
      && item.type === event.type && item.at === event.at) === index)
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at)).slice(-200);
  return { state: output, conflicts, unresolved: conflicts.filter(item => !["local", "incoming"].includes(choices[item.key])) };
}
