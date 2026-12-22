const groupA="a".repeat(64), groupB="b".repeat(64);
const day=(offset)=>new Date(Date.now() - offset*86400000).toISOString().slice(0,10);
const codex=(total,cached,out)=>[total-out,cached,0,out,0,total];
const sessions = [
  {id:"demo-codex-1",title:"آزمون و اصلاح جست‌وجو",project:groupA,project_name:"فروشگاه نمونه",
   days:{[day(10)]:codex(120000,65000,22000),[day(8)]:codex(110000,62000,19000),[day(3)]:codex(70000,50000,10000),[day(1)]:codex(42000,28000,7000)}},
  {id:"demo-codex-2",title:"بررسی گزارش هفتگی",project:groupB,project_name:"گزارش نمونه",
   days:{[day(9)]:codex(46000,24000,7500),[day(4)]:codex(38000,21000,5000),[day(0)]:codex(29000,15000,4200)}},
];
const chats = [
  {id:"demo-gpt-1",title:"خلاصهٔ بازخورد مشتریان",days:{[day(9)]:[220,1200],[day(4)]:[300,1800],[day(1)]:[250,850]}},
  {id:"demo-gpt-2",title:"طرح گزارش هفتگی",days:{[day(7)]:[350,1100],[day(2)]:[180,620]}},
];
const links = [[chats[0].id,{id:groupA,name:"فروشگاه نمونه"}],[chats[1].id,{id:groupB,name:"گزارش نمونه"}]];
export const demoData = {sessions,chats,links};
