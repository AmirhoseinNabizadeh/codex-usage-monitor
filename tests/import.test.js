import test from "node:test";
import assert from "node:assert/strict";
import {summarize,mergeChats,parseConversations} from "../src/chatgpt.js";

const stamp=Date.UTC(2026,11,22)/1000;
const data={
  id:"demo",title:"بررسی ورودی",current_node:"visible",create_time:stamp,update_time:stamp,
  mapping:{
    root:{parent:null},
    user:{parent:"root",message:{author:{role:"user"},content:{parts:["سلام",{asset_pointer:"sample"}]}}},
    tool:{parent:"user",message:{author:{role:"assistant"},recipient:"python",content:{parts:["ignore"]}}},
    visible:{parent:"tool",message:{author:{role:"assistant"},recipient:"all",create_time:stamp+86400,content:{parts:["جواب"]}}},
    abandoned:{parent:"user",message:{author:{role:"assistant"},content:{parts:["پاسخ قبلی"]}}},
  }
};
test("counts the visible selected branch and buckets each message by UTC day",()=>{
  const counted=summarize(data,s=>s.length);
  assert.equal(counted.count,2);
  assert.deepEqual(counted.days,{"2026-12-22":[4,0],"2026-12-23":[0,4]});
});
test("handles malformed graphs, missing branches and literal token markers",()=>{
  assert.equal(summarize({...data,current_node:"x",mapping:{x:{parent:"x",message:{}}}}),null);
  const special=structuredClone(data);
  special.mapping.user.message.content.parts=["verbatim <|endoftext|>"];
  assert.ok(summarize(special).days["2026-12-22"][0]>1);
  assert.equal(parseConversations({conversations:[data,{id:"broken"}]}).skipped,1);
});
test("deduplicates exports and keeps the most recent revision",()=>{
  const current=summarize(data),old={...current,updated:current.updated-10,title:"old"};
  assert.deepEqual(mergeChats([current],[old]),[current]);
});
