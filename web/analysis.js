const DAY = 86400000;
const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

export function calendarDay(day) {
  if (!DAY_FORMAT.test(day)) return null;
  const stamp = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === day ? stamp : null;
}

const initial = () => ({total:0, input:0, cached:0, output:0, chats:0});
const inRange = (day, from, to) => (!from || day >= from) && (!to || day <= to);
const add = (target, row) => {
  for (const key of Object.keys(row)) target[key] += row[key];
};

export function scopeRows(rows, scope) {
  if (scope.kind === "all") return rows;
  const field = scope.kind === "project" ? "project" : "id";
  return rows.filter(row => row[field] === scope.id);
}

function sumChat(row, source, from, to, activeDays) {
  const sum = initial();
  for (const [day, counts] of Object.entries(row.days)) {
    if (!inRange(day,from,to) || (day === "undated" && (from || to))) continue;
    const codex = source === "codex";
    const total = codex ? counts[5] : counts[0] + counts[1];
    sum.total += total;
    sum.input += counts[0];
    sum.cached += codex ? counts[1] : 0;
    sum.output += codex ? counts[3] : counts[1];
    if (total > 0 && day !== "undated") activeDays.add(day);
  }
  sum.chats = Number(sum.total > 0);
  return sum;
}

export function rankUsage(rows, source, from="", to="") {
  const projects = new Map();
  const chats = [];
  const totals = initial();
  const days = new Set();
  for (const row of rows) {
    const dates = new Set();
    const amount = sumChat(row,source,from,to,dates);
    if (!amount.total) continue;
    add(totals,amount);
    for (const day of dates) days.add(day);
    chats.push({...amount,id:row.id,name:row.title,projectName:row.projectName,activeDays:dates.size});
    if (!projects.has(row.project)) projects.set(row.project,{...initial(),id:row.project,name:row.projectName});
    add(projects.get(row.project),amount);
  }
  const ranked = (values) => [...values].sort((a,b) => b.total-a.total || a.name.localeCompare(b.name,"fa"));
  return {totals, activeDays:days.size, projects:ranked(projects.values()), chats:ranked(chats)};
}

export function usageSignals(ranking, source) {
  const {totals,projects,chats} = ranking;
  if (!totals.total) return [];
  const flags = [];
  if (projects.length > 1 && projects[0].total / totals.total >= .5) {
    flags.push({kind:"concentration",row:projects[0],share:projects[0].total/totals.total});
  }
  if (source === "codex") {
    const uncached = totals.input-totals.cached;
    if (uncached >= 10000 && uncached/totals.input >= .25) flags.push({kind:"uncached",value:uncached,share:uncached/totals.input});
    if (totals.input >= 100000 && totals.cached/totals.input >= .8) {
      flags.push({kind:"cached",share:totals.cached/totals.input});
    }
    if (totals.output >= 5000 && totals.output/totals.total >= .25) flags.push({kind:"output",share:totals.output/totals.total});
  } else {
    if (totals.output >= 1000 && totals.output/totals.total >= .6) flags.push({kind:"assistant",share:totals.output/totals.total});
    if (chats[0].activeDays >= 3 && chats[0].total >= 3000) flags.push({kind:"long-chat",row:chats[0]});
  }
  if (flags.length === 0) flags.push({kind:source === "codex" ? "codex-baseline" : "chatgpt-baseline",row:chats[0]});
  return flags;
}

export function measureWindow(rows, source, range) {
  const start = calendarDay(range.from);
  const end = calendarDay(range.to);
  if (start === null || end === null || start > end) throw new Error("ترتیب تاریخ‌های بازه را بررسی کن.");
  const days = (end-start)/DAY+1;
  const active = new Set();
  const totals = initial();
  for (const row of rows) add(totals,sumChat(row,source,range.from,range.to,active));
  const observed = active.size > 0;
  return {from:range.from,to:range.to,days,activeDays:active.size,tasks:range.tasks,
    total:observed ? totals.total : null,
    auxiliary:observed ? (source === "codex" ? totals.input-totals.cached : totals.output) : null};
}

export function changePercent(before, after) {
  return before > 0 && after !== null ? (after-before)/before : null;
}

export function compareWindows(before, after) {
  const perDay = (window) => window.total === null ? null : window.total/window.days;
  const perTask = (window) => window.total === null || !window.tasks ? null : window.total/window.tasks;
  const daily = [perDay(before),perDay(after)];
  const tasks = [perTask(before),perTask(after)];
  return {daily,tasks, dailyChange:changePercent(...daily), taskChange:changePercent(...tasks)};
}
