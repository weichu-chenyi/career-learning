import { contentEntries, contentSignature, editContent, fingerprint } from "./content-identity.js";
import { validateGraph } from "./graph-validation.js";

export function createLearningEngine({
  getState,
  presetNodes,
  criteriaMap,
  subtaskMap,
  importanceRank,
  stageRank,
  phaseForNode = (node) => node.stage,
  phaseRank = stageRank,
  careerDeliverables = {},
  now = () => Date.now(),
}) {
  const state = () => getState();

  function allNodes() {
    return [...presetNodes, ...state().customNodes];
  }

  function byId(id) {
    return allNodes().find((node) => node.id === id);
  }

  function roleNodes(role = state().selectedRole) {
    const framework = state().settings.frontendFramework;
    return allNodes()
      .filter((node) => node.roles.includes(role))
      .filter((node) => role !== "frontend" || !["vue", "react"].includes(node.id) || node.id === framework);
  }

  function getProgress(id) {
    const progress = state().progress[id] || {};
    return {
      status: "not_started",
      reviewLevel: 0,
      subtaskDone: [],
      criteriaDone: [],
      ...progress,
      subtaskDone: Array.isArray(progress.subtaskDone) ? progress.subtaskDone : [],
      criteriaDone: Array.isArray(progress.criteriaDone) ? progress.criteriaDone : [],
    };
  }

  function metadataFor(id) {
    return state().nodeMeta?.[id] || {};
  }

  function hasEvidence(node) {
    const metadata = metadataFor(node.id);
    return String(metadata.evidenceNote || "").trim().length >= 10
      || (metadata.resources || []).some((resource) => ["练习", "项目"].includes(resource.type));
  }

  function isSnoozed(node, baseTime = Date.now()) {
    const snoozedUntil = metadataFor(node.id).snoozedUntil;
    return Boolean(snoozedUntil && Date.parse(snoozedUntil) > baseTime);
  }

  function isWeeklyFocus(node) {
    return state().settings.weeklyFocus?.[state().selectedRole] === node.id;
  }

  function isFocusPrerequisite(node) {
    const focusId = state().settings.weeklyFocus?.[state().selectedRole];
    const focusNode = focusId && byId(focusId);
    if (!focusNode || focusNode.id === node.id || !roleNodes().some((item) => item.id === focusNode.id)) return false;
    const visited = new Set();
    function contains(current) {
      if (!current || visited.has(current.id)) return false;
      visited.add(current.id);
      const dependencies = [...(current.required || []), ...(current.anyOf || [])];
      return dependencies.includes(node.id) || dependencies.some((id) => contains(byId(id)));
    }
    return contains(focusNode);
  }

  function isMastered(id) {
    const node = byId(id), progress = getProgress(id);
    return Boolean(node && progress.status === "mastered" && !progress.needsRevalidation && contentReady(node)
      && progress.masteredContent === contentSignature(contentEntries(node, criteriaMap, subtaskMap)));
  }

  function criteriaFor(node) {
    return criteriaEntriesFor(node).map(item => item.title);
  }

  function criteriaEntriesFor(node) {
    return contentEntries(node, criteriaMap, subtaskMap).criteria;
  }

  function subtasksFor(node) {
    const entries = contentEntries(node, criteriaMap, subtaskMap).steps;
    const base = Math.floor(node.minutes / entries.length / 5) * 5 || 5;
    return entries.map((entry, index) => ({
      ...entry,
      minutes: index === entries.length - 1 ? Math.max(5, node.minutes - base * (entries.length - 1)) : base,
    }));
  }

  function learningStructure(node) {
    const progress = getProgress(node.id);
    const steps = subtasksFor(node);
    return ["understand", "practice", "artifact"].map((type) => {
      const items = steps.filter((step) => step.type === type);
      const done = isMastered(node.id) ? items.length : items.filter((step) => progress.subtaskDone.includes(step.id)).length;
      return { type, items, done, total: items.length, percent: items.length ? Math.round(done / items.length * 100) : 100 };
    });
  }

  function nodeProgressRatio(node) {
    if (isMastered(node.id)) return 1;
    const progress = getProgress(node.id);
    const steps = subtasksFor(node);
    const criteria = criteriaEntriesFor(node);
    const stepRatio = steps.length
      ? progress.subtaskDone.filter((id) => steps.some((step) => step.id === id)).length / steps.length
      : 0;
    const criteriaRatio = criteria.length
      ? criteria.filter(item => progress.criteriaDone.includes(item.id)).length / criteria.length
      : 0;
    return Math.min(0.99, stepRatio * 0.75 + criteriaRatio * 0.25);
  }

  function canMaster(node) {
    return isUnlocked(node) && contentReady(node);
  }

  function contentReady(node) {
    const progress = getProgress(node.id);
    return subtasksFor(node).every((step) => progress.subtaskDone.includes(step.id))
      && criteriaEntriesFor(node).every((item) => progress.criteriaDone.includes(item.id))
      && (!(node.stage === "project" || node.requiresEvidence) || hasEvidence(node));
  }

  function saveCustomNode(input) {
    if (presetNodes.some(node => node.id === input.id)) throw new Error("不能覆盖预置知识点");
    const old = state().customNodes.find(node => node.id === input.id);
    const content = editContent(input, old ? contentEntries(old, criteriaMap, subtaskMap) : { steps: [], criteria: [] }, criteriaMap, subtaskMap);
    const node = { ...structuredClone(input), subtasks: content.steps, criteria: content.criteria };
    const next = [...state().customNodes.filter(item => item.id !== node.id), node];
    validateGraph([...presetNodes, ...next]);
    const progress = getProgress(node.id);
    const changed = old && contentSignature(contentEntries(old, criteriaMap, subtaskMap)) !== contentSignature(content);
    state().customNodes = next;
    if (old) state().progress[node.id] = { ...progress, contentSnapshot: content,
      ...(changed && !progress.legacyCompletion ? { legacyCompletion: { sourceVersion: state().contentVersion,
        steps: [...progress.subtaskDone], criteria: [...progress.criteriaDone], content: contentEntries(old, criteriaMap, subtaskMap) } } : {}),
      ...(changed ? { needsRevalidation: true, revokedAt: new Date(now()).toISOString() } : {}) };
    invalidateNode(node.id);
    return node;
  }

  function addCustomNodes(inputs) {
    const existing = new Set(allNodes().map(node => node.id));
    const added = inputs.map(input => {
      if (existing.has(input.id)) throw new Error("知识点 ID 重复");
      existing.add(input.id);
      const content = editContent(input, { steps: [], criteria: [] }, criteriaMap, subtaskMap);
      return { ...structuredClone(input), subtasks: content.steps, criteria: content.criteria };
    });
    const next = [...state().customNodes, ...added];
    validateGraph([...presetNodes, ...next]);
    state().customNodes = next;
    return added;
  }

  function masteryReasons(node) {
    const progress = getProgress(node.id), reasons = [];
    if (!subtasksFor(node).every(step => progress.subtaskDone.includes(step.id))) reasons.push("尚有学习步骤未完成");
    if (!criteriaEntriesFor(node).every(item => progress.criteriaDone.includes(item.id))) reasons.push("尚有掌握标准未验证");
    if ((node.stage === "project" || node.requiresEvidence) && !hasEvidence(node)) reasons.push("缺少有效成果记录或练习/项目资源");
    if (progress.needsRevalidation || progress.status === "mastered" && !isMastered(node.id)) reasons.push("历史掌握已保留，请根据当前成果重新提交掌握");
    return reasons;
  }

  function invalidateNode(id) {
    const progress = getProgress(id);
    if (progress.status === "mastered" && !contentReady(byId(id))) {
      state().progress[id] = { ...progress, needsRevalidation: true, revokedAt: new Date(now()).toISOString() };
    }
    invalidateAssessments(id);
  }

  function setCompletion(id, key, itemId, checked) {
    const node = byId(id);
    if (!node) throw new Error("未知知识点");
    const items = key === "subtaskDone" ? subtasksFor(node) : criteriaEntriesFor(node);
    if (!items.some(item => item.id === itemId)) throw new Error("未知学习任务或标准");
    if (checked && !isUnlocked(node)) throw new Error(`请先完成必须前置：${missingPrerequisites(node).join("、")}`);
    const progress = getProgress(id), done = new Set(progress[key]);
    if (done.has(itemId) === checked) return;
    checked ? done.add(itemId) : done.delete(itemId);
    state().progress[id] = { ...progress, [key]: [...done],
      status: progress.status === "not_started" && checked ? "learning" : progress.status,
      ...(!checked ? { revokedAt: new Date(now()).toISOString(), needsRevalidation: true } : {}),
      contentSnapshot: contentEntries(node, criteriaMap, subtaskMap) };
    invalidateNode(id);
    if (checked) recordActivity(id, key === "subtaskDone" ? "step" : "verify");
  }

  function setSubtask(id, itemId, checked) { setCompletion(id, "subtaskDone", itemId, checked); }
  function setCriterion(id, itemId, checked) { setCompletion(id, "criteriaDone", itemId, checked); }

  function setEvidence(id, note) {
    if (!byId(id)) throw new Error("未知知识点");
    if (typeof note !== "string" || note.length > 5000) throw new Error("成果证据无效");
    invalidateNode(id);
    state().nodeMeta[id] = { ...metadataFor(id), evidenceNote: note.trim() };
    invalidateNode(id);
  }

  function setResources(id, resources) {
    if (!byId(id)) throw new Error("未知知识点");
    if (!Array.isArray(resources) || resources.length > 100) throw new Error("资源数据无效");
    for (const resource of resources) {
      let parsed;
      try { parsed = new URL(resource.url); } catch { throw new Error("请输入有效的 http 或 https 链接"); }
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("请输入有效的 http 或 https 链接");
    }
    invalidateNode(id);
    const metadata = metadataFor(id);
    const removed = (metadata.resources || []).filter(item => !resources.some(other => other.url === item.url)).map(item => item.url);
    state().nodeMeta[id] = { ...metadata, resources: structuredClone(resources),
      resourceTombstones: [...new Set([...(metadata.resourceTombstones || []), ...removed])].filter(url => !resources.some(item => item.url === url)) };
    invalidateNode(id);
  }

  function recordActivity(nodeId, type) {
    state().activityLog = [...(state().activityLog || []), {
      nodeId, type, role: state().selectedRole, at: new Date(now()).toISOString(),
    }].slice(-200);
  }

  function setStatus(id, status) {
    const node = byId(id);
    if (!node) throw new Error("未知知识点");
    if (!["not_started", "learning", "mastered"].includes(status)) throw new Error("学习状态无效");
    if (status !== "not_started" && !isUnlocked(node)) {
      throw new Error(`请先完成必须前置：${missingPrerequisites(node).join("、")}`);
    }
    if (status === "mastered" && !canMaster(node)) throw new Error(masteryReasons(node).join("；"));
    const progress = getProgress(id);
    if (progress.status === status && (status === "not_started" ? Boolean(progress.revokedAt) : status !== "mastered" || isMastered(id))) return progress;
    const next = { ...progress, status, contentSnapshot: contentEntries(node, criteriaMap, subtaskMap) };
    if (status === "mastered") {
      next.masteredAt = new Date(now()).toISOString();
      next.needsRevalidation = false;
      next.masteredContent = contentSignature(next.contentSnapshot);
      next.qualificationRevision = (progress.qualificationRevision || 0) + 1;
      next.masteryHistory = [...(progress.masteryHistory || []), { at: next.masteredAt }].slice(-30);
      next.reviewLevel = 0;
      next.nextReviewAt = new Date(now() + (state().settings.reviewIntervals[0] || 1) * 86_400_000).toISOString();
    } else if (status === "not_started") {
      next.subtaskDone = [];
      next.criteriaDone = [];
      delete next.nextReviewAt;
      next.reviewLevel = 0;
      next.needsRevalidation = true;
      next.revokedAt = new Date(now()).toISOString();
    } else if (progress.status === "mastered") {
      next.needsRevalidation = true;
      next.revokedAt = new Date(now()).toISOString();
    }
    state().progress[id] = next;
    if (status === "mastered" && state().routeMigration?.pending) {
      state().routeMigration.pending = state().routeMigration.pending.filter(item => item.nodeId !== id);
    }
    invalidateAssessments(id);
    recordActivity(id, status === "mastered" ? "master" : status === "learning" ? "start" : "reset");
    return next;
  }

  function nextSubtask(node) {
    const progress = getProgress(node.id);
    return subtasksFor(node).find((step) => !progress.subtaskDone.includes(step.id));
  }

  function visibleAnyOf(node, role = state().selectedRole) {
    const options = node.anyOf || [];
    if (!options.length) return [];
    const activeIds = new Set(roleNodes(role).map((item) => item.id));
    const active = options.filter((id) => activeIds.has(id));
    return active.length ? active : options;
  }

  function missingPrerequisites(node) {
    const missing = (node.required || [])
      .filter((id) => !isMastered(id))
      .map((id) => byId(id)?.title || id);
    const alternatives = visibleAnyOf(node);
    if (alternatives.length && !alternatives.some(isMastered)) {
      missing.push(`任选其一：${alternatives.map((id) => byId(id)?.title || id).join(" / ")}`);
    }
    return missing;
  }

  function isUnlocked(node) {
    const alternatives = visibleAnyOf(node);
    return (node.required || []).every(isMastered)
      && (!(node.anyOf || []).length || alternatives.some(isMastered));
  }

  function statusOf(node) {
    const progress = getProgress(node.id);
    if (isMastered(node.id)) return "done";
    if (progress.status === "mastered") return "learning";
    if (progress.status === "learning") return "learning";
    return isUnlocked(node) ? "ready" : "locked";
  }

  function dependentCount(id) {
    return roleNodes().filter((node) => (node.required || []).includes(id) || node.anyOf?.includes(id)).length;
  }

  function projectDependentCount(id) {
    return roleNodes().filter((node) => node.stage === "project"
      && ((node.required || []).includes(id) || node.anyOf?.includes(id))).length;
  }

  function topicFamily(node) {
    if (node.stage === "project") return "项目实战";
    const id = node.id.toLowerCase();
    if (/java|jvm|spring|maven/.test(id)) return "Java 与 Spring";
    if (/sql|db-|database|persistence|redis/.test(id)) return "数据库与存储";
    if (/html|css|design|accessibility/.test(id)) return "页面与样式";
    if (/javascript|typescript|vue|react|frontend/.test(id)) return "前端编程";
    if (/test|bug|quality/.test(id)) return "测试与质量";
    if (/linux|shell|server|container|docker|ci-|monitor/.test(id)) return "系统与运维";
    if (/network|http|api|tcp|dns/.test(id)) return "网络与接口";
    return phaseForNode(node);
  }

  function recommendationBreakdown(node, baseTime = Date.now()) {
    const settings = state().settings;
    const session = settings.sessionMinutes || 60;
    const effort = nextSubtask(node)?.minutes || node.minutes;
    const overrun = Math.max(0, effort - session) / Math.max(30, session);
    const continuity = getProgress(node.id).status === "learning" ? -22 : 0;
    const weeklyFocus = isWeeklyFocus(node) ? -36 : 0;
    const focusPath = isFocusPrerequisite(node) ? -18 : 0;
    const stageMatch = phaseForNode(node) === currentPhase() ? -12 : 6;
    const projectImpact = -projectDependentCount(node.id) * 10;
    const energy = settings.energy === "low"
      ? node.importance === "support" ? -4 : 3
      : settings.energy === "high"
        ? node.importance === "core" ? -4 : 2
        : 0;
    const history = (state().activityLog || [])
      .filter((event) => event.role === state().selectedRole && baseTime - Date.parse(event.at) <= 7 * 86_400_000)
      .sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
    const lastSameNode = history.find((event) => event.nodeId === node.id);
    const lastAge = lastSameNode ? baseTime - Date.parse(lastSameNode.at) : Infinity;
    const crossDayReturn = lastAge >= 12 * 3_600_000 && lastAge <= 7 * 86_400_000 ? -8 : 0;
    const family = topicFamily(node);
    const recentFamilyNodes = new Set(history
      .filter((event) => baseTime - Date.parse(event.at) <= 3 * 86_400_000)
      .filter((event) => event.nodeId !== node.id && topicFamily(byId(event.nodeId) || { id: event.nodeId, stage: "" }) === family)
      .map((event) => event.nodeId));
    const fatigue = getProgress(node.id).status === "learning" ? 0 : Math.min(18, recentFamilyNodes.size * 6);
    const preference = settings.recommendationMode === 'steady' ? (continuity ? -14 : 0)
      : settings.recommendationMode === 'variety' ? (continuity ? 28 : recentFamilyNodes.size ? 12 : -6) : 0;
    const effects = [
      { key: "continuity", label: "继续学习", effect: continuity, reason: continuity ? "已经开始，减少任务切换" : "尚未进入学习中" },
      { key: "weeklyFocus", label: "本周重点", effect: weeklyFocus, reason: weeklyFocus ? "你主动设为本周重点" : "未设置为本周重点" },
      { key: "focusPath", label: "重点必经路径", effect: focusPath, reason: focusPath ? "推进本周重点所需的前置" : "不在重点前置路径上" },
      { key: "stage", label: "当前阶段", effect: stageMatch, reason: stageMatch < 0 ? "与当前阶段一致" : "位于其他阶段" },
      { key: "project", label: "项目解锁收益", effect: projectImpact, reason: projectImpact ? `可直接推进 ${projectDependentCount(node.id)} 个项目节点` : "暂无直接项目后续" },
      { key: "importance", label: "岗位优先级", effect: importanceRank[node.importance] * 30, reason: node.importance === "core" ? "岗位核心内容" : node.importance === "support" ? "辅助了解内容" : "拓展选学内容" },
      { key: "depth", label: "路线深度", effect: (phaseRank[phaseForNode(node)] ?? stageRank[node.stage] ?? 0) * 6, reason: `位于第 ${(phaseRank[phaseForNode(node)] ?? 0) + 1} 阶段` },
      { key: "unlock", label: "后续解锁收益", effect: -dependentCount(node.id) * 4, reason: `完成后可推进 ${dependentCount(node.id)} 个直接后续` },
      { key: "duration", label: "时间匹配", effect: overrun * 7, reason: overrun ? `下一步超过当前 ${session} 分钟时段` : `适合当前 ${session} 分钟时段` },
      { key: "energy", label: "精力匹配", effect: energy, reason: energy ? "根据当前精力与任务层级调整" : "与正常精力设置匹配" },
      { key: "history", label: "跨日续学", effect: crossDayReturn, reason: crossDayReturn ? "最近 7 天学习过，适合继续巩固" : "近期没有跨日续学记录" },
      { key: "fatigue", label: "同类疲劳", effect: fatigue, reason: fatigue ? `近 3 天已学习 ${recentFamilyNodes.size} 个“${family}”相关节点` : "近期没有明显同类内容堆叠" },
      { key: 'preference', label: '推荐偏好', effect: preference,
        reason: settings.recommendationMode === 'steady' ? '稳定推进：优先继续已经开始的任务'
          : settings.recommendationMode === 'variety' ? '适度切换：降低续学倾向，优先较少接触的内容' : '默认：沿用现有推荐规则' },
    ];
    const score = effects.reduce((sum, item) => sum + item.effect, 0);
    return {
      score,
      priority: Math.round(100 - score),
      family,
      factors: effects.map((item) => ({ ...item, points: Math.round(-item.effect) })),
    };
  }

  function recommendationScore(node, baseTime) {
    return recommendationBreakdown(node, baseTime).score;
  }

  function eligibleNodes() {
    return roleNodes()
      .filter((node) => !isMastered(node.id) && isUnlocked(node) && !isSnoozed(node))
      .sort((a, b) => recommendationScore(a) - recommendationScore(b) || a.id.localeCompare(b.id));
  }

  function planningCandidates() {
    const eligible = eligibleNodes(), seen = new Set(eligible.map(node => node.id)), pending = [];
    const locked = roleNodes().filter(node => !isMastered(node.id) && !isUnlocked(node) && !isSnoozed(node))
      .sort((a, b) => recommendationScore(a) - recommendationScore(b) || a.id.localeCompare(b.id));
    const lookup = new Map(locked.map(node => [node.id, node]));
    function add(node) {
      if (seen.has(node.id)) return;
      seen.add(node.id);
      for (const id of node.required || []) if (lookup.has(id)) add(lookup.get(id));
      const alternatives = visibleAnyOf(node);
      if (alternatives.length && !alternatives.some(isMastered)) {
        const parent = locked.find(item => alternatives.includes(item.id));
        if (parent) add(parent);
      }
      pending.push(node);
    }
    locked.forEach(add);
    return [...eligible, ...pending];
  }

  function metrics() {
    const nodes = roleNodes();
    const core = nodes.filter((node) => node.importance === "core");
    const done = nodes.filter((node) => isMastered(node.id));
    return {
      total: nodes.length,
      done: done.length,
      ready: nodes.filter((node) => !isMastered(node.id) && isUnlocked(node)).length,
      locked: nodes.filter((node) => !isMastered(node.id) && !isUnlocked(node)).length,
      corePending: core.filter((node) => !isMastered(node.id)).length,
      coreDone: core.filter((node) => isMastered(node.id)).length,
      coreTotal: core.length,
      optional: nodes.filter((node) => node.importance === "optional").length,
      totalMinutes: nodes.reduce((sum, node) => sum + node.minutes, 0),
      doneMinutes: nodes.reduce((sum, node) => sum + node.minutes * nodeProgressRatio(node), 0),
    };
  }

  function stageProgress(stage, role = state().selectedRole) {
    const nodes = roleNodes(role).filter((node) => node.stage === stage && node.importance !== "optional");
    const mastered = nodes.filter((node) => isMastered(node.id)).length;
    const progress = nodes.reduce((sum, node) => sum + nodeProgressRatio(node), 0);
    const percent = nodes.length ? Math.round(progress / nodes.length * 100) : 100;
    return {
      stage,
      total: nodes.length,
      mastered,
      remaining: Math.max(0, nodes.length - mastered),
      percent,
      complete: nodes.length === 0 || mastered === nodes.length,
    };
  }

  function currentStage(role = state().selectedRole) {
    const orderedStages = Object.entries(stageRank)
      .sort((left, right) => left[1] - right[1])
      .map(([stage]) => stage);
    return orderedStages.find((stage) => !stageProgress(stage, role).complete) || null;
  }

  function phaseProgress(phase, role = state().selectedRole) {
    const nodes = roleNodes(role).filter((node) => phaseForNode(node) === phase && node.importance !== "optional");
    const mastered = nodes.filter((node) => isMastered(node.id)).length;
    const progress = nodes.reduce((sum, node) => sum + nodeProgressRatio(node), 0);
    const percent = nodes.length ? Math.round(progress / nodes.length * 100) : 100;
    return {
      phase,
      total: nodes.length,
      mastered,
      remaining: Math.max(0, nodes.length - mastered),
      percent,
      complete: nodes.length === 0 || mastered === nodes.length,
    };
  }

  function deliverableProgress(role = state().selectedRole) {
    const catalog = careerDeliverables[role] || [];
    const done = catalog.filter((item) => isDeliverableDone(item.id, role)).length;
    return {
      total: catalog.length,
      done,
      remaining: Math.max(0, catalog.length - done),
      complete: catalog.length === 0 || done === catalog.length,
    };
  }

  function phaseBasis(phase, role) {
    const nodes = roleNodes(role).filter(node => phaseForNode(node) === phase && node.importance !== "optional")
      .sort((a, b) => a.id.localeCompare(b.id));
    return fingerprint({ nodes: nodes.map(node => ({
      id: node.id, steps: subtasksFor(node).map(item => [item.id, item.title, item.type]).sort(),
      criteria: criteriaEntriesFor(node).map(item => [item.id, item.title]).sort(),
      masteredAt: getProgress(node.id).masteredAt || null, revokedAt: getProgress(node.id).revokedAt || null,
      qualificationRevision: getProgress(node.id).qualificationRevision || 0,
      evidence: String(metadataFor(node.id).evidenceNote || "").trim(),
      resources: (metadataFor(node.id).resources || []).filter(item => ["项目", "练习"].includes(item.type))
        .map(item => [item.type, item.url]).sort(),
    })), deliverables: phase === "career" ? (careerDeliverables[role] || []).map(item => {
      const record = state().deliverables?.[role]?.[item.id] || {};
      return [item.id, Boolean(record.done), String(record.note || "").trim()];
    }) : [] });
  }

  function isDeliverableDone(id, role = state().selectedRole) {
    const record = state().deliverables?.[role]?.[id];
    return Boolean(record?.done && String(record.note || "").trim().length >= 10);
  }

  function invalidateAssessments(id) {
    const node = byId(id);
    if (!node) return;
    for (const role of node.roles) {
      const phase = phaseForNode(node), record = state().stageAssessments?.[role]?.[phase];
      if (record?.passedAt && record.acceptedBasis !== phaseBasis(phase, role)) record.invalidated = true;
    }
  }

  function assessmentReadiness(phase, record, role = state().selectedRole) {
    if (!(phase in phaseRank)) throw new Error("未知学习阶段");
    const reasons = [];
    if (!phaseProgress(phase, role).complete) reasons.push(`还有 ${phaseProgress(phase, role).remaining} 个必需节点未有效掌握`);
    if (phase === "career" && !deliverableProgress(role).complete) reasons.push("求职交付物尚未完成或缺少至少 10 个字的说明");
    if (record?.canExplain !== true || record?.canDemonstrate !== true) reasons.push("请完成两项独立能力自检");
    if (String(record?.evidence || "").trim().length < 20) reasons.push("请补充至少 20 个字的阶段验收证据");
    return { ready: reasons.length === 0, reasons };
  }

  function phaseAssessmentStatus(phase, role = state().selectedRole) {
    const record = state().stageAssessments?.[role]?.[phase];
    const result = assessmentReadiness(phase, record, role);
    const reasons = [...result.reasons];
    if (!record?.passedAt || !Number.isFinite(Date.parse(record.passedAt))) reasons.push("阶段尚未提交验收");
    else if (record.invalidated || record.acceptedBasis !== phaseBasis(phase, role)) reasons.push("验收依据已变化或缺少对应记录，请重新提交阶段验收");
    return { ...result, accepted: reasons.length === 0, reasons };
  }

  function submitPhaseAssessment(phase, input, role = state().selectedRole) {
    if (typeof input.evidence !== "string" || input.evidence.length > 3000
      || typeof input.canExplain !== "boolean" || typeof input.canDemonstrate !== "boolean") throw new Error("阶段验收记录无效");
    const record = { canExplain: input.canExplain, canDemonstrate: input.canDemonstrate, evidence: input.evidence.trim() };
    const result = assessmentReadiness(phase, record, role);
    if (result.ready) Object.assign(record, { passedAt: new Date(now()).toISOString(), acceptedBasis: phaseBasis(phase, role) });
    state().stageAssessments[role] ??= {};
    state().stageAssessments[role][phase] = record;
    return { accepted: result.ready, reasons: result.reasons };
  }

  function updateDeliverable(id, patch, role = state().selectedRole) {
    if (!(careerDeliverables[role] || []).some(item => item.id === id)) throw new Error("未知求职交付物");
    const next = { ...(state().deliverables?.[role]?.[id] || { done: false, note: "" }), ...patch };
    if (typeof next.done !== "boolean" || typeof next.note !== "string" || next.note.length > 3000) throw new Error("求职交付物记录无效");
    next.note = next.note.trim();
    if (next.done && next.note.length < 10) {
      if (patch.done === true) throw new Error("请先填写至少 10 个字的成果位置或验证说明");
      next.done = false;
    }
    next.updatedAt = new Date(now()).toISOString();
    state().deliverables[role] ??= {};
    state().deliverables[role][id] = next;
    const record = state().stageAssessments?.[role]?.career;
    if (record?.passedAt && record.acceptedBasis !== phaseBasis("career", role)) record.invalidated = true;
    return next;
  }

  function isPhaseAccepted(phase, role = state().selectedRole) {
    return phaseAssessmentStatus(phase, role).accepted;
  }

  function currentPhase(role = state().selectedRole) {
    const orderedPhases = Object.entries(phaseRank)
      .sort((left, right) => left[1] - right[1])
      .map(([phase]) => phase);
    return orderedPhases.find((phase) => !isPhaseAccepted(phase, role)) || null;
  }

  return {
    allNodes,
    byId,
    roleNodes,
    getProgress,
    metadataFor,
    hasEvidence,
    isSnoozed,
    isWeeklyFocus,
    isFocusPrerequisite,
    isMastered,
    criteriaFor,
    criteriaEntriesFor,
    subtasksFor,
    learningStructure,
    nodeProgressRatio,
    canMaster,
    masteryReasons,
    setSubtask,
    setCriterion,
    setEvidence,
    setResources,
    saveCustomNode,
    addCustomNodes,
    setStatus,
    recordActivity,
    nextSubtask,
    visibleAnyOf,
    missingPrerequisites,
    isUnlocked,
    statusOf,
    dependentCount,
    projectDependentCount,
    topicFamily,
    recommendationBreakdown,
    recommendationScore,
    eligibleNodes,
    planningCandidates,
    metrics,
    stageProgress,
    currentStage,
    phaseProgress,
    deliverableProgress,
    isDeliverableDone,
    isPhaseAccepted,
    submitPhaseAssessment,
    phaseAssessmentStatus,
    updateDeliverable,
    currentPhase,
  };
}
