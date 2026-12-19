import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLearningEngine } from '../src/core/learning-engine.js';
import * as catalog from '../src/data/roadmaps.js';
test('偏好改变同层候选的连续性，但不绕过重点、搁置和前置', () => {
  const state={selectedRole:'backend',settings:{energy:'normal',sessionMinutes:60,weeklyFocus:{},recommendationMode:'default'},
    progress:{'custom-old':{status:'learning'}},nodeMeta:{},customNodes:[
      {id:'custom-old',title:'原任务',roles:['backend'],importance:'core',stage:'foundation',minutes:60,required:[]},
      {id:'custom-new',title:'新任务',roles:['backend'],importance:'core',stage:'foundation',minutes:60,required:[]},
      {id:'custom-locked',title:'锁定',roles:['backend'],importance:'core',stage:'foundation',minutes:60,required:['custom-old']},
    ],activityLog:[]};
  const engine=createLearningEngine({...catalog,getState:()=>state,presetNodes:[]});
  assert.equal(engine.eligibleNodes()[0].id,'custom-old');
  state.settings.recommendationMode='variety';
  assert.equal(engine.eligibleNodes()[0].id,'custom-new');
  state.settings.weeklyFocus.backend='custom-old';
  assert.equal(engine.eligibleNodes()[0].id,'custom-old');
  state.nodeMeta['custom-old']={snoozedUntil:'2099-01-01T00:00:00Z'};
  assert.equal(engine.eligibleNodes().some(node=>node.id==='custom-old'||node.id==='custom-locked'),false);
});
