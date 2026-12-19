/** 页面与工具共用的提交入口。协调锁覆盖读取、冲突检查和同步写入。 */
export function createApplication({ service, initial, coordinate, onContext = () => {} }) {
  let committed = structuredClone(initial), active = false, queue = Promise.resolve();
  let expectedRaw = null;
  try { expectedRaw = service.readRaw ? service.readRaw() : null; } catch { /* 降级页面仍可查询与导出。 */ }

  function snapshot() { return structuredClone(committed); }

  function save(candidate, options = {}) {
    if (!active) throw Error('请通过公共操作入口提交学习记录');
    const next = structuredClone(candidate);
    next.recordRevision = Math.max(committed.recordRevision || 0, candidate.recordRevision || 0) + 1;
    next.updatedAt = new Date().toISOString();
    service.saveState(next, options);
    committed = next;
    expectedRaw = JSON.stringify(next);
    onContext(snapshot());
    return snapshot();
  }

  function run(action, options = {}) {
    const execute = async () => {
      if (!coordinate) throw Error('当前环境无法安全协调多个页面，请导出备份或换用支持跨页面锁的浏览器');
      return coordinate(async () => {
        const latestRaw = service.readRaw ? service.readRaw() : expectedRaw;
        if (latestRaw !== expectedRaw && latestRaw !== options.resolveRaw) {
          const error = Error('其他页面已更新记录，请预览冲突后再保存');
          error.code = 'RECORD_CONFLICT';
          error.raw = latestRaw;
          throw error;
        }
        if (options.resolveRaw !== undefined && latestRaw !== options.resolveRaw) {
          const error = Error('冲突预览后记录再次变化，请重新预览');
          error.code = 'RECORD_CONFLICT'; error.raw = latestRaw; throw error;
        }
        active = true;
        const draft = snapshot();
        onContext(draft);
        try { return await action(draft); }
        finally { active = false; onContext(snapshot()); }
      });
    };
    const result = queue.then(execute);
    queue = result.catch(() => {});
    return result;
  }

  function navigate(view) { committed.view = view; onContext(snapshot()); }
  return { snapshot, run, save, navigate };
}
