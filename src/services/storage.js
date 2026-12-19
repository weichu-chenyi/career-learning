import { criteriaMap as presetCriteria, subtaskMap as presetSubtasks, historicalContent as presetHistory } from "../data/roadmaps.js";
import { buildMerge } from "../core/backup-merge.js";
import { createLearningEngine } from "../core/learning-engine.js";
import { careerDeliverables, phaseNames, phaseForNode, importanceRank, stageRank, phaseRank } from "../data/roadmaps.js";
import { migrateLearningContent } from "../core/content-migration.js";

export function createStorageService({
  schemaVersion,
  contentVersion,
  storageKey,
  roles,
  importanceNames,
  stageNames,
  presetNodes,
  nodeIdAliases = {},
  criteriaMap = presetCriteria,
  subtaskMap = presetSubtasks,
  historicalContent = presetHistory,
  validateGraph,
  storage,
}) {
  const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
  const resolveStorage = () => typeof storage === 'function' ? storage() : storage;
  function readRaw() { return resolveStorage().getItem(storageKey); }
  let protectedRaw = null, readDenied = false;
  function recoveryArchive() { return resolveStorage().getItem(`${storageKey}-recovery`); }

  function validateContent(content, archived = false) {
    if (!isObject(content)) throw new Error("学习内容身份无效");
    for (const key of ["steps", "criteria"]) {
      if (!Array.isArray(content[key]) || !content[key].length && !(archived && key === "criteria") || content[key].length > 30) throw new Error("学习内容身份无效");
      const ids = new Set();
      for (const item of content[key]) {
        if (!isObject(item) || typeof item.id !== "string" || !item.id || item.id.length > 160
          || ids.has(item.id) || typeof item.title !== "string" || !item.title.trim() || item.title.length > 500
          || key === "steps" && !["understand", "practice", "artifact"].includes(item.type)) throw new Error("学习内容身份无效");
        ids.add(item.id);
      }
    }
  }

  function defaultState() {
    return {
      schemaVersion,
      contentVersion,
      selectedRole: "backend",
      view: "today",
      progress: {},
      customNodes: [],
      nodeMeta: {},
      stageAssessments: {},
      deliverables: {},
      activityLog: [],
      routeMigration: null,
      recordRevision: 0,
      reviewHistory: [],
      recommendationFeedback: [],
      settings: {
        reviewEnabled: true,
        reviewIntervals: [1, 3, 7, 14, 30],
        dailyLimit: 2,
        contrastMode: "auto",
        warningDismissed: false,
        sessionMinutes: 60,
        studyDaysPerWeek: 5,
        energy: "normal",
        frontendFramework: "vue",
        weeklyFocus: {},
        learningGoal: "job",
        targetWeeks: 24,
        diagnosticCompletedAt: null,
        diagnosticResults: {},
        lastBackupAt: null,
        recommendationMode: 'default',
      },
      updatedAt: new Date().toISOString(),
    };
  }

  function parseReviewIntervals(value) {
    return [...new Set(String(value || "")
      .split(/[,，\s]+/)
      .map(Number)
      .filter((item) => Number.isInteger(item) && item > 0 && item <= 365))]
      .sort((a, b) => a - b)
      .slice(0, 12);
  }

  function migrateNodeReferences(input) {
    const customIds = new Set((input.customNodes || []).map((node) => node?.id).filter(Boolean));
    const mappedPairs = [];
    const remapId = (id) => {
      if (typeof id !== "string" || customIds.has(id)) return id;
      const seen = new Set();
      let next = id;
      while (nodeIdAliases[next] && !seen.has(next)) {
        seen.add(next);
        next = nodeIdAliases[next];
      }
      if (next !== id) mappedPairs.push([id, next]);
      return next;
    };
    const aliasFirst = (entries) => [...entries].sort(([left], [right]) => {
      const leftAlias = remapId(left) !== left;
      const rightAlias = remapId(right) !== right;
      return Number(rightAlias) - Number(leftAlias);
    });
    const progress = {};
    aliasFirst(Object.entries(input.progress || {})).forEach(([id, value]) => {
      const target = remapId(id);
      const previous = progress[target];
      progress[target] = { ...(previous || {}), ...value };
      if (previous && JSON.stringify(previous) !== JSON.stringify(value)) {
        progress[target].mergeHistory = [...(value.mergeHistory || []), previous].slice(-30);
      }
    });
    const nodeMeta = {};
    aliasFirst(Object.entries(input.nodeMeta || {})).forEach(([id, value]) => {
      const target = remapId(id);
      const previous = nodeMeta[target] || {};
      const resources = [...(previous.resources || []), ...(value.resources || [])]
        .filter((resource, index, items) => items.findIndex((item) => item.url === resource.url) === index);
      nodeMeta[target] = { ...previous, ...value, ...(resources.length ? { resources } : {}) };
    });
    const settings = { ...(input.settings || {}) };
    settings.weeklyFocus = Object.fromEntries(Object.entries(settings.weeklyFocus || {})
      .map(([role, id]) => [role, remapId(id)]));
    const customNodes = (input.customNodes || []).map((node) => ({
      ...node,
      required: (node.required || []).map(remapId),
      recommended: (node.recommended || []).map(remapId),
      anyOf: (node.anyOf || []).map(remapId),
    }));
    const activityLog = (input.activityLog || []).map((event) => ({ ...event, nodeId: remapId(event.nodeId) }));
    return {
      state: { ...input, progress, nodeMeta, settings, customNodes, activityLog },
      mappedPairs: [...new Map(mappedPairs.map(([from, to]) => [from, [from, to]])).values()],
    };
  }

  function migrateState(input) {
    if (!isObject(input)) return defaultState();
    const version = Number(input.schemaVersion || 1);
    if (!Number.isInteger(version) || version < 1 || version > schemaVersion) {
      throw new Error("数据版本暂不支持");
    }
    if ((input.progress != null && !isObject(input.progress))
      || (input.customNodes != null && !Array.isArray(input.customNodes))
      || (input.settings != null && !isObject(input.settings))
      || (input.nodeMeta != null && !isObject(input.nodeMeta))
      || (input.stageAssessments != null && !isObject(input.stageAssessments))
      || (input.deliverables != null && !isObject(input.deliverables))
      || (input.activityLog != null && !Array.isArray(input.activityLog))) {
      throw new Error("设置或资源数据结构无效");
    }
    const migratedReferences = migrateNodeReferences(input);
    for (const progress of Object.values(migratedReferences.state.progress || {})) {
      if (!isObject(progress)) throw new Error("学习状态结构无效");
      if (progress.contentSnapshot != null) validateContent(progress.contentSnapshot);
      for (const key of ["subtaskDone", "criteriaDone"]) {
        if (progress[key] != null && (!Array.isArray(progress[key]) || progress[key].length > 200
          || progress[key].some(value => typeof value !== "string" && !Number.isInteger(value)))) throw new Error("学习进度明细无效");
      }
    }
    const contentMigration = migrateLearningContent(migratedReferences.state, {
      presetNodes, criteriaMap, subtaskMap, historicalContent, contentVersion,
    });
    const migratedInput = contentMigration.state;
    const settings = { ...defaultState().settings, ...migratedInput.settings };
    if (Array.isArray(settings.reviewIntervals)) {
      settings.reviewIntervals = parseReviewIntervals(settings.reviewIntervals.join(","));
    }
    const frontendFocus = settings.weeklyFocus?.frontend;
    if (["vue", "react"].includes(frontendFocus) && frontendFocus !== settings.frontendFramework) {
      delete settings.weeklyFocus.frontend;
    }
    const previousContentVersion = typeof input.contentVersion === "string" ? input.contentVersion : "legacy";
    const routeMigration = previousContentVersion !== contentVersion || migratedReferences.mappedPairs.length
      ? {fromVersion:previousContentVersion,toVersion:contentVersion,mappedIds:migratedReferences.mappedPairs,
        pending:contentMigration.pending,at:new Date().toISOString()}
      : contentMigration.pending.length ? { ...(migratedInput.routeMigration || { fromVersion: previousContentVersion,
        toVersion: contentVersion, mappedIds: [], at: new Date().toISOString() }), pending: contentMigration.pending }
        : migratedInput.routeMigration || null;
    return {
      ...defaultState(),
      ...migratedInput,
      schemaVersion,
      contentVersion,
      nodeMeta: migratedInput.nodeMeta || {},
      stageAssessments: migratedInput.stageAssessments || {},
      deliverables: migratedInput.deliverables || {},
      activityLog: migratedInput.activityLog || [],
      routeMigration,
      settings,
    };
  }

  function validateStateShape(data) {
    const roleSet = new Set(Object.keys(roles));
    const importanceSet = new Set(Object.keys(importanceNames));
    const stageSet = new Set(Object.keys(stageNames));
    const statusSet = new Set(["not_started", "learning", "mastered"]);
    if (!Number.isSafeInteger(data.recordRevision ?? 0) || (data.recordRevision ?? 0) < 0) throw Error('记录修订无效');
    if (!['default', 'steady', 'variety'].includes(data.settings?.recommendationMode || 'default')) throw Error('推荐偏好无效');
    const reviews = data.reviewHistory || [], reviewIds = new Set();
    if (!Array.isArray(reviews) || reviews.length > 500) throw Error('复习反馈记录过多或格式无效');
    for (const event of reviews) {
      if (!isObject(event) || typeof event.id !== 'string' || !event.id || event.id.length > 300 || reviewIds.has(event.id)
        || typeof event.nodeId !== 'string' || !event.nodeId || !roleSet.has(event.role)
        || !['forgot', 'impression', 'can_do', 'fluent'].includes(event.rating) || !Number.isFinite(Date.parse(event.at))) throw Error('复习反馈记录无效');
      reviewIds.add(event.id);
    }
    const feedback = data.recommendationFeedback || [], feedbackIds = new Set();
    if (!Array.isArray(feedback) || feedback.length > 200) throw Error('推荐反馈记录过多或格式无效');
    for (const item of feedback) {
      if (!isObject(item) || typeof item.id !== 'string' || !item.id || feedbackIds.has(item.id)
        || typeof item.nodeId !== 'string' || !item.nodeId || !roleSet.has(item.role)
        || !['fit','later'].includes(item.choice) || !Number.isFinite(Date.parse(item.at))) throw Error('推荐反馈记录无效');
      feedbackIds.add(item.id);
    }
    if (!isObject(data) || !isObject(data.progress) || !isObject(data.settings)
      || !Array.isArray(data.customNodes) || !isObject(data.nodeMeta) || !isObject(data.stageAssessments)
      || !isObject(data.deliverables) || !Array.isArray(data.activityLog)) {
      throw new Error("学习记录的基础结构不完整");
    }
    if (data.routeMigration != null && (!isObject(data.routeMigration)
      || typeof data.routeMigration.fromVersion !== "string" || typeof data.routeMigration.toVersion !== "string"
      || !Array.isArray(data.routeMigration.mappedIds) || data.routeMigration.mappedIds.length > 100
      || data.routeMigration.mappedIds.some((pair) => !Array.isArray(pair) || pair.length !== 2
        || pair.some((id) => typeof id !== "string" || !id))
      || typeof data.routeMigration.at !== "string" || !Number.isFinite(Date.parse(data.routeMigration.at)))) {
      throw new Error("路线迁移记录无效");
    }
    if (data.routeMigration?.pending != null && (!Array.isArray(data.routeMigration.pending)
      || data.routeMigration.pending.length > 1000 || data.routeMigration.pending.some(item => !isObject(item)
        || typeof item.nodeId !== "string" || typeof item.title !== "string" || typeof item.reason !== "string"))) throw new Error("待验证记录无效");
    if (!roleSet.has(data.selectedRole) || !["today", "graph", "report"].includes(data.view)) {
      throw new Error("学习记录中的岗位或视图无效");
    }
    const settings = data.settings;
    const phaseSet = new Set(["entry", "foundation", "core", "engineering", "career"]);
    if (typeof data.contentVersion !== "string" || !data.contentVersion) {
      throw new Error("路线内容版本无效");
    }
    if (!isObject(settings.weeklyFocus)
      || Object.entries(settings.weeklyFocus).some(([role, id]) => !roleSet.has(role) || typeof id !== "string")) {
      throw new Error("本周重点设置无效");
    }
    if (!isObject(settings.diagnosticResults)) throw new Error("诊断结果数据无效");
    for (const [role, result] of Object.entries(settings.diagnosticResults)) {
      if (!roleSet.has(role) || !isObject(result) || !isObject(result.answers)
        || !Number.isInteger(result.score) || !Number.isInteger(result.total)
        || result.score < 0 || result.total < 1 || result.score > result.total
        || typeof result.band !== "string" || result.band.length > 30
        || typeof result.takenAt !== "string" || !Number.isFinite(Date.parse(result.takenAt))
        || Object.entries(result.answers).some(([id, answer]) => !id || !Number.isInteger(answer) || answer < 0 || answer > 10)) {
        throw new Error("诊断结果数据无效");
      }
    }
    if (!["vue", "react"].includes(settings.frontendFramework)
      || !["low", "normal", "high"].includes(settings.energy)
      || !["auto", "standard", "high"].includes(settings.contrastMode)
      || ![30, 60, 120].includes(Number(settings.sessionMinutes))) {
      throw new Error("推荐偏好设置无效");
    }
    if (!["job", "transition", "explore"].includes(settings.learningGoal)
      || ![12, 24, 36, 52].includes(Number(settings.targetWeeks))
      || settings.diagnosticCompletedAt != null
        && (typeof settings.diagnosticCompletedAt !== "string"
          || !Number.isFinite(Date.parse(settings.diagnosticCompletedAt)))) {
      throw new Error("起点诊断设置无效");
    }
    if (["vue", "react"].includes(settings.weeklyFocus.frontend)
      && settings.weeklyFocus.frontend !== settings.frontendFramework) {
      throw new Error("本周重点与前端框架主线不一致");
    }
    if (![1, 2].includes(Number(settings.dailyLimit))
      || ![3, 4, 5, 6, 7].includes(Number(settings.studyDaysPerWeek))
      || !Array.isArray(settings.reviewIntervals)
      || !settings.reviewIntervals.length
      || settings.reviewIntervals.length > 12
      || settings.reviewIntervals.some((item) => !Number.isInteger(Number(item)) || Number(item) < 1 || Number(item) > 365)) {
      throw new Error("复习或学习计划设置无效");
    }
    if (data.customNodes.length > 500) throw new Error("自定义知识点超过 500 个，无法安全载入");
    if (data.activityLog.length > 200) throw new Error("学习历史记录过多");
    for (const event of data.activityLog) {
      if (!isObject(event) || typeof event.nodeId !== "string" || !event.nodeId
        || !roleSet.has(event.role) || !["start", "step", "verify", "master", "reset", "review"].includes(event.type)
        || typeof event.at !== "string" || !Number.isFinite(Date.parse(event.at))) {
        throw new Error("学习历史记录无效");
      }
    }

    for (const [role, assessments] of Object.entries(data.stageAssessments)) {
      if (!roleSet.has(role) || !isObject(assessments)) throw new Error("阶段验收岗位数据无效");
      for (const [phase, assessment] of Object.entries(assessments)) {
        if (!phaseSet.has(phase) || !isObject(assessment)
          || typeof assessment.canExplain !== "boolean"
          || typeof assessment.canDemonstrate !== "boolean"
          || typeof assessment.evidence !== "string" || assessment.evidence.length > 3000
          || assessment.passedAt != null
            && (typeof assessment.passedAt !== "string" || !Number.isFinite(Date.parse(assessment.passedAt)))) {
          throw new Error("阶段验收记录无效");
        }
        if (assessment.acceptedBasis != null && (typeof assessment.acceptedBasis !== "string" || !/^[a-f0-9]{1,16}$/.test(assessment.acceptedBasis))
          || assessment.invalidated != null && typeof assessment.invalidated !== "boolean") throw new Error("阶段验收依据无效");
      }
    }

    for (const [role, items] of Object.entries(data.deliverables)) {
      if (!roleSet.has(role) || !isObject(items)) throw new Error("求职交付物岗位数据无效");
      if (Object.keys(items).length > 100) throw new Error("求职交付物数量过多");
      for (const [id, item] of Object.entries(items)) {
        if (!id || id.length > 100 || !isObject(item)
          || typeof item.done !== "boolean"
          || typeof item.note !== "string" || item.note.length > 3000
          || item.updatedAt != null
            && (typeof item.updatedAt !== "string" || !Number.isFinite(Date.parse(item.updatedAt)))) {
          throw new Error("求职交付物记录无效");
        }
      }
    }

    for (const node of data.customNodes) {
      if (!isObject(node) || typeof node.id !== "string" || !node.id
        || typeof node.title !== "string" || !node.title.trim() || node.title.length > 100) {
        throw new Error("自定义知识点名称或 ID 无效");
      }
      if (!Array.isArray(node.roles) || !node.roles.length || node.roles.some((role) => !roleSet.has(role))
        || !importanceSet.has(node.importance) || !stageSet.has(node.stage)) {
        throw new Error(`知识点“${node.title}”的岗位或层级无效`);
      }
      if (node.phase != null && !["entry", "foundation", "core", "engineering", "career"].includes(node.phase)) {
        throw new Error(`知识点“${node.title}”的五阶段归属无效`);
      }
      if (!Number.isFinite(Number(node.minutes)) || Number(node.minutes) < 15 || Number(node.minutes) > 20000) {
        throw new Error(`知识点“${node.title}”的预计时长无效`);
      }
      for (const key of ["required", "recommended", "anyOf"]) {
        const dependencies = node[key] || [];
        if (!Array.isArray(dependencies) || dependencies.length > 500 || dependencies.some((id) => typeof id !== "string")) {
          throw new Error(`知识点“${node.title}”的依赖数据无效`);
        }
      }
      if (node.criteria != null && (!Array.isArray(node.criteria)
        || node.criteria.length > 20 || node.criteria.some((item) => typeof item !== "string"
          && (!isObject(item) || typeof item.id !== "string" || typeof item.title !== "string" || !item.title.trim())))) {
        throw new Error(`知识点“${node.title}”的完成标准无效`);
      }
      if (node.subtasks != null && (!Array.isArray(node.subtasks) || node.subtasks.length > 30
        || node.subtasks.some((item) => typeof item === "string"
          ? !item.trim() || item.length > 500
          : !isObject(item) || typeof item.title !== "string" || !item.title.trim() || item.title.length > 500
            || !["understand", "practice", "artifact"].includes(item.type)))) {
        throw new Error(`知识点“${node.title}”的三级学习任务无效`);
      }
      for (const key of ["subtasks", "criteria"]) {
        const ids = (node[key] || []).filter(isObject).map(item => item.id).filter(id => id != null);
        if (ids.some(id => typeof id !== "string" || !id || id.length > 160) || new Set(ids).size !== ids.length) throw new Error("自定义任务身份无效");
      }
    }

    const nodeMap = new Map([...presetNodes, ...data.customNodes].map((node) => [node.id, node]));
    for (const [role, id] of Object.entries(settings.weeklyFocus)) {
      const node = nodeMap.get(id);
      if (!node || !node.roles.includes(role)) {
        throw new Error(`本周重点“${id}”不属于对应岗位`);
      }
    }

    for (const [id, progress] of Object.entries(data.progress)) {
      if (!isObject(progress) || !statusSet.has(progress.status || "not_started")) {
        throw new Error(`知识点 ${id} 的学习状态无效`);
      }
      for (const key of ["subtaskDone", "criteriaDone"]) {
        if (progress[key] != null && (!Array.isArray(progress[key]) || progress[key].length > 200
          || progress[key].some(value => typeof value !== "string" && !Number.isInteger(value)))) {
          throw new Error(`知识点 ${id} 的进度明细无效`);
        }
      }
      if (progress.contentSnapshot != null) validateContent(progress.contentSnapshot);
      if (progress.needsRevalidation != null && typeof progress.needsRevalidation !== "boolean") throw new Error("重新验证标记无效");
      for (const key of ["masteredAt", "revokedAt", "nextReviewAt"]) {
        if (progress[key] != null && (typeof progress[key] !== "string" || !Number.isFinite(Date.parse(progress[key])))) throw new Error("学习时间记录无效");
      }
      if (progress.masteredContent != null && (typeof progress.masteredContent !== "string" || !/^[a-f0-9]{1,16}$/.test(progress.masteredContent))) throw new Error("掌握内容依据无效");
      if (progress.masteryHistory != null && (!Array.isArray(progress.masteryHistory) || progress.masteryHistory.length > 30
        || progress.masteryHistory.some(item => !isObject(item) || typeof item.at !== "string" || !Number.isFinite(Date.parse(item.at))))) throw new Error("历史掌握记录无效");
      if (progress.legacyCompletion != null) {
        const legacy = progress.legacyCompletion;
        if (!isObject(legacy) || typeof legacy.sourceVersion !== "string" || !Array.isArray(legacy.steps) || !Array.isArray(legacy.criteria)
          || legacy.steps.length > 200 || legacy.criteria.length > 200) throw new Error("历史成果归档无效");
        if (legacy.content != null) validateContent(legacy.content, true);
      }
    }

    for (const [id, metadata] of Object.entries(data.nodeMeta)) {
      if (!isObject(metadata) || metadata.resources != null && !Array.isArray(metadata.resources)) {
        throw new Error(`知识点 ${id} 的资源数据无效`);
      }
      if (metadata.evidenceNote != null
        && (typeof metadata.evidenceNote !== "string" || metadata.evidenceNote.length > 5000)) {
        throw new Error(`知识点 ${id} 的成果证据无效`);
      }
      if (metadata.reviewQuestions != null
        && (!Array.isArray(metadata.reviewQuestions) || metadata.reviewQuestions.length > 12
          || metadata.reviewQuestions.some((item) => typeof item !== "string" || !item.trim() || item.length > 500))) {
        throw new Error(`知识点 ${id} 的复习问题无效`);
      }
      if (metadata.reflection != null) {
        const reflectionKeys = ["problem", "cause", "solution", "nextCheck", "uncertain"];
        if (!isObject(metadata.reflection)
          || Object.keys(metadata.reflection).some((key) => !reflectionKeys.includes(key))
          || reflectionKeys.some((key) => metadata.reflection[key] != null
            && (typeof metadata.reflection[key] !== "string" || metadata.reflection[key].length > 1200))) {
          throw new Error(`知识点 ${id} 的错误复盘记录无效`);
        }
      }
      if (metadata.snoozedUntil != null
        && (typeof metadata.snoozedUntil !== "string" || !Number.isFinite(Date.parse(metadata.snoozedUntil)))) {
        throw new Error(`知识点 ${id} 的搁置时间无效`);
      }
      if ((metadata.resources || []).length > 100) throw new Error(`知识点 ${id} 的资源数量过多`);
      for (const resource of metadata.resources || []) {
        if (!isObject(resource) || typeof resource.url !== "string" || resource.url.length > 2048) {
          throw new Error(`知识点 ${id} 含有无效资源链接`);
        }
        let parsed;
        try {
          parsed = new URL(resource.url);
        } catch {
          throw new Error(`知识点 ${id} 含有无效资源链接`);
        }
        if (!["http:", "https:"].includes(parsed.protocol)) {
          throw new Error(`知识点 ${id} 含有不安全资源链接`);
        }
      }
    }
    validateGraph([...presetNodes, ...data.customNodes]);
    return true;
  }

  function loadState() {
    let raw = '';
    try {
      raw = readRaw();
      readDenied = false;
      if (!raw) { protectedRaw = null; return { state: defaultState(), warning: "", recoveryRaw: "" }; }
      const parsed = JSON.parse(raw);
      if (!isObject(parsed)) throw new Error("本地记录不是有效的数据对象");
      if (Number(parsed.schemaVersion || 1) > schemaVersion) throw Error('记录来自更新版本，请使用兼容版本恢复');
      const state = migrateState(parsed);
      validateStateShape(state);
      protectedRaw = null;
      return { state, warning: "", recoveryRaw: "" };
    } catch (error) {
      protectedRaw = raw || null;
      readDenied = !raw;
      return {
        state: defaultState(),
        warning: error.message || "本地记录格式异常",
        recoveryRaw: raw,
      };
    }
  }

  function saveState(state, { recover = false } = {}) {
    validateStateShape(state);
    if (readDenied) throw Error('本地存储不可读，请重试读取或导出当前快照');
    if (protectedRaw !== null) {
      if (!recover) throw Error('恢复保护：请先下载异常原文，并明确恢复或重置');
      // 归档写入失败会中止，原记录保持不变；成功归档后才允许替换。
      resolveStorage().setItem(`${storageKey}-recovery`, protectedRaw);
    }
    resolveStorage().setItem(storageKey, JSON.stringify(state));
    protectedRaw = null;
  }

  function validateBackup(data) {
    if (!isObject(data)) throw new Error("这不是有效的备份文件");
    const version = Number(data?.schemaVersion || 1);
    if (!Number.isInteger(version) || version < 1 || version > schemaVersion) {
      throw new Error("这不是有效的备份文件");
    }
    const migrated = migrateState(data);
    validateStateShape(migrated);
    return migrated;
  }

  function previewMerge(current, incoming, choices = {}) {
    const local = validateBackup(current), imported = validateBackup(incoming);
    const preview = buildMerge(local, imported, { presetNodes, criteriaMap, subtaskMap, careerDeliverables, phaseNames }, choices);
    validateStateShape(preview.state);
    return preview;
  }

  function mergeBackup(current, incoming, choices = {}) {
    const preview = previewMerge(current, incoming, choices);
    if (preview.unresolved.length) throw new Error(`还有 ${preview.unresolved.length} 项合并冲突需要明确选择`);
    const merged = preview.state;
    const learning = createLearningEngine({ getState: () => merged, presetNodes, criteriaMap, subtaskMap,
      careerDeliverables, phaseForNode, importanceRank, stageRank, phaseRank });
    for (const [id, progress] of Object.entries(merged.progress)) {
      if (progress.status === "mastered" && !learning.isMastered(id)) progress.needsRevalidation = true;
    }
    merged.updatedAt = new Date().toISOString();
    validateStateShape(merged);
    return merged;
  }

  return {
    defaultState,
    readRaw,
    recoveryArchive,
    parseReviewIntervals,
    migrateState,
    validateStateShape,
    loadState,
    saveState,
    validateBackup,
    mergeBackup,
    previewMerge,
  };
}
