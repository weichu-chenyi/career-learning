import { reviewInsights, reviewRatingLabels, reflectionItems } from './core/review-insights.js';

export function installInsightsUI({ document, getState, getNodes, getRecommendations, openTask, feedback, deleteFeedback }) {
  const create = (tag, text = '', className = '') => { const element = document.createElement(tag); element.textContent = text; element.className = className; return element; };
  const settings = create('div', '', 'field');
  const label = create('label', '推荐节奏'); label.htmlFor = 'recommendation-mode';
  const select = create('select'); select.id = 'recommendation-mode';
  for (const [value,text] of [['default','默认：沿用现有规则'],['steady','稳定推进：优先续学'],['variety','适度切换：减少重复内容']]) {
    const option = create('option', text); option.value = value; select.append(option);
  }
  settings.append(label, select, create('p', '偏好只调整排序，始终遵守前置、本周重点与搁置。', 'hint'));
  document.querySelector('#save-settings-btn').before(settings);

  const choices = create('div', '', 'recommendation-feedback inline-actions');
  choices.append(create('span','这项推荐适合今天吗？'));
  for (const [choice,text] of [['fit','适合今天'],['later','暂不适合']]) {
    const button = create('button',text,'btn small'); button.type = 'button';
    button.onclick = () => { const node = getRecommendations()[0]; if (node) feedback(node.id,choice); };
    choices.append(button);
  }
  document.querySelector('#main-task').after(choices);

  const panel = create('article','','panel panel-pad insights-panel');
  panel.append(create('h2','复习与踩坑总览'));
  const summary = create('p'), counts = create('div','','review-counts');
  const searchLabel = create('label','查找踩坑记录'); searchLabel.htmlFor='reflection-search';
  const search = create('input'); search.type='search'; search.id='reflection-search'; search.placeholder='按知识点、问题或解决方法查找';
  const reflections = create('div','','insight-list'), history = create('div','','insight-list');
  panel.append(summary,counts,searchLabel,search,reflections,create('h3','本地推荐反馈'),
    create('p','仅记录最近 200 条，不自动调权；记录可以随 JSON 备份迁移。','hint'),history);
  document.querySelector('#report-view').append(panel);
  let query='';
  function renderReflections() {
    reflections.replaceChildren();
    const items=reflectionItems(getNodes(),getState().nodeMeta,query);
    for(const {node,reflection} of items){const button=create('button','','insight-item btn');
      button.append(create('strong',node.title),create('span',reflection.problem||reflection.uncertain||'查看完整复盘'));
      button.onclick=()=>openTask(node.id);reflections.append(button);}
    if(!items.length)reflections.append(create('p','暂无符合条件的踩坑记录。','hint'));
  }
  search.oninput=()=>{query=search.value;renderReflections();};
  function render() {
    const state=getState(),insight=reviewInsights(state.reviewHistory,state.selectedRole);
    choices.hidden=!getRecommendations().length;
    summary.textContent=insight.total?`当前岗位 ${insight.total} 次反馈；覆盖 ${new Date(insight.firstAt).toLocaleDateString('zh-CN')} 至 ${new Date(insight.lastAt).toLocaleDateString('zh-CN')}。最多保留最近 500 条，非完整长期统计。`:'暂无复习反馈历史；从本版本新增记录时开始统计。';
    counts.replaceChildren(...Object.entries(reviewRatingLabels).map(([rating,text])=>create('span',text+'：'+insight.ratings[rating],'chip')));
    renderReflections();history.replaceChildren();
    for(const item of (state.recommendationFeedback||[]).filter(item=>item.role===state.selectedRole).slice(-20).reverse()){
      const row=create('div','','insight-item'),node=getNodes().find(node=>node.id===item.nodeId);
      const remove=create('button','删除这条反馈','btn small');remove.onclick=()=>deleteFeedback(item.id);
      row.append(create('span',`${node?.title||item.nodeId} · ${item.choice==='fit'?'适合今天':'暂不适合'} · ${new Date(item.at).toLocaleString('zh-CN')}`),remove);history.append(row);
    }
    if(!history.childElementCount)history.append(create('p','暂无本地推荐反馈。','hint'));
  }
  return { render };
}
