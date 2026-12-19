import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createLearningEngine } from '../src/core/learning-engine.js';
import { createStorageService } from '../src/services/storage.js';
import * as catalog from '../src/data/roadmaps.js';
import { validateGraph } from '../src/core/graph-validation.js';

function fixture() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const service = createStorageService({ ...catalog, schemaVersion: catalog.SCHEMA_VERSION,
    contentVersion: catalog.CONTENT_VERSION, storageKey: catalog.STORAGE_KEY,
    nodeIdAliases: catalog.NODE_ID_ALIASES, validateGraph, storage });
  const state = service.defaultState();
  const nodes = [
    { id: 'custom-a', title: '业务建模', roles: ['backend'], importance: 'core', stage: 'core', minutes: 60, required: [],
      subtasks: ['识别对象', '验证关系', '展示模型'], criteria: ['能解释关系'] },
    { id: 'custom-b', title: '小型应用', roles: ['backend'], importance: 'core', stage: 'project', phase: 'core', minutes: 60,
      required: ['custom-a'], subtasks: ['设计接口', '实现接口', '演示结果'], criteria: ['能演示结果'] },
  ];
  state.customNodes = structuredClone(nodes);
  const engine = createLearningEngine({ getState: () => state, presetNodes: [], criteriaMap: {}, subtaskMap: {},
    importanceRank: catalog.importanceRank, stageRank: catalog.stageRank, phaseRank: catalog.phaseRank,
    phaseForNode: catalog.phaseForNode, careerDeliverables: catalog.careerDeliverables });
  function complete(id) {
    const node = engine.byId(id);
    for (const step of engine.subtasksFor(node)) engine.setSubtask(id, step.id, true);
    for (const item of engine.criteriaEntriesFor(node)) engine.setCriterion(id, item.id, true);
    engine.setEvidence(id, '仓库内已经保存源码、验证结果和可重复的演示说明');
    engine.setStatus(id, 'mastered');
  }
  return { state, engine, service, complete };
}

test('前置未完成时公共操作拒绝掌握，失败不修改数据', () => {
  const { state, engine } = fixture();
  state.progress['custom-b'] = { status: 'learning', subtaskDone: ['step-0', 'step-1', 'step-2'], criteriaDone: [0] };
  state.nodeMeta['custom-b'] = { evidenceNote: '完整的源码、建表脚本和三类验证记录' };
  const before = JSON.stringify(state);
  assert.equal(engine.canMaster(engine.byId('custom-b')), false);
  assert.throws(() => engine.setStatus('custom-b', 'mastered'), /业务建模/);
  assert.throws(() => engine.setStatus('unknown', 'learning'), /未知/);
  assert.throws(() => engine.setStatus('custom-a', 'wrong'), /状态/);
  assert.equal(JSON.stringify(state), before);
});

test('证据撤回后保留历史，补齐后明确重新提交且不重复复习事件', () => {
  const { state, engine, service, complete } = fixture();
  complete('custom-a');
  complete('custom-b');
  const masteredAt = engine.getProgress('custom-b').masteredAt;
  engine.setEvidence('custom-b', '');
  assert.equal(engine.isMastered('custom-b'), false);
  assert.equal(engine.getProgress('custom-b').masteredAt, masteredAt);
  engine.setEvidence('custom-b', '已经补齐源代码、测试记录和演示说明');
  assert.equal(engine.isMastered('custom-b'), false);
  engine.setStatus('custom-b', 'mastered');
  engine.setStatus('custom-b', 'mastered');
  assert.equal(engine.isMastered('custom-b'), true);
  assert.equal(state.activityLog.filter(item => item.nodeId === 'custom-b' && item.type === 'master').length, 2);
  service.saveState(state);
  assert.equal(service.loadState().state.progress['custom-b'].needsRevalidation, false);
  engine.setStatus('custom-a', 'not_started');
  assert.equal(engine.isMastered('custom-b'), true);
  assert.throws(() => engine.setStatus('custom-b', 'mastered'), /业务建模/);
});

test('阶段验收使用当前成果，自检和备份通过时间不能绕过门禁', () => {
  const { state, engine, service, complete } = fixture();
  complete('custom-a'); complete('custom-b');
  const assessment = { canExplain: true, canDemonstrate: true, evidence: '独立运行了正常、异常和重复数据的验证流程，已保存演示记录' };
  assert.equal(engine.submitPhaseAssessment('core', assessment).accepted, true);
  state.nodeMeta['custom-b'].reflection = { problem: '记录一次排查过程' };
  engine.setResources('custom-b', [{ type: '文档', url: 'https://example.com/guide' }]);
  assert.equal(engine.isPhaseAccepted('core'), true);
  engine.setEvidence('custom-b', '另一份源代码与演示结果，更新了实际成果的内容');
  assert.equal(engine.isMastered('custom-b'), true);
  assert.equal(engine.isPhaseAccepted('core'), false);
  assert.equal(engine.submitPhaseAssessment('core', assessment).accepted, true);
  const backup = structuredClone(state);
  backup.stageAssessments.backend.core.canExplain = false;
  const restored = service.validateBackup(backup);
  const restoredEngine = createLearningEngine({ getState: () => restored, presetNodes: [], criteriaMap: {}, subtaskMap: {},
    importanceRank: catalog.importanceRank, stageRank: catalog.stageRank, phaseRank: catalog.phaseRank,
    phaseForNode: catalog.phaseForNode, careerDeliverables: catalog.careerDeliverables });
  assert.equal(restoredEngine.isPhaseAccepted('core'), false);
  state.deliverables.backend = Object.fromEntries(catalog.careerDeliverables.backend.map(item => [item.id, { done: true, note: '' }]));
  assert.equal(engine.deliverableProgress().done, 0);
});

test('编辑换序和插入保留原任务成果，语义变化只失效对应成果', () => {
  const { engine, service, state, complete } = fixture();
  complete('custom-a');
  const old = engine.subtasksFor(engine.byId('custom-a'));
  engine.saveCustomNode({ ...engine.byId('custom-a'), subtasks: ['展示模型', '新增约束检查', '识别对象', '验证关系'] });
  const reordered = engine.subtasksFor(engine.byId('custom-a'));
  assert.equal(engine.getProgress('custom-a').subtaskDone.includes(reordered[0].id), true);
  assert.equal(engine.getProgress('custom-a').subtaskDone.includes(reordered[1].id), false);
  assert.equal(reordered[2].id, old[0].id);
  assert.equal(engine.isMastered('custom-a'), false);
  engine.saveCustomNode({ ...engine.byId('custom-a'), subtasks: ['展示模型', '新增约束检查', '重新划分领域对象', '验证关系'], criteria: ['能独立解释新关系'] });
  assert.equal(engine.getProgress('custom-a').criteriaDone.length > 0, true);
  assert.equal(engine.canMaster(engine.byId('custom-a')), false);
  service.saveState(state);
  const restored = service.validateBackup(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored.customNodes.find(node => node.id === 'custom-a').subtasks,
    state.customNodes.find(node => node.id === 'custom-a').subtasks);
  assert.equal(restored.progress['custom-a'].needsRevalidation, true);
});

test('旧 JavaScript 与后端项目位置成果不能继承不同语义，等价步骤可恢复', () => {
  const { service } = fixture();
  const old = service.defaultState();
  old.schemaVersion = 4;
  old.contentVersion = '2026.09-accessibility-v13';
  for (const id of ['javascript', 'backend-project-design', 'backend-project', 'backend-project-delivery', 'java-basic']) {
    old.progress[id] = { status: 'mastered', subtaskDone: ['step-0', 'step-1', 'step-2', 'step-3'], criteriaDone: [0, 1] };
  }
  old.nodeMeta.javascript = { evidenceNote: '旧版四步脚本练习与模块练习已经归档' };
  const restored = service.validateBackup(old);
  assert.equal(restored.progress.javascript.subtaskDone.length, 0);
  assert.equal(restored.progress['backend-project'].subtaskDone.length, 0);
  assert.equal(restored.progress['backend-project'].criteriaDone.length, 0);
  assert.equal(restored.progress['backend-project-design'].criteriaDone.length, 0);
  assert.equal(restored.progress['backend-project-delivery'].criteriaDone.length, 0);
  assert.equal(restored.progress['backend-project-design'].needsRevalidation, true);
  assert.equal(restored.progress['backend-project-delivery'].needsRevalidation, true);
  assert.equal(restored.progress['java-basic'].subtaskDone.length, 4);
  assert.equal(restored.nodeMeta.javascript.evidenceNote, old.nodeMeta.javascript.evidenceNote);
  assert.deepEqual(restored.progress.javascript.legacyCompletion.steps, ['step-0', 'step-1', 'step-2', 'step-3']);
  assert.equal(restored.routeMigration.pending.some(item => item.nodeId === 'javascript'), true);
  const oldContent = JSON.parse(readFileSync(new URL('./fixtures/learning-v13-content.json', import.meta.url), 'utf8'));
  const restoredEngine = createLearningEngine({ getState: () => restored, ...catalog });
  assert.deepEqual(restoredEngine.subtasksFor(restoredEngine.byId('java-basic'))
    .filter(item => restored.progress['java-basic'].subtaskDone.includes(item.id)).map(item => item.title), oldContent['java-basic'].steps);
  for (const id of ['javascript', 'backend-project-design', 'backend-project', 'backend-project-delivery']) {
    assert.deepEqual(restored.progress[id].legacyCompletion.content.steps.map(item => item.title), oldContent[id].steps);
  }
  assert.deepEqual(service.validateBackup(restored), restored);
  const relabeled = structuredClone(old);
  relabeled.contentVersion = '2026.10-backend-path-v14';
  relabeled.routeMigration = { fromVersion: old.contentVersion, toVersion: relabeled.contentVersion, mappedIds: [], at: '2026-10-01T00:00:00Z' };
  assert.equal(service.validateBackup(relabeled).progress['java-basic'].subtaskDone.length, 0);
  const unknown = structuredClone(old); unknown.contentVersion = 'unknown';
  assert.equal(service.validateBackup(unknown).progress['java-basic'].subtaskDone.length, 0);
  const before = JSON.stringify(old);
  assert.throws(() => service.validateBackup({ ...old, schemaVersion: 999 }), /备份/);
  assert.equal(JSON.stringify(old), before);
});

test('旧备份掌握与本地重置先预览冲突，取消不写入，确认后重载不复活', () => {
  const { state, engine, service, complete } = fixture();
  complete('custom-a'); complete('custom-b');
  const backup = JSON.parse(JSON.stringify(state));
  engine.setStatus('custom-b', 'not_started');
  service.saveState(state);
  const before = JSON.stringify(state);
  const preview = service.previewMerge(state, backup);
  assert.equal(preview.conflicts.some(item => item.key === 'node:custom-b' && item.title === '小型应用'), true);
  assert.equal(JSON.stringify(state), before);
  assert.equal(JSON.stringify(service.loadState().state.progress['custom-b']), JSON.stringify(state.progress['custom-b']));
  assert.throws(() => service.mergeBackup(state, backup), /冲突/);
  const merged = service.mergeBackup(state, backup, { 'node:custom-b': 'local' });
  service.saveState(merged);
  const restored = service.loadState().state;
  assert.equal(restored.progress['custom-b'].status, 'not_started');
  assert.equal(restored.progress['custom-b'].subtaskDone.length, 0);
  assert.equal(restored.progress['custom-b'].masteryHistory.length, 1);
  assert.equal(service.mergeBackup(restored, backup, { 'node:custom-b': 'local' }).activityLog.length, restored.activityLog.length);
  const chosen = service.mergeBackup(state, backup, { 'node:custom-b': 'incoming' });
  assert.equal(chosen.progress['custom-b'].status, 'mastered');
});

test('资源撤回仅在最后证据消失后失效，教程不能代替成果', () => {
  const { engine, complete } = fixture();
  complete('custom-a'); complete('custom-b');
  const project = { type: '项目', url: 'https://example.com/project' };
  const exercise = { type: '练习', url: 'https://example.com/exercise' };
  engine.setResources('custom-b', [project, exercise]);
  engine.setEvidence('custom-b', '');
  engine.setResources('custom-b', [exercise]);
  assert.equal(engine.isMastered('custom-b'), true);
  engine.setResources('custom-b', [{ type: '文档', url: 'https://example.com/tutorial' }]);
  assert.equal(engine.isMastered('custom-b'), false);
  assert.equal(engine.canMaster(engine.byId('custom-b')), false);
  engine.setResources('custom-b', [project]);
  assert.equal(engine.isMastered('custom-b'), false);
  engine.setStatus('custom-b', 'mastered');
  assert.equal(engine.isMastered('custom-b'), true);
});

test('仅换序保留资格，重复任务与修改后的标准不承接旧成果', () => {
  const { engine, complete } = fixture();
  complete('custom-a');
  const node = engine.byId('custom-a'), steps = engine.subtasksFor(node);
  engine.saveCustomNode({ ...node, subtasks: [steps[2], steps[0], steps[1]] });
  assert.equal(engine.isMastered('custom-a'), true);
  const updated = engine.byId('custom-a');
  engine.saveCustomNode({ ...updated, subtasks: [steps[2], steps[0], steps[1], steps[1]],
    criteria: [{ ...engine.criteriaEntriesFor(updated)[0], title: '能独立解释聚合之间的业务边界' }] });
  const duplicateTasks = engine.subtasksFor(engine.byId('custom-a')).filter(item => item.title === '验证关系');
  assert.equal(duplicateTasks.some(item => engine.getProgress('custom-a').subtaskDone.includes(item.id)), false);
  assert.equal(engine.isMastered('custom-a'), false);
  assert.equal(engine.getProgress('custom-a').criteriaDone.includes(engine.criteriaEntriesFor(engine.byId('custom-a'))[0].id), false);
});

test('有效的 v14 成果导出恢复保持资格，缺少掌握依据的当前备份不能自动通过', () => {
  const { service } = fixture();
  const old = service.defaultState(); old.schemaVersion = 4; old.contentVersion = '2026.10-backend-path-v14';
  old.progress['java-basic'] = { status: 'mastered', subtaskDone: ['step-0', 'step-1', 'step-2', 'step-3'], criteriaDone: [0, 1] };
  const restored = service.validateBackup(old);
  const engine = createLearningEngine({ getState: () => restored, ...catalog });
  assert.equal(engine.isMastered('java-basic'), true);
  const corrupt = structuredClone(restored); delete corrupt.progress['java-basic'].masteredContent;
  const rejected = service.validateBackup(corrupt);
  const rejectedEngine = createLearningEngine({ getState: () => rejected, ...catalog });
  assert.equal(rejectedEngine.isMastered('java-basic'), false);
  assert.throws(() => service.validateBackup(null), /备份/);
});

test('交付物说明变更后须重验，清空说明保留草稿并取消完成', () => {
  const { engine, service, state } = fixture();
  for (const item of catalog.careerDeliverables.backend) engine.updateDeliverable(item.id, { done: true, note: '仓库、文档和关键验证结果已经整理并核对完成' });
  const assessment = { canExplain: true, canDemonstrate: true, evidence: '已经独立演示项目关键流程，并检查全部求职交付物的内容和位置' };
  assert.equal(engine.submitPhaseAssessment('career', assessment).accepted, true);
  const id = catalog.careerDeliverables.backend[0].id;
  engine.updateDeliverable(id, { note: '新版仓库与演示文档已经整理完成，验证结果已更新' });
  assert.equal(engine.isPhaseAccepted('career'), false);
  engine.submitPhaseAssessment('career', assessment);
  engine.updateDeliverable(id, { note: '' });
  assert.equal(engine.isDeliverableDone(id), false);
  assert.equal(engine.isPhaseAccepted('career'), false);
  assert.equal(engine.submitPhaseAssessment('career', assessment).accepted, false);
  service.saveState(state);
  assert.equal(service.loadState().state.deliverables.backend[id].done, false);
});

test('批量导入可包含前向依赖，失败的批次不会写入部分节点', () => {
  const { state, engine, service } = fixture();
  const base = engine.byId('custom-a');
  engine.addCustomNodes([{ ...base, id: 'custom-c', title: '后续实践', required: ['custom-d'] },
    { ...base, id: 'custom-d', title: '前置实践', required: [] }]);
  assert.equal(engine.isUnlocked(engine.byId('custom-c')), false);
  const before = JSON.stringify(state);
  assert.throws(() => engine.addCustomNodes([{ ...base, id: 'custom-e', required: [] },
    { ...base, id: 'custom-f', required: ['missing'] }]), /不存在/);
  assert.equal(JSON.stringify(state), before);
  service.saveState(state);
  assert.equal(service.loadState().state.customNodes.some(node => node.id === 'custom-d'), true);
});

test('明确重置未开始节点也保留撤回意图，拒绝缺项时给出具体原因', () => {
  const { engine, state, service } = fixture();
  engine.setStatus('custom-a', 'not_started');
  assert.equal(Boolean(state.progress['custom-a'].revokedAt), true);
  assert.throws(() => engine.setStatus('custom-a', 'mastered'), /学习步骤未完成/);
  const backup = structuredClone(state); delete backup.progress['custom-a'].revokedAt;
  backup.progress['custom-a'].status = 'learning';
  assert.equal(service.previewMerge(state, backup).conflicts.some(item => item.key === 'node:custom-a'), true);
});

test('完整闭环：掌握、撤回、重提、阶段重验、导出恢复后的有效结果一致', () => {
  const { engine, service, state, complete } = fixture();
  complete('custom-a'); complete('custom-b');
  const assessment = { canExplain: true, canDemonstrate: true, evidence: '完整项目、测试结果与演示流程已经独立复核，关键成果均可复现' };
  engine.submitPhaseAssessment('core', assessment);
  engine.setEvidence('custom-b', '');
  assert.equal(engine.isPhaseAccepted('core'), false);
  engine.setEvidence('custom-b', '最新源码与演示结果已经补齐，并重新验证了业务流程');
  engine.setStatus('custom-b', 'mastered');
  assert.equal(engine.isPhaseAccepted('core'), false);
  engine.submitPhaseAssessment('core', assessment);
  const exported = JSON.parse(JSON.stringify(state));
  const restored = service.validateBackup(exported);
  service.saveState(restored);
  const reloaded = service.loadState().state;
  const restoredEngine = createLearningEngine({ getState: () => reloaded, presetNodes: [], criteriaMap: {}, subtaskMap: {},
    importanceRank: catalog.importanceRank, stageRank: catalog.stageRank, phaseRank: catalog.phaseRank,
    phaseForNode: catalog.phaseForNode, careerDeliverables: catalog.careerDeliverables });
  assert.equal(restoredEngine.isMastered('custom-b'), true);
  assert.equal(restoredEngine.isPhaseAccepted('core'), true);
  assert.equal(restoredEngine.getProgress('custom-b').masteryHistory.length, 2);
});
