export const reviewRatingLabels = { forgot: '已经忘记', impression: '有印象但不会做', can_do: '可以完成但不熟练', fluent: '已经熟练' };
export function appendReviewRecord(records = [], event) {
  if (records.some(record => record.id === event.id)) return records;
  return [...records, event].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-500);
}
export function reviewInsights(records = [], role) {
  const items = records.filter(record => record.role === role);
  const ratings = Object.fromEntries(Object.keys(reviewRatingLabels).map(key => [key, 0]));
  for (const item of items) ratings[item.rating] = (ratings[item.rating] || 0) + 1;
  return { total: items.length, ratings, firstAt: items[0]?.at || null, lastAt: items.at(-1)?.at || null };
}
export function reflectionItems(nodes, nodeMeta, query = '') {
  const normalized = query.trim().toLocaleLowerCase();
  return nodes.map(node => ({ node, reflection: nodeMeta[node.id]?.reflection || {} }))
    .filter(item => Object.values(item.reflection).some(Boolean))
    .filter(item => !normalized || [item.node.title, ...Object.values(item.reflection)].join(' ').toLocaleLowerCase().includes(normalized));
}
