const DIRECTION = {
  ArrowLeft: { axis: "x", sign: -1 },
  ArrowRight: { axis: "x", sign: 1 },
  ArrowUp: { axis: "y", sign: -1 },
  ArrowDown: { axis: "y", sign: 1 },
};

export function findDirectionalNode({ currentId, key, nodes, positions }) {
  const current = positions.get(currentId);
  if (!current || !nodes.length) return null;
  if (key === "Home" || key === "End") {
    const ordered = nodes
      .filter((node) => positions.has(node.id))
      .sort((left, right) => {
        const a = positions.get(left.id);
        const b = positions.get(right.id);
        return a.x - b.x || a.y - b.y || left.id.localeCompare(right.id);
      });
    return (key === "Home" ? ordered[0] : ordered.at(-1))?.id || null;
  }
  const direction = DIRECTION[key];
  if (!direction) return null;
  const primaryAxis = direction.axis;
  const secondaryAxis = primaryAxis === "x" ? "y" : "x";
  return nodes
    .filter((node) => node.id !== currentId && positions.has(node.id))
    .map((node) => {
      const point = positions.get(node.id);
      const primary = (point[primaryAxis] - current[primaryAxis]) * direction.sign;
      const secondary = Math.abs(point[secondaryAxis] - current[secondaryAxis]);
      return { id: node.id, primary, secondary, score: primary + secondary * 0.42 + (secondary > primary * 2 ? 180 : 0) };
    })
    .filter((candidate) => candidate.primary > 4)
    .sort((left, right) => left.score - right.score || left.secondary - right.secondary)[0]?.id || null;
}
