import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendReviewRecord, reviewInsights } from '../src/core/review-insights.js';

test('复习记录重复不累计、保持有界并如实显示统计窗口', () => {
  const event={id:'node:due',nodeId:'node',role:'backend',rating:'fluent',at:'2026-10-07T00:00:00Z'};
  const records=appendReviewRecord(appendReviewRecord([],event),event);
  assert.equal(records.length,1);
  const summary=reviewInsights(records,'backend');
  assert.equal(summary.total,1);assert.equal(summary.ratings.fluent,1);
  assert.equal(reviewInsights([], 'backend').firstAt,null);
  let history=[];
  for(let i=0;i<510;i++)history=appendReviewRecord(history,{...event,id:String(i)});
  assert.equal(history.length,500);
  assert.equal(history[0].id,'10');
});
