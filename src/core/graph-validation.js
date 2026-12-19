export function validateGraph(nodes) {
  const ids = new Set(nodes.map((node) => node.id));
  if (ids.size !== nodes.length) throw new Error("知识点 ID 重复");

  for (const node of nodes) {
    const dependencies = [
      ...(node.required || []),
      ...(node.recommended || []),
      ...(node.anyOf || []),
    ];
    for (const dependencyId of dependencies) {
      if (!ids.has(dependencyId)) {
        throw new Error(`知识点“${node.title}”引用了不存在的前置内容`);
      }
    }
  }

  const visiting = new Set();
  const completed = new Set();
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));

  function visit(id) {
    if (visiting.has(id)) throw new Error("检测到循环依赖，请调整导入顺序");
    if (completed.has(id)) return;
    visiting.add(id);
    const node = nodeMap.get(id);
    for (const dependencyId of [...(node.required || []), ...(node.anyOf || [])]) visit(dependencyId);
    visiting.delete(id);
    completed.add(id);
  }

  nodes.forEach((node) => visit(node.id));
  return true;
}
