import dagre from "@dagrejs/dagre";
import { curveBumpX, line, select } from "d3";

export const LAYOUT_ENGINE = "dagre";

const DEFAULTS = {
  stages: ["foundation", "core", "advanced", "project"],
  stageOf: (node) => node.stage,
  nodeWidth: 214,
  nodeHeight: 88,
  lanePadding: 36,
  routingGutter: 118,
  interStageGap: 132,
  sameStagePortOffset: 18,
  edgeLeadLength: 16,
  headerHeight: 88,
  rowGap: 28,
};

/**
 * 先用 dagre 完成拓扑排序和交叉边优化，再将结果约束进当前可见的岗位阶段泳道。
 * 空阶段不会占据画布；单阶段视图会居中，避免出现大片无意义空白。
 */
export function layoutRoadmap(nodes, dependencyIds, requestedWidth, options = {}) {
  const config = { ...DEFAULTS, ...options };
  if (config.kind === "spiderweb") return layoutSpiderweb(nodes, requestedWidth, config);
  const graph = new dagre.graphlib.Graph({ multigraph: true })
    .setGraph({
      rankdir: "LR",
      ranker: "network-simplex",
      acyclicer: "greedy",
      nodesep: 34,
      ranksep: 96,
      marginx: config.lanePadding,
      marginy: config.headerHeight,
    })
    .setDefaultEdgeLabel(() => ({}));

  const nodeIds = new Set(nodes.map((node) => node.id));
  nodes.forEach((node) => graph.setNode(node.id, {
    width: config.nodeWidth,
    height: config.nodeHeight,
  }));
  nodes.forEach((node) => dependencyIds(node).forEach((dependencyId, index) => {
    if (nodeIds.has(dependencyId)) graph.setEdge(dependencyId, node.id, {}, `${dependencyId}-${node.id}-${index}`);
  }));
  dagre.layout(graph);

  const activeStages = config.stages.filter((stage) => nodes.some((node) => config.stageOf(node) === stage));
  const minimumWidth = config.lanePadding * 2 + config.routingGutter + config.nodeWidth
    + Math.max(0, activeStages.length - 1) * (config.nodeWidth + config.interStageGap);
  const width = Math.max(1140, requestedWidth || 0, minimumWidth);
  const columnGap = activeStages.length > 1
    ? (width - config.nodeWidth - config.lanePadding * 2 - config.routingGutter) / (activeStages.length - 1)
    : 0;
  const positions = new Map();
  const lanes = [];
  let largestStage = 0;

  activeStages.forEach((stage, columnIndex) => {
    const stageNodes = nodes
      .filter((node) => config.stageOf(node) === stage)
      .sort((a, b) => (graph.node(a.id)?.x || 0) - (graph.node(b.id)?.x || 0) || (graph.node(a.id)?.y || 0) - (graph.node(b.id)?.y || 0) || a.title.localeCompare(b.title, "zh-CN"));
    largestStage = Math.max(largestStage, stageNodes.length);
    const x = activeStages.length === 1
      ? Math.round((width - config.routingGutter - config.nodeWidth) / 2)
      : config.lanePadding + columnIndex * columnGap;
    lanes.push({
      stage,
      x,
      width: activeStages.length === 1
        ? config.nodeWidth + 32
        : Math.max(config.nodeWidth + 12, columnGap - 22),
      count: stageNodes.length,
    });
    stageNodes.forEach((node, rowIndex) => positions.set(node.id, {
      x,
      y: config.headerHeight + rowIndex * (config.nodeHeight + config.rowGap),
      stage,
    }));
  });

  const height = Math.max(590, config.headerHeight + largestStage * (config.nodeHeight + config.rowGap) + 30);
  return { ...config, width, height, positions, lanes };
}

function layoutSpiderweb(nodes, requestedWidth, config) {
  const positions = new Map();
  const diagonal = Math.hypot(config.nodeWidth, config.nodeHeight);
  const ringGap = diagonal + 48;
  const rings = [];
  let radius = 0;
  config.stages.forEach((stage) => {
    const stageNodes = nodes.filter((node) => config.stageOf(node) === stage);
    if (!stageNodes.length) return;
    // 顶部留出阶段标题；以卡片对角线计算间距，保证任意角度都不重叠。
    const titleGap = 0.36;
    const step = (Math.PI * 2 - titleGap) / stageNodes.length;
    const packingRadius = stageNodes.length > 1
      ? (diagonal + 36) / (2 * Math.sin(step / 2)) : 220;
    radius = Math.max(radius + ringGap, packingRadius, 220);
    rings.push({ stage, radius, count: stageNodes.length });
    stageNodes.forEach((node, index) => {
      const angle = -Math.PI / 2 + titleGap / 2 + step * (index + 0.5);
      positions.set(node.id, {
        x: Math.cos(angle) * radius - config.nodeWidth / 2,
        y: Math.sin(angle) * radius - config.nodeHeight / 2,
        stage,
      });
    });
  });
  const diameter = 2 * (radius + diagonal / 2 + 70);
  const width = Math.max(requestedWidth || 0, diameter, 700);
  const height = Math.max(diameter, 700);
  const center = { x: width / 2, y: height / 2 };
  positions.forEach((position) => {
    position.x += center.x;
    position.y += center.y;
  });
  return { ...config, kind: "spiderweb", width, height, center, rings, positions, lanes: [] };
}

export function dependencyPath(from, to, layout) {
  if (layout.kind === "spiderweb") {
    const dx = to.x - from.x, dy = to.y - from.y;
    const halfWidth = layout.nodeWidth / 2, halfHeight = layout.nodeHeight / 2;
    const factor = Math.min(dx ? halfWidth / Math.abs(dx) : Infinity, dy ? halfHeight / Math.abs(dy) : Infinity);
    if (!Number.isFinite(factor)) return "";
    const length = Math.hypot(dx, dy);
    const startX = from.x + halfWidth + dx * factor;
    const startY = from.y + halfHeight + dy * factor;
    const endX = to.x + halfWidth - dx * factor - dx / length * 5;
    const endY = to.y + halfHeight - dy * factor - dy / length * 5;
    return `M${startX},${startY}L${endX},${endY}`;
  }
  const sameStage = from.stage === to.stage;
  if (sameStage) {
    const bendDistance = 34 + Math.min(58, Math.abs(to.y - from.y) * 0.08);
    const startX = from.x + layout.nodeWidth;
    // 同阶段边固定使用两个独立端口：右上只出线，右下只收线。
    // 这样一个节点同时具有前置与后续时，不会在右侧中心形成真假难辨的分叉点。
    const startY = from.y + layout.nodeHeight / 2 - layout.sameStagePortOffset;
    const endX = to.x + layout.nodeWidth + 3;
    const endY = to.y + layout.nodeHeight / 2 + layout.sameStagePortOffset;
    const startLeadX = startX + layout.edgeLeadLength;
    const endLeadX = endX + layout.edgeLeadLength;
    const bendX = startX + bendDistance;
    // 两端的短水平线为端口和箭头留出完整轮廓，避免曲线直接压住箭头或节点边框。
    return `M${startX},${startY}L${startLeadX},${startY}C${bendX},${startY},${bendX},${endY},${endLeadX},${endY}L${endX},${endY}`;
  }
  const points = [
    [from.x + layout.nodeWidth, from.y + layout.nodeHeight / 2],
    [to.x - 3, to.y + layout.nodeHeight / 2],
  ];
  return line().curve(curveBumpX)(points);
}

export function appendDependencyPath(svg, { d, className, markerEnd }) {
  return select(svg)
    .append("path")
    .attr("d", d)
    .attr("class", className)
    .attr("marker-end", markerEnd)
    .node();
}
