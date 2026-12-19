import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildWeeklyPlan } from '../src/core/diagnostic-planner.js';

test('周计划使用统一候选与搁置过滤', () => {
  const nodes = [{id:'normal',title:'普通',importance:'core',minutes:15},
    {id:'focus',title:'重点',importance:'core',minutes:15},
    {id:'snoozed',title:'搁置',importance:'core',minutes:15}];
  const plan = buildWeeklyPlan({ nodes, candidates:[nodes[1],nodes[0]], isMastered:()=>false,
    isUnlocked:()=>true,isSnoozed:n=>n.id==='snoozed',nodeProgressRatio:()=>0,studyDaysPerWeek:3 });
  assert.equal(plan[0].nodeId, 'focus');
  assert.equal(plan.some(item=>item.nodeId==='snoozed'), false);
});

test('短任务后追加可执行内容，每日预算不超额，锁定任务不伪装解锁', () => {
  const nodes=[{id:'a',title:'短任务',importance:'core',minutes:15},
    {id:'b',title:'长任务',importance:'core',minutes:45},
    {id:'c',title:'锁定',importance:'core',minutes:30}];
  const plan=buildWeeklyPlan({nodes,isMastered:()=>false,isUnlocked:n=>n.id!=='c',nodeProgressRatio:()=>0,
    sessionMinutes:30,studyDaysPerWeek:3,missingPrerequisites:n=>n.id==='c'?['完成前置']:[]});
  assert.deepEqual(plan.filter(item=>item.day===1).map(item=>item.minutes),[15,15]);
  assert.equal(plan.filter(item=>item.day===2).reduce((sum,item)=>sum+item.minutes,0),30);
  assert.equal(plan.find(item=>item.nodeId==='c').unlocked,false);
  assert.deepEqual(plan.find(item=>item.nodeId==='c').prerequisites,['完成前置']);
});
