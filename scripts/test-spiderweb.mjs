import assert from "node:assert/strict";
import { layoutRoadmap, dependencyPath } from "../src/graph-layout.js";
import { presetNodes, phaseNames, phaseForNode } from "../src/data/roadmaps.js";

const nodes = presetNodes.filter((node) => node.roles.includes("backend"));
const options = { kind: "spiderweb", stages: Object.keys(phaseNames), stageOf: phaseForNode };
const layout = layoutRoadmap(nodes, (node) => node.required || [], 1140, options);
assert.equal(layout.kind, "spiderweb", "后端路线应支持蛛网布局");
assert.equal(layout.rings?.length, 5, "五个学习阶段应形成五层蛛网");
assert.equal(layout.positions.size, nodes.length, "完整路线应显示每个后端知识点");
const points = [...layout.positions.values()];
points.forEach((point, index) => {
  assert.ok(point.x >= 0 && point.y >= 0 && point.x + layout.nodeWidth <= layout.width && point.y + layout.nodeHeight <= layout.height, "知识点应完整位于画布内");
  points.slice(index + 1).forEach((other) => {
    assert.ok(Math.abs(point.x - other.x) >= layout.nodeWidth + 12 || Math.abs(point.y - other.y) >= layout.nodeHeight + 12, "知识点卡片之间应留出间距");
  });
});
assert.ok(layout.rings.every((ring, index) => !index || ring.radius > layout.rings[index - 1].radius), "后续阶段应位于更外层");
for (const subset of [[], [nodes[0]], nodes.filter((node) => phaseForNode(node) === "engineering"), [nodes[0], nodes.at(-1)]]) {
  const filtered = layoutRoadmap(subset, (node) => node.required || [], 1140, options);
  assert.equal(filtered.positions.size, subset.length, "筛选后应显示全部匹配知识点");
  assert.equal(filtered.rings.length, new Set(subset.map(phaseForNode)).size, "空阶段不应留下多余蛛网层");
}
assert.equal(dependencyPath({ x: 100, y: 100 }, { x: 500, y: 100 }, layout), "M314,144L495,144", "依赖连线应从卡片边缘连接到前置指向的节点");
assert.equal(dependencyPath({ x: 100, y: 100 }, { x: 100, y: 300 }, layout), "M207,188L207,295", "纵向依赖也应从卡片边缘连接");
assert.equal(dependencyPath(points[0], points[0], layout), "", "重合节点不应产生无效路径");
console.log("后端蛛网布局检查通过");
