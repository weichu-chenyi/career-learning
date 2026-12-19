const sharedQuestions = [
  {
    id: "files",
    nodeId: "computer-thinking",
    title: "文件与目录",
    prompt: "路径 projects/demo/readme.md 中，readme.md 的直接上级目录是什么？",
    options: ["projects", "demo", "readme"],
    answer: 1,
  },
  {
    id: "git",
    nodeId: "git-basic",
    title: "Git 基础",
    prompt: "修改文件后，想把这次变化保存为一条本地版本记录，最合适的操作顺序是？",
    options: ["git add → git commit", "git pull → git clone", "git branch → git status"],
    answer: 0,
  },
  {
    id: "network",
    nodeId: "network-basic",
    title: "网络基础",
    prompt: "浏览器访问域名时，DNS 最主要负责什么？",
    options: ["加密网页内容", "把域名解析为 IP 地址", "保存浏览器历史"],
    answer: 1,
  },
];

const roleQuestions = {
  backend: [
    { id: "programming", nodeId: "programming-thinking", title: "编程思维", prompt: "需要重复处理列表中的每一项，通常优先使用哪类结构？", options: ["循环", "注释", "文件夹"], answer: 0 },
    { id: "sql", nodeId: "sql-basic", title: "SQL 基础", prompt: "只查询 users 表中 active 为 1 的记录，应该使用哪个子句筛选？", options: ["WHERE", "ORDER BY", "CREATE"], answer: 0 },
  ],
  frontend: [
    { id: "html", nodeId: "html", title: "HTML", prompt: "表示页面主要导航区域，更合适的语义标签是？", options: ["<nav>", "<b>", "<br>"], answer: 0 },
    { id: "javascript", nodeId: "javascript", title: "JavaScript", prompt: "用户点击按钮后执行代码，通常需要处理什么？", options: ["点击事件", "数据库索引", "DNS 缓存"], answer: 0 },
  ],
  testing: [
    { id: "test-risk", nodeId: "test-theory", title: "测试思维", prompt: "测试时间不足时，应该优先覆盖什么？", options: ["字数最多的页面", "业务风险最高的流程", "随机挑选的功能"], answer: 1 },
    { id: "sql", nodeId: "sql-basic", title: "SQL 基础", prompt: "只查询 orders 表中 status 为 failed 的记录，应该使用哪个子句筛选？", options: ["WHERE", "DROP", "ORDER BY"], answer: 0 },
  ],
  devops: [
    { id: "linux", nodeId: "linux-basic", title: "Linux 基础", prompt: "在 Linux 中查看当前工作目录，常用命令是？", options: ["pwd", "mkdir", "rm"], answer: 0 },
    { id: "service", nodeId: "server-basic", title: "服务排查", prompt: "服务无法访问时，首先确认端口是否监听，这属于哪类检查？", options: ["网络与服务状态", "图片压缩", "数据库建表"], answer: 0 },
  ],
};

export function questionsForRole(role) {
  return [...sharedQuestions, ...(roleQuestions[role] || [])].map((question) => ({
    ...question,
    options: [...question.options],
  }));
}

export function gradeDiagnostic(questions, answers = {}) {
  const results = questions.map((question) => ({
    id: question.id,
    nodeId: question.nodeId,
    selected: Number(answers[question.id]),
    correct: Number(answers[question.id]) === question.answer,
  }));
  const answered = results.filter((result) => Number.isInteger(result.selected)).length;
  const score = results.filter((result) => result.correct).length;
  const ratio = results.length ? score / results.length : 0;
  return {
    answered,
    total: results.length,
    score,
    band: ratio >= 0.8 ? "基础较稳" : ratio >= 0.5 ? "有部分基础" : "建议从基础开始",
    results,
    passedNodeIds: results.filter((result) => result.correct).map((result) => result.nodeId),
    missedNodeIds: results.filter((result) => !result.correct).map((result) => result.nodeId),
  };
}

export function buildWeeklyPlan({
  nodes,
  isMastered,
  isUnlocked,
  nodeProgressRatio,
  sessionMinutes = 60,
  studyDaysPerWeek = 5,
  phaseForNode = (node) => node.stage,
  candidates,
  isSnoozed = () => false,
  missingPrerequisites = () => [],
}) {
  const days = Math.max(1, Math.min(7, Number(studyDaysPerWeek) || 5));
  const session = Math.max(15, Number(sessionMinutes) || 60);
  const ordered = (candidates || nodes)
    .filter((node) => node.importance !== "optional" && !isMastered(node.id) && !isSnoozed(node))
    .sort((left, right) => Number(isUnlocked(right)) - Number(isUnlocked(left)));
  const queue = ordered.map((node) => ({
    node,
    remaining: Math.max(15, Math.ceil(node.minutes * (1 - nodeProgressRatio(node)) / 5) * 5),
  }));
  const plan = [];
  let cursor = 0;
  for (let day = 1; day <= days && cursor < queue.length; day += 1) {
    let available = session;
    while (available > 0 && cursor < queue.length) {
      const item = queue[cursor], unlocked = isUnlocked(item.node);
      // 预计任务另起一天，不能把本日估时消耗当作已经完成前置。
      if (!unlocked && available !== session) break;
      const minutes = Math.min(available, item.remaining);
      plan.push({ day, nodeId: item.node.id, title: item.node.title, minutes,
        phase: phaseForNode(item.node), unlocked, prerequisites: missingPrerequisites(item.node) });
      item.remaining -= minutes;
      available -= minutes;
      if (item.remaining <= 0) cursor += 1;
      if (!unlocked) break;
    }
  }
  return plan;
}

export function estimateCompletion(totalMinutes, settings, baseDate = new Date()) {
  const weeklyMinutes = Math.max(30, (Number(settings.sessionMinutes) || 60)
    * (Number(settings.studyDaysPerWeek) || 5));
  const rawWeeks = totalMinutes / weeklyMinutes;
  const optimisticWeeks = Math.max(0, Math.ceil(rawWeeks * 0.85));
  const conservativeWeeks = Math.max(0, Math.ceil(rawWeeks * 1.25));
  const addWeeks = (weeks) => {
    const date = new Date(baseDate);
    date.setDate(date.getDate() + weeks * 7);
    return date;
  };
  return {
    totalMinutes,
    weeklyMinutes,
    optimisticWeeks,
    conservativeWeeks,
    optimisticDate: addWeeks(optimisticWeeks),
    conservativeDate: addWeeks(conservativeWeeks),
    fitsTarget: conservativeWeeks <= (Number(settings.targetWeeks) || 24),
  };
}
