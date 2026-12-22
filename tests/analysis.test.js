import test from "node:test";
import assert from "node:assert/strict";
import {rankUsage, usageSignals, measureWindow, compareWindows, scopeRows} from "../web/analysis.js";

const dated = (date,total,cache=0,output=0) => ({[date]:[total-output,cache,0,output,0,total]});
const row = (id, project, days) => ({id, title:id, project, projectName:project, days});
const dataset = [
  row("one","large",{...dated("2026-12-19",40000,12000,4000),...dated("2026-12-21",15000,10000,1000)}),
  row("two","large",dated("2026-12-19",10000,9000,500)),
  row("three","small",dated("2026-12-20",3000)),
];

test("ranks projects and chats within the range and keeps cache in input",()=>{
  const rank=rankUsage(dataset,"codex","2026-12-19","2026-12-20");
  assert.equal(rank.totals.total,53000);
  assert.equal(rank.totals.cached,21000);
  assert.equal(rank.activeDays,2);
  assert.deepEqual(rank.projects.map(r=>[r.id,r.total,r.chats]),[["large",50000,2],["small",3000,1]]);
  assert.deepEqual(rank.chats.map(r=>r.id),["one","two","three"]);
  assert.deepEqual(usageSignals(rank,"codex").map(s=>s.kind),["concentration","uncached"]);
  assert.deepEqual(scopeRows(dataset,{kind:"chat",id:"one"}).map(r=>r.id),["one"]);
});

test("compares unequal periods per calendar day and per completed task",()=>{
  const rows=scopeRows(dataset,{kind:"project",id:"large"});
  const before=measureWindow(rows,"codex",{from:"2026-12-19",to:"2026-12-20",tasks:2});
  const after=measureWindow(rows,"codex",{from:"2026-12-21",to:"2026-12-21",tasks:1});
  assert.deepEqual([before.total,before.auxiliary,before.days,before.activeDays],[50000,24500,2,1]);
  assert.deepEqual([after.total,after.auxiliary,after.days],[15000,4000,1]);
  assert.deepEqual(compareWindows(before,after),{daily:[25000,15000],tasks:[25000,15000],dailyChange:-.4,taskChange:-.4});
});

test("does not interpret missing activity as zero consumption or calculate a false saving",()=>{
  const empty=measureWindow(dataset,"codex",{from:"2026-12-22",to:"2026-12-23",tasks:null});
  assert.deepEqual([empty.total,empty.auxiliary,empty.days,empty.activeDays],[null,null,2,0]);
  assert.equal(compareWindows(empty,empty).dailyChange,null);
  assert.throws(()=>measureWindow(dataset,"codex",{from:"2026-02-30",to:"2026-03-01"}));
});

test("keeps estimates and undated text separate from dated comparisons",()=>{
  const chat=[row("gpt","small",{"2026-12-19":[100,1200],undated:[10,20]})];
  const rank=rankUsage(chat,"chatgpt");
  assert.equal(rank.totals.total,1330);
  assert.equal(rank.totals.cached,0);
  assert.equal(usageSignals(rank,"chatgpt")[0].kind,"assistant");
  const window=measureWindow(chat,"chatgpt",{from:"2026-12-19",to:"2026-12-19",tasks:null});
  assert.deepEqual([window.total,window.auxiliary],[1300,1200]);
});
