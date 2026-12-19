import assert from "node:assert/strict";
import {
  SCHEMA_VERSION,
  CONTENT_VERSION,
  STORAGE_KEY,
  NODE_ID_ALIASES,
  routeChangelog,
  nodeReleaseNotes,
  roles,
  stageNames,
  importanceNames,
  learningTaskTypeNames,
  importanceRank,
  stageRank,
  phaseNames,
  phaseBoundaries,
  careerDeliverables,
  phaseRank,
  phaseForNode,
  presetNodes,
  criteriaMap,
  subtaskMap,
} from "../src/data/roadmaps.js";
import { createLearningEngine } from "../src/core/learning-engine.js";
import { validateGraph } from "../src/core/graph-validation.js";
import { createReviewEngine, buildReviewCard } from "../src/core/review-engine.js";
import { parseLearningOutline, resolveDependencyIds, initializeImportDraft, prepareImportNodes } from "../src/core/import-parser.js";
import { createRoadmapViewModel } from "../src/core/roadmap-view-model.js";
import { buildReportViewModel, forecastRange, remainingMinutes } from "../src/core/report-view-model.js";
import { buildPortfolioMarkdown, portfolioFilename } from "../src/core/portfolio-export.js";
import { questionsForRole, gradeDiagnostic, buildWeeklyPlan, estimateCompletion } from "../src/core/diagnostic-planner.js";
import { createStorageService } from "../src/services/storage.js";
import { dependencyPath, layoutRoadmap } from "../src/graph-layout.js";
import { findDirectionalNode } from "../src/core/graph-navigation.js";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function createService(storage = memoryStorage()) {
  return createStorageService({
    schemaVersion: SCHEMA_VERSION,
    contentVersion: CONTENT_VERSION,
    storageKey: STORAGE_KEY,
    roles,
    importanceNames,
    stageNames,
    presetNodes,
    nodeIdAliases: NODE_ID_ALIASES,
    validateGraph,
    storage,
  });
}

// 场景准备也经过学习公共操作，避免 status 字段单独代表有效资格。
function completeNode(engine, id) {
  if (engine.isMastered(id)) return;
  const node = engine.byId(id);
  for (const prerequisite of node.required || []) completeNode(engine, prerequisite);
  const alternatives = engine.visibleAnyOf(node);
  if (alternatives.length && !alternatives.some(engine.isMastered)) completeNode(engine, alternatives[0]);
  for (const item of engine.subtasksFor(node)) engine.setSubtask(id, item.id, true);
  for (const item of engine.criteriaEntriesFor(node)) engine.setCriterion(id, item.id, true);
  engine.setEvidence(id, '已经独立验证实际成果并保存完整仓库与演示记录');
  engine.setStatus(id, 'mastered');
}
function testEngine(state) {
  return createLearningEngine({getState: () => state, presetNodes, criteriaMap, subtaskMap,
    importanceRank, stageRank, phaseForNode, phaseRank, careerDeliverables});
}

validateGraph(presetNodes);
const coreNodes = presetNodes.filter((node) => node.importance === "core");
coreNodes.forEach((node) => {
  assert.equal(Array.isArray(criteriaMap[node.id]) && criteriaMap[node.id].length >= 2, true, `${node.title}缺少专属掌握标准`);
  assert.equal(Array.isArray(subtaskMap[node.id]) && subtaskMap[node.id].length >= 3, true, `${node.title}缺少专属学习步骤`);
});
assert.equal(Object.keys(criteriaMap).length >= coreNodes.length, true);
assert.equal(Object.keys(subtaskMap).length >= coreNodes.length, true);
const expectedRoleCounts = { backend: 39, frontend: 35, testing: 31, devops: 33 };
Object.entries(expectedRoleCounts).forEach(([role, expected]) => {
  const nodes = presetNodes.filter((node) => node.roles.includes(role));
  assert.equal(nodes.length, expected, `${roles[role]}节点数量异常`);
  assert.equal(nodes.some((node) => node.importance === "optional"), true, `${roles[role]}缺少拓展节点`);
  assert.equal(nodes.filter((node) => node.stage === "project").length >= 3, true, `${roles[role]}项目阶段过少`);
});
assert.throws(
  () => validateGraph([
    { id: "a", title: "A", required: ["b"] },
    { id: "b", title: "B", required: ["a"] },
  ]),
  /循环依赖/,
);

const service = createService();
const state = service.defaultState();
assert.equal(state.contentVersion, CONTENT_VERSION);
const legacyState = service.defaultState();
legacyState.schemaVersion = 3;
delete legacyState.contentVersion;
delete legacyState.settings.weeklyFocus;
const migratedLegacy = service.migrateState(legacyState);
assert.equal(migratedLegacy.contentVersion, CONTENT_VERSION);
assert.deepEqual(migratedLegacy.settings.weeklyFocus, {});
assert.equal(migratedLegacy.settings.contrastMode, "auto");
assert.equal(routeChangelog[0].version, "2026.10.3");
assert.equal(Object.keys(nodeReleaseNotes).length >= 6, true);
const renamedNodeState = service.defaultState();
renamedNodeState.contentVersion = "2026.08-legacy";
renamedNodeState.progress.git = { status: "mastered", subtaskDone: ["legacy-step"], criteriaDone: [0] };
renamedNodeState.nodeMeta.git = { evidenceNote: "旧版 Git 节点成果记录" };
renamedNodeState.settings.weeklyFocus.backend = "git";
renamedNodeState.activityLog.push({ nodeId: "git", role: "backend", type: "master", at: "2026-09-20T08:00:00.000Z" });
renamedNodeState.customNodes.push({
  id: "custom-migration-test", title: "迁移依赖验证", roles: ["backend"], importance: "support",
  stage: "advanced", phase: "engineering", minutes: 60, required: ["git"], recommended: [], anyOf: [],
});
const migratedNodeState = service.migrateState(renamedNodeState);
assert.equal(migratedNodeState.progress["git-basic"].status, "mastered");
assert.equal(migratedNodeState.progress.git, undefined);
assert.equal(migratedNodeState.nodeMeta["git-basic"].evidenceNote, "旧版 Git 节点成果记录");
assert.equal(migratedNodeState.settings.weeklyFocus.backend, "git-basic");
assert.equal(migratedNodeState.activityLog[0].nodeId, "git-basic");
assert.deepEqual(migratedNodeState.customNodes[0].required, ["git-basic"]);
assert.deepEqual(migratedNodeState.routeMigration.mappedIds, [["git", "git-basic"]]);
service.validateStateShape(migratedNodeState);
const invalidContrast = service.defaultState();
invalidContrast.settings.contrastMode = "neon";
assert.throws(() => service.validateStateShape(invalidContrast), /推荐偏好设置无效/);
const staleFrontendFocus = service.defaultState();
staleFrontendFocus.settings.frontendFramework = "react";
staleFrontendFocus.settings.weeklyFocus.frontend = "vue";
assert.deepEqual(service.migrateState(staleFrontendFocus).settings.weeklyFocus, {});
state.selectedRole = "frontend";
state.settings.frontendFramework = "vue";
const engine = createLearningEngine({
  getState: () => state,
  presetNodes,
  criteriaMap,
  subtaskMap,
  importanceRank,
  stageRank,
  phaseForNode,
  phaseRank,
});

const backendState = service.defaultState();
const backendEngine = createLearningEngine({
  getState: () => backendState,
  presetNodes,
  criteriaMap,
  subtaskMap,
  importanceRank,
  stageRank,
  phaseForNode,
  phaseRank,
  careerDeliverables,
});
const smallApp = backendEngine.byId("backend-java-sql-project");
const backendProject = backendEngine.byId("backend-project");
const backendDelivery = backendEngine.byId("backend-project-delivery");
assert.equal(backendEngine.phaseProgress("core").total, 10);
assert.equal(backendEngine.phaseProgress("engineering").total, 12);
assert.equal(smallApp.requiresEvidence, true);
assert.equal(backendEngine.byId("redis").importance, "optional");
assert.equal(backendEngine.byId("message-queue").importance, "optional");
assert.equal(backendEngine.byId("api-contract").importance, "core");
assert.equal(backendEngine.byId("persistence").required.includes("db-index-tx"), true);
assert.equal(backendProject.required.includes("backend-project-design"), true);
assert.equal(backendDelivery.required.includes("backend-project"), true);
assert.equal(backendProject.required.includes("backend-project-delivery"), false);
assert.equal(backendEngine.subtasksFor(backendEngine.byId("java-basic")).length, 4);
assert.equal(backendEngine.subtasksFor(backendEngine.byId("springboot")).length, 4);
backendState.progress[smallApp.id] = {
  status: "learning",
  subtaskDone: backendEngine.subtasksFor(smallApp).map((step) => step.id),
  criteriaDone: backendEngine.criteriaEntriesFor(smallApp).map(item => item.id),
};
assert.equal(backendEngine.canMaster(smallApp), false);
(smallApp.required || []).forEach(id => completeNode(backendEngine, id));
backendState.nodeMeta[smallApp.id] = { evidenceNote: "仓库内包含源码、建表脚本和三类验证记录" };
assert.equal(backendEngine.canMaster(smallApp), true);
const oldBackendState = service.defaultState();
const coreBackendNodes = presetNodes.filter((node) => node.roles.includes("backend")
  && phaseForNode(node) === "core" && node.id !== smallApp.id);
coreBackendNodes.forEach((node) => { oldBackendState.progress[node.id] = { status: "mastered" }; });
oldBackendState.stageAssessments.backend = { core: {
  canExplain: true, canDemonstrate: true, evidence: "旧版已通过核心技术阶段的学习与验收。",
  passedAt: new Date().toISOString(),
} };
const migratedBackendState = service.migrateState({ ...oldBackendState, contentVersion: "2026.09-accessibility-v13" });
const migratedBackendEngine = createLearningEngine({
  getState: () => migratedBackendState, presetNodes, criteriaMap, subtaskMap,
  importanceRank, stageRank, phaseForNode, phaseRank, careerDeliverables,
});
assert.equal(migratedBackendState.progress["java-basic"].status, "mastered");
assert.equal(migratedBackendEngine.phaseProgress("core").complete, false);
assert.equal(migratedBackendEngine.isPhaseAccepted("core"), false);

assert.equal(engine.roleNodes().some((node) => node.id === "vue"), true);
assert.equal(engine.roleNodes().some((node) => node.id === "react"), false);
assert.equal(engine.currentStage(), "foundation");
assert.deepEqual(Object.keys(learningTaskTypeNames), ["understand", "practice", "artifact"]);
const htmlTaskTypes = engine.subtasksFor(engine.byId("html")).map((step) => step.type);
assert.equal(htmlTaskTypes[0], "understand");
assert.equal(htmlTaskTypes.at(-1), "artifact");
assert.equal(htmlTaskTypes.includes("practice"), true);
assert.equal(engine.learningStructure(engine.byId("html")).every((group) => group.total >= 1), true);
const explicitTasks = engine.subtasksFor({ id: "typed", title: "分型任务", minutes: 90, subtasks: [
  { title: "解释概念", type: "understand" },
  { title: "完成练习", type: "practice" },
  { title: "提交成果", type: "artifact" },
] });
assert.deepEqual(explicitTasks.map((step) => step.type), ["understand", "practice", "artifact"]);
assert.equal(engine.stageProgress("foundation").total, 4);
assert.equal(engine.stageProgress("foundation").complete, false);
assert.equal(Object.keys(phaseNames).length, 5);
Object.keys(roles).forEach((role) => Object.keys(phaseNames).forEach((phase) => {
  assert.equal(Array.isArray(phaseBoundaries[role][phase]) && phaseBoundaries[role][phase].length >= 2, true);
}));
Object.keys(roles).forEach((role) => {
  assert.equal(careerDeliverables[role].length >= 8, true, `${roles[role]}求职交付物不足`);
  assert.equal(new Set(careerDeliverables[role].map((item) => item.id)).size, careerDeliverables[role].length);
});
assert.equal(phaseForNode(engine.byId("computer-thinking")), "entry");
assert.equal(phaseForNode(engine.byId("web-design-basics")), "foundation");
assert.equal(phaseForNode(engine.byId("frontend-engineering")), "engineering");
assert.equal(phaseForNode(engine.byId("frontend-project")), "career");
assert.equal(engine.currentPhase(), "entry");
assert.equal(engine.phaseProgress("entry").total, 3);
const acceptanceState = service.defaultState();
acceptanceState.selectedRole = "frontend";

const acceptanceEngine = createLearningEngine({
  getState: () => acceptanceState,
  presetNodes,
  criteriaMap,
  subtaskMap,
  importanceRank,
  stageRank,
  phaseForNode,
  phaseRank,
  careerDeliverables,
});
acceptanceEngine.roleNodes().filter(node => phaseForNode(node) === "entry").forEach(node => completeNode(acceptanceEngine, node.id));
assert.equal(acceptanceEngine.phaseProgress("entry").complete, true);
assert.equal(acceptanceEngine.currentPhase(), "entry");
acceptanceState.stageAssessments.frontend = {
  entry: {
    canExplain: true,
    canDemonstrate: true,
    evidence: "已经用 Git 管理练习，并解释了一次网页请求的完整路径。",
    passedAt: new Date().toISOString(),
  },
};
acceptanceEngine.submitPhaseAssessment("entry", acceptanceState.stageAssessments.frontend.entry);
assert.equal(acceptanceEngine.isPhaseAccepted("entry"), true);
assert.equal(acceptanceEngine.currentPhase(), "foundation");
acceptanceEngine.setStatus("git-basic", "not_started");
assert.equal(acceptanceEngine.isPhaseAccepted("entry"), false);
assert.equal(acceptanceEngine.currentPhase(), "entry");
completeNode(acceptanceEngine, "git-basic");
acceptanceState.progress["git-basic"].masteredAt = new Date(Date.now() + 1_000).toISOString();
assert.equal(acceptanceEngine.phaseProgress("entry").complete, true);
assert.equal(acceptanceEngine.isPhaseAccepted("entry"), false);
const careerState = service.defaultState();
careerState.selectedRole = "frontend";
const careerEngine = createLearningEngine({
  getState: () => careerState,
  presetNodes,
  criteriaMap,
  subtaskMap,
  importanceRank,
  stageRank,
  phaseForNode,
  phaseRank,
  careerDeliverables,
});
careerEngine.roleNodes().filter((node) => phaseForNode(node) === "career" && node.importance !== "optional")
  .forEach((node) => completeNode(careerEngine, node.id));
careerState.stageAssessments.frontend = { career: {
  canExplain: true,
  canDemonstrate: true,
  evidence: "完成了可访问的前端作品，并整理了完整项目和求职材料。",
  passedAt: new Date(Date.now() - 10_000).toISOString(),
} };
assert.equal(careerEngine.phaseProgress("career").complete, true);
assert.equal(careerEngine.isPhaseAccepted("career"), false);
careerState.deliverables.frontend = Object.fromEntries(careerDeliverables.frontend.map((item) => [item.id, {
  done: true,
  note: `已完成并验证：${item.title}`,
  updatedAt: new Date().toISOString(),
}]));
assert.equal(careerEngine.deliverableProgress().complete, true);
assert.equal(careerEngine.isPhaseAccepted("career"), false);
careerEngine.submitPhaseAssessment("career", careerState.stageAssessments.frontend.career);
assert.equal(careerEngine.isPhaseAccepted("career"), true);
completeNode(engine, "computer-thinking");
assert.equal(engine.stageProgress("foundation").percent > 0, true);
assert.equal(engine.phaseProgress("entry").percent > 0, true);
assert.equal(engine.eligibleNodes().some((node) => node.id === "html"), true);
state.nodeMeta.html = { snoozedUntil: new Date(Date.now() + 86_400_000).toISOString() };
assert.equal(engine.eligibleNodes().some((node) => node.id === "html"), false);
delete state.nodeMeta.html;
const htmlScore = engine.recommendationScore(engine.byId("html"));
const scoreNow = Date.parse("2026-09-21T08:00:00Z");
const baseBreakdown = engine.recommendationBreakdown(engine.byId("html"), scoreNow);
assert.equal(baseBreakdown.priority, Math.round(100 - baseBreakdown.score));
assert.equal(baseBreakdown.factors.some((factor) => factor.key === "fatigue"), true);
state.activityLog.push(
  { nodeId: "css-layout", role: "frontend", type: "step", at: new Date(scoreNow - 86_400_000).toISOString() },
  { nodeId: "html", role: "frontend", type: "step", at: new Date(scoreNow - 2 * 86_400_000).toISOString() },
);
const historyBreakdown = engine.recommendationBreakdown(engine.byId("html"), scoreNow);
assert.equal(historyBreakdown.factors.find((factor) => factor.key === "history").points, 8);
assert.equal(historyBreakdown.factors.find((factor) => factor.key === "fatigue").points, -6);
state.settings.weeklyFocus.frontend = "frontend-project";
assert.equal(engine.isFocusPrerequisite(engine.byId("html")), true);
assert.equal(engine.recommendationScore(engine.byId("html")) < htmlScore, true);
assert.equal(engine.isUnlocked(engine.byId("frontend-engineering")), false);
completeNode(engine, "git-basic");
completeNode(engine, "typescript");
completeNode(engine, "vue");
completeNode(engine, "package-manager");
assert.equal(engine.isUnlocked(engine.byId("frontend-engineering")), true);
const frontendProject = engine.byId("frontend-project");
state.progress[frontendProject.id] = {
  status: "learning",
  subtaskDone: engine.subtasksFor(frontendProject).map((step) => step.id),
  criteriaDone: engine.criteriaEntriesFor(frontendProject).map(item => item.id),
};
assert.equal(engine.canMaster(frontendProject), false);
(frontendProject.required || []).forEach(id => completeNode(engine, id));
state.nodeMeta[frontendProject.id] = { evidenceNote: "完成了可部署的前端项目，并记录了测试和验收结果。" };
assert.equal(engine.canMaster(frontendProject), true);

assert.deepEqual(service.parseReviewIntervals("14, 3，3 1, 999"), [1, 3, 14]);
const unsafe = service.defaultState();
unsafe.nodeMeta.javascript = { resources: [{ url: "javascript:alert(1)" }] };
assert.throws(() => service.validateStateShape(unsafe), /不安全资源链接/);
const invalidEvidence = service.defaultState();
invalidEvidence.nodeMeta.html = { evidenceNote: "x".repeat(5001) };
assert.throws(() => service.validateStateShape(invalidEvidence), /成果证据无效/);
const reflectionState = service.defaultState();
reflectionState.nodeMeta.html = { reflection: { problem: "页面事件没有触发", cause: "监听器绑定到了错误元素", solution: "用开发者工具确认事件目标" } };
assert.equal(service.validateStateShape(reflectionState), true);
const invalidReflection = service.defaultState();
invalidReflection.nodeMeta.html = { reflection: { problem: "x".repeat(1201) } };
assert.throws(() => service.validateStateShape(invalidReflection), /错误复盘记录无效/);
const invalidReviewQuestions = service.defaultState();
invalidReviewQuestions.nodeMeta.html = { reviewQuestions: [""] };
assert.throws(() => service.validateStateShape(invalidReviewQuestions), /复习问题无效/);
const invalidFocus = service.defaultState();
invalidFocus.settings.weeklyFocus.backend = "missing-node";
assert.throws(() => service.validateStateShape(invalidFocus), /不属于对应岗位/);
const invalidDeliverable = service.defaultState();
invalidDeliverable.deliverables.backend = { project: { done: true, note: 42 } };
assert.throws(() => service.validateStateShape(invalidDeliverable), /交付物记录无效/);
const invalidDiagnostic = service.defaultState();
invalidDiagnostic.settings.diagnosticResults.backend = { answers: {}, score: 6, total: 5, band: "异常", takenAt: new Date().toISOString() };
assert.throws(() => service.validateStateShape(invalidDiagnostic), /诊断结果数据无效/);
const invalidActivity = service.defaultState();
invalidActivity.activityLog.push({ nodeId: "html", role: "frontend", type: "unknown", at: new Date().toISOString() });
assert.throws(() => service.validateStateShape(invalidActivity), /学习历史记录无效/);
const invalidTypedTasks = service.defaultState();
invalidTypedTasks.customNodes.push({
  id: "custom-invalid-task",
  title: "错误分型任务",
  roles: ["backend"],
  importance: "support",
  stage: "advanced",
  minutes: 90,
  required: [],
  recommended: [],
  anyOf: [],
  subtasks: [{ title: "未知任务", type: "unknown" }],
});
assert.throws(() => service.validateStateShape(invalidTypedTasks), /三级学习任务无效/);

const backendQuestions = questionsForRole("backend");
assert.equal(backendQuestions.length, 5);
assert.equal(questionsForRole("devops").some((question) => question.nodeId === "linux-basic"), true);
const diagnosticAnswers = Object.fromEntries(backendQuestions.map((question) => [question.id, question.answer]));
const diagnosticGrade = gradeDiagnostic(backendQuestions, diagnosticAnswers);
assert.equal(diagnosticGrade.score, 5);
assert.equal(diagnosticGrade.band, "基础较稳");
assert.equal(diagnosticGrade.passedNodeIds.includes("git-basic"), true);
const partialGrade = gradeDiagnostic(backendQuestions, { files: 0 });
assert.equal(partialGrade.answered, 1);
assert.equal(partialGrade.missedNodeIds.length >= 4, true);
const weeklyNodes = [
  { id: "one", title: "任务一", importance: "core", minutes: 90, stage: "entry" },
  { id: "two", title: "任务二", importance: "support", minutes: 60, stage: "foundation" },
];
const weeklyPlan = buildWeeklyPlan({
  nodes: weeklyNodes,
  isMastered: () => false,
  isUnlocked: (node) => node.id === "one",
  nodeProgressRatio: () => 0,
  sessionMinutes: 60,
  studyDaysPerWeek: 3,
});
assert.deepEqual(weeklyPlan.map((item) => item.nodeId), ["one", "one", "two"]);
assert.deepEqual(weeklyPlan.map((item) => item.minutes), [60, 30, 60]);
const completion = estimateCompletion(300, { sessionMinutes: 60, studyDaysPerWeek: 5, targetWeeks: 2 }, new Date("2026-01-01T00:00:00Z"));
assert.equal(completion.optimisticWeeks, 1);
assert.equal(completion.conservativeWeeks, 2);
assert.equal(completion.fitsTarget, true);

const local = service.defaultState();
const localEngine = testEngine(local); completeNode(localEngine, "computer-thinking");
localEngine.setSubtask("html", localEngine.subtasksFor(localEngine.byId("html"))[0].id, true);
localEngine.setCriterion("html", localEngine.criteriaEntriesFor(localEngine.byId("html"))[0].id, true);
const incoming = service.defaultState();
const incomingEngine = testEngine(incoming); completeNode(incomingEngine, "computer-thinking");
incomingEngine.setSubtask("html", incomingEngine.subtasksFor(incomingEngine.byId("html"))[1].id, true);
incomingEngine.setCriterion("html", incomingEngine.criteriaEntriesFor(incomingEngine.byId("html"))[1].id, true);
incoming.stageAssessments.frontend = {
  entry: {
    canExplain: true,
    canDemonstrate: true,
    evidence: "完成了足够清晰的入门阶段验收证据记录。",
    passedAt: new Date().toISOString(),
  },
};
incoming.deliverables.frontend = { "working-project": {
  done: true,
  note: "已完成可访问的前端作品并保留验证地址。",
  updatedAt: new Date().toISOString(),
} };
incoming.activityLog.push({ nodeId: "html", role: "frontend", type: "step", at: new Date().toISOString() });
const merged = service.mergeBackup(local, incoming);
assert.equal(merged.progress.html.status, "learning");
assert.deepEqual(merged.progress.html.subtaskDone.sort(), localEngine.subtasksFor(localEngine.byId("html")).slice(0,2).map(item => item.id).sort());
assert.deepEqual(merged.progress.html.criteriaDone.sort(), localEngine.criteriaEntriesFor(localEngine.byId("html")).map(item => item.id).sort());
assert.equal(Boolean(merged.stageAssessments.frontend.entry.passedAt), true);
assert.equal(merged.deliverables.frontend["working-project"].done, true);
assert.equal(merged.activityLog.filter(item => item.nodeId === "html" && item.type === "step").length >= 1, true);

const invalidStorage = memoryStorage({ [STORAGE_KEY]: "not json" });
const recovered = createService(invalidStorage).loadState();
assert.match(recovered.warning, /JSON|Unexpected token|位置/);
assert.equal(recovered.recoveryRaw, "not json");
assert.equal(recovered.state.schemaVersion, SCHEMA_VERSION);

const outline = parseLearningOutline({
  text: "Git -> 自定义专题 -> 项目验收",
  role: "frontend",
  nodes: presetNodes,
  idPrefix: "custom-test",
});
assert.equal(outline[0].id, "git-basic");
assert.deepEqual(outline[1].required, ["git-basic"]);
assert.deepEqual(outline[2].required, ["custom-test-1"]);
const structuredOutline = parseLearningOutline({
  text: [
    "通用基础：命令行导航专题、版本协作专题",
    "核心技能：领域模型专题、事务实践专题",
    "辅助了解：编译链认知专题",
    "拓展选学：语言设计探索专题",
    "项目实战：个人服务交付",
    "领域模型专题 → 个人服务交付",
  ].join("\n"),
  role: "backend",
  nodes: presetNodes,
  idPrefix: "structured",
});
const structuredByTitle = new Map(structuredOutline.map((item) => [item.title, item]));
assert.equal(structuredByTitle.get("命令行导航专题").stage, "foundation");
assert.equal(structuredByTitle.get("命令行导航专题").phase, "foundation");
assert.equal(structuredByTitle.get("领域模型专题").importance, "core");
assert.equal(structuredByTitle.get("编译链认知专题").importance, "support");
assert.equal(structuredByTitle.get("语言设计探索专题").importance, "optional");
assert.equal(structuredByTitle.get("个人服务交付").stage, "project");
assert.equal(structuredByTitle.get("个人服务交付").phase, "career");
assert.deepEqual(
  structuredByTitle.get("个人服务交付").required,
  [structuredByTitle.get("领域模型专题").id],
);
assert.deepEqual(structuredByTitle.get("版本协作专题").recommended, []);
const semanticOutline = parseLearningOutline({
  text: "拓展选学：语言设计探索专题\n领域模型专题 → 个人服务交付",
  role: "backend",
  nodes: presetNodes,
  idPrefix: "semantic",
});
const semanticProject = semanticOutline.find((item) => item.title === "个人服务交付");
assert.equal(semanticProject.stage, "project");
assert.equal(semanticProject.phase, "career");
assert.equal(semanticProject.importance, "core");
assert.deepEqual(resolveDependencyIds({
  text: "HTML 语义结构\njavascript\nHTML 语义结构",
  role: "frontend",
  currentId: "custom-test-1",
  nodes: presetNodes,
}), ["html", "javascript"]);
const editableImport = initializeImportDraft(parseLearningOutline({
  text: "Git → 可访问性专项实践",
  role: "frontend",
  nodes: presetNodes,
  idPrefix: "editable",
}), presetNodes);
const editableCandidate = editableImport.find((item) => item.kind === "new");
assert.equal(editableCandidate.dependencyMode, "required");
assert.equal(editableCandidate.dependencyText, "Git 提交与分支");
editableCandidate.title = "无障碍交付实践";
editableCandidate.phase = "career";
editableCandidate.importance = "core";
editableCandidate.minutes = 120;
const preparedImport = prepareImportNodes({ draft: editableImport, nodes: presetNodes, role: "frontend" });
assert.equal(preparedImport[0].title, "无障碍交付实践");
assert.equal(preparedImport[0].stage, "project");
assert.equal(preparedImport[0].minutes, 120);
assert.deepEqual(preparedImport[0].required, ["git-basic"]);
assert.deepEqual(preparedImport[0].subtasks.map((item) => item.type), ["understand", "practice", "artifact"]);
validateGraph([...presetNodes, ...preparedImport]);
const renamedDependencyDraft = initializeImportDraft(parseLearningOutline({
  text: "原始前置专题 → 依赖专题",
  role: "frontend",
  nodes: presetNodes,
  idPrefix: "renamed",
}), presetNodes);
renamedDependencyDraft[0].title = "重命名前置专题";
const renamedDependencyNodes = prepareImportNodes({ draft: renamedDependencyDraft, nodes: presetNodes, role: "frontend" });
assert.deepEqual(renamedDependencyNodes[1].required, [renamedDependencyNodes[0].id]);
assert.throws(() => prepareImportNodes({
  draft: [
    { ...editableCandidate, id: "duplicate-a", title: "重复专题", dependencyMode: "none" },
    { ...editableCandidate, id: "duplicate-b", title: "重复专题", dependencyMode: "none" },
  ],
  nodes: presetNodes,
  role: "frontend",
}), /重复知识点/);
const unselectedDependency = initializeImportDraft(parseLearningOutline({
  text: "候选甲 → 候选乙",
  role: "frontend",
  nodes: presetNodes,
  idPrefix: "unselected",
}), presetNodes);
unselectedDependency[0].selected = false;
assert.throws(() => prepareImportNodes({ draft: unselectedDependency, nodes: presetNodes, role: "frontend" }), /未选择导入/);
const cyclicImportDraft = [
  { kind: "new", id: "cycle-a", title: "循环甲", selected: true, role: "frontend", phase: "core", importance: "core", minutes: 60, dependencyMode: "required", dependencyText: "循环乙" },
  { kind: "new", id: "cycle-b", title: "循环乙", selected: true, role: "frontend", phase: "core", importance: "core", minutes: 60, dependencyMode: "required", dependencyText: "循环甲" },
];
assert.throws(() => validateGraph([...presetNodes, ...prepareImportNodes({ draft: cyclicImportDraft, nodes: presetNodes, role: "frontend" })]), /循环依赖/);

const fixedNow = Date.UTC(2026, 0, 1, 0, 0, 0);
const reviewSettings = { reviewEnabled: true, reviewIntervals: [1, 3, 7] };
const reviewEngine = createReviewEngine({ getSettings: () => reviewSettings, now: () => fixedNow });
assert.equal(reviewEngine.reviewDate(0), new Date(fixedNow + 86_400_000).toISOString());
const remembered = reviewEngine.applyRating({ status: "mastered", reviewLevel: 0 }, "remember");
assert.equal(remembered.progress.reviewLevel, 1);
assert.equal(remembered.progress.nextReviewAt, new Date(fixedNow + 3 * 86_400_000).toISOString());
const impression = reviewEngine.applyRating({ status: "mastered", reviewLevel: 2 }, "impression");
assert.equal(impression.progress.reviewLevel, 1);
assert.equal(impression.progress.nextReviewAt, new Date(fixedNow + 1.5 * 86_400_000).toISOString());
const canDo = reviewEngine.applyRating({ status: "mastered", reviewLevel: 1 }, "can_do");
assert.equal(canDo.progress.reviewLevel, 1);
const fluent = reviewEngine.applyRating({ status: "mastered", reviewLevel: 1 }, "fluent");
assert.equal(fluent.progress.reviewLevel, 2);
const reviewCard = buildReviewCard({
  node: { id: "html", title: "HTML 语义结构" },
  criteria: ["能使用语义标签组织页面", "能完成可访问表单"],
  metadata: {
    reviewQuestions: ["为什么不能全部使用 div？"],
    evidenceNote: "完成了一个包含导航和表单的页面。",
    reflection: { problem: "标签层级混乱", cause: "没有先规划结构", nextCheck: "先查看标题层级" },
    resources: [{ type: "项目", title: "作品页面", url: "https://example.com/demo" }],
  },
});
assert.equal(reviewCard.prompts[0], "为什么不能全部使用 div？");
assert.equal(reviewCard.personalized, true);
assert.equal(reviewCard.pitfalls.length, 3);
assert.equal(reviewCard.resources.length, 1);
const progressById = {
  html: { status: "mastered", nextReviewAt: new Date(fixedNow - 1_000).toISOString() },
  javascript: { status: "mastered", nextReviewAt: new Date(fixedNow + 1_000).toISOString() },
};
assert.deepEqual(
  reviewEngine.dueNodes(presetNodes.filter((node) => ["html", "javascript"].includes(node.id)), (id) => progressById[id]),
  [presetNodes.find((node) => node.id === "html")],
);

const backendNodes = presetNodes.filter((node) => node.roles.includes("backend"));
const roadmapView = createRoadmapViewModel({
  getNodes: () => backendNodes,
  isMastered: () => false,
  stageRank,
  importanceRank,
  normalizeSearch: (value) => String(value || "").toLowerCase().replace(/\s+/g, ""),
});
const phaseRoadmapView = createRoadmapViewModel({
  getNodes: () => backendNodes,
  isMastered: () => false,
  stageRank: phaseRank,
  importanceRank,
  normalizeSearch: (value) => String(value || "").toLowerCase().replace(/\s+/g, ""),
  stageOf: phaseForNode,
});
assert.equal(
  phaseRoadmapView.filter({ nodes: backendNodes, mode: "stage", stage: "entry" }).every((node) => phaseForNode(node) === "entry"),
  true,
);
const computerRelations = roadmapView.relations(
  backendNodes.find((node) => node.id === "computer-thinking"),
  backendNodes,
);
assert.equal(computerRelations.parents.length, 0);
assert.equal(computerRelations.children.some((node) => node.id === "git-basic"), true);
assert.deepEqual(
  roadmapView.filter({ nodes: backendNodes, query: "Redis", mode: "all" }).map((node) => node.id),
  ["redis"],
);
assert.equal(
  roadmapView.filter({ nodes: backendNodes, mode: "stage", stage: "project" }).every((node) => node.stage === "project"),
  true,
);
const springBoot = backendNodes.find((node) => node.id === "springboot");
const focusedIds = roadmapView.filter({ nodes: backendNodes, mode: "related", current: springBoot }).map((node) => node.id);
assert.equal(focusedIds.includes("springboot"), true);
assert.equal(focusedIds.includes("spring-ioc"), true);
assert.equal(focusedIds.includes("persistence"), true);
const routeWindow = roadmapView.routeWindow({
  nodes: backendNodes,
  main: springBoot,
  isUnlocked: () => true,
  limit: 7,
});
assert.equal(routeWindow.length, 7);
assert.equal(routeWindow.some((node) => node.id === "springboot"), true);

const singleStageLayout = layoutRoadmap(
  backendNodes.filter((node) => node.stage === "project"),
  (node) => node.required || [],
  1140,
);
assert.equal(singleStageLayout.lanes.length, 1);
assert.equal(singleStageLayout.lanes[0].stage, "project");
assert.equal([...singleStageLayout.positions.values()].every((position) => Number.isFinite(position.x)), true);
const fivePhaseLayout = layoutRoadmap(
  backendNodes,
  (node) => node.required || [],
  1400,
  { stages: Object.keys(phaseNames), stageOf: phaseForNode },
);
assert.deepEqual(fivePhaseLayout.lanes.map((lane) => lane.stage), Object.keys(phaseNames));
assert.equal(fivePhaseLayout.width > 1400, true);
assert.equal(
  fivePhaseLayout.lanes.slice(1).every((lane, index) =>
    lane.x - fivePhaseLayout.lanes[index].x - fivePhaseLayout.nodeWidth >= fivePhaseLayout.interStageGap),
  true,
);

const focusedLayout = layoutRoadmap(
  backendNodes.filter((node) => ["foundation", "core"].includes(node.stage)).slice(0, 4),
  (node) => node.required || [],
  1140,
);
assert.equal(focusedLayout.lanes.every((lane) => lane.count > 0), true);
const sameStagePath = dependencyPath(
  { x: 100, y: 100, stage: "advanced" },
  { x: 100, y: 300, stage: "advanced" },
  singleStageLayout,
);
assert.equal(sameStagePath.includes("C"), true);
const sameStageStartX = 100 + singleStageLayout.nodeWidth;
const sameStageStartY = 100 + singleStageLayout.nodeHeight / 2 - singleStageLayout.sameStagePortOffset;
const sameStageEndX = 100 + singleStageLayout.nodeWidth + 3;
const sameStageEndY = 300 + singleStageLayout.nodeHeight / 2 + singleStageLayout.sameStagePortOffset;
assert.equal(sameStagePath.startsWith(`M${sameStageStartX},${sameStageStartY}L`), true);
assert.equal(sameStagePath.endsWith(`L${sameStageEndX},${sameStageEndY}`), true);
assert.notEqual(sameStageStartY, 100 + singleStageLayout.nodeHeight / 2);
assert.notEqual(sameStageEndY, 300 + singleStageLayout.nodeHeight / 2);
const lastFocusedLane = focusedLayout.lanes.at(-1);
assert.equal(
  focusedLayout.width - (lastFocusedLane.x + focusedLayout.nodeWidth) >= focusedLayout.routingGutter,
  true,
);
const navigationNodes = [{ id: "left" }, { id: "center" }, { id: "right" }, { id: "down" }];
const navigationPositions = new Map([
  ["left", { x: 0, y: 100 }],
  ["center", { x: 200, y: 100 }],
  ["right", { x: 400, y: 105 }],
  ["down", { x: 210, y: 300 }],
]);
assert.equal(findDirectionalNode({ currentId: "center", key: "ArrowLeft", nodes: navigationNodes, positions: navigationPositions }), "left");
assert.equal(findDirectionalNode({ currentId: "center", key: "ArrowRight", nodes: navigationNodes, positions: navigationPositions }), "right");
assert.equal(findDirectionalNode({ currentId: "center", key: "ArrowDown", nodes: navigationNodes, positions: navigationPositions }), "down");
assert.equal(findDirectionalNode({ currentId: "center", key: "Home", nodes: navigationNodes, positions: navigationPositions }), "left");
assert.equal(findDirectionalNode({ currentId: "center", key: "End", nodes: navigationNodes, positions: navigationPositions }), "right");
assert.equal(findDirectionalNode({ currentId: "center", key: "Escape", nodes: navigationNodes, positions: navigationPositions }), null);

const reportNodes = [
  { id: "second", title: "第二步", importance: "core", stage: "foundation", minutes: 100 },
  { id: "first", title: "第一步", importance: "core", stage: "foundation", minutes: 100 },
];
const ratioById = { first: 0.5, second: 0 };
assert.equal(remainingMinutes(reportNodes, (node) => ratioById[node.id]), 150);
assert.equal(forecastRange(0, { sessionMinutes: 60, studyDaysPerWeek: 5 }), "已完成");
assert.equal(forecastRange(300, { sessionMinutes: 60, studyDaysPerWeek: 5 }), "约 1～2 周");
const report = buildReportViewModel({
  nodes: reportNodes,
  metrics: {
    coreDone: 0, coreTotal: 2, corePending: 2,
    done: 0, total: 2, ready: 1, locked: 1, optional: 0,
    doneMinutes: 50, totalMinutes: 200,
  },
  settings: { sessionMinutes: 60, studyDaysPerWeek: 5 },
  roleName: "测试岗位",
  nodeProgressRatio: (node) => ratioById[node.id],
  isMastered: () => false,
  isUnlocked: (node) => node.id === "first",
  missingPrerequisites: (node) => node.id === "second" ? ["第一步"] : [],
  dueCount: 1,
  stageRank,
  stageNames,
});
assert.equal(report.corePercent, 0);
assert.equal(report.timePercent, 25);
assert.equal(report.forecast.coreMinutes, 150);
assert.equal(report.attention[0].node.id, "first");
assert.equal(report.attention[0].description, "已经解锁，可以开始");
assert.equal(report.attention[1].description, "仍需完成：第一步");
assert.deepEqual(report.stats.at(-1), ["到期复习", 1]);
assert.equal(report.detailGroups.find((group) => group.key === "ready").items.length, 1);
assert.equal(report.detailGroups.find((group) => group.key === "locked-core").items.length, 1);
assert.equal(report.detailGroups.find((group) => group.key === "mastered").items.length, 0);
assert.equal(report.detailGroups.find((group) => group.key === "optional").items.length, 0);

const portfolio = buildPortfolioMarkdown({
  roleName: "后端开发",
  routeVersion: "2026.09.11",
  generatedAt: "2026-09-21T08:00:00.000Z",
  corePercent: 68,
  phases: [{ name: "核心技术", mastered: 6, total: 8, complete: false, accepted: false, milestone: "完成 Java | SQL 应用" }],
  skills: [{ title: "Java 面向对象", phase: "核心技术", evidence: "完成命令行应用" }],
  projects: [{ title: "后端项目", evidence: "已部署演示", resources: [
    { title: "项目仓库", url: "https://example.com/repo" },
    { title: "危险链接", url: "javascript:alert(1)" },
  ] }],
  deliverables: [{ title: "API 文档", description: "整理接口", done: true, note: "已生成 OpenAPI 文档" }],
  nextSteps: ["完成数据库索引练习"],
});
assert.match(portfolio, /# 后端开发学习作品集/);
assert.match(portfolio, /岗位核心完成度：68%/);
assert.match(portfolio, /Java \\| SQL 应用/);
assert.match(portfolio, /\[项目仓库\]\(https:\/\/example\.com\/repo\)/);
assert.doesNotMatch(portfolio, /javascript:/);
assert.match(portfolio, /- \[x\] \*\*API 文档\*\*/);
assert.equal(portfolioFilename("后端/开发", "2026-09-21T00:00:00.000Z"), "后端-开发-学习作品集-2026-09-21.md");

console.log("核心规则测试通过：路线、报告、图谱、导入、复习、作品集、存储与备份均正常");
