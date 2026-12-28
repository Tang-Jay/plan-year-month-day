const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const changes = vm.runInNewContext(["src/wiki.js","src/removal.js"]
  .map(file=>fs.readFileSync(file,"utf8")).join("\n")+"\ntaskChanges;");

function fixture({shared=false,destination="",legacy=true}={}) {
  const plan = {text:"plan"};
  const names=["Read","Study"];
  const rows=[
    ["2028-03-01","1","16"], ["2028-03-02","0",""], ["2028-04-01",shared?"2":"","3"]
  ];
  if (destination) {
    names.push("New");
    rows[0].push(destination==="occupied" ? "0" : "");
    rows[1].push("");
    rows[2].push("9");
  }
  const row = values=>"| "+values.join(" | ")+" |";
  const log = {text:[
    "| 2028-03 | Read | 1 | 次 |","| 2028-04 | Read | 10 | 次 |",
    row(["日期",...names.map(n=>n+"（次）")]),row(["---",...names.map(()=>"---:")]),
    ...rows.map(row),"untouched | footer"
  ].join("\r\n")};
  const original=log.text;
  const vault={
    read:async file=>file.text,
    process:async(file,fn)=>{file.text=fn(file.text);}
  };
  const api=changes({
    vault,planFile:()=>plan,recordFile:()=>log,
    parseLog:text=>({legacy,names,lines:text.split("\r\n"),start:4,end:7,issues:[],
      map:new Map(rows.map(([day,...values])=>[day,[{
        fields:new Map(names.map((name,i)=>[name,{raw:values[i]}]))
      }]]))}),
    parseGoals:()=>({entries:new Map([["2028-03|Read",{i:0,amount:1}],["2028-04|Read",{i:1,amount:10}]])}),
    updatePlan:(_text,_key,_tasks,edits)=>edits.map(t=>t.name).join(", ")
  });
  const save=async(title,{second="Study",before="Read",snapshot=api.snapshot()}={})=>
    api.save("2028-03",[{name:before,goalOnly:legacy},{name:"Study"}],[{name:title},{name:second}],snapshot);
  return {save,original,plan,log,vault,api};
}

test("a legacy goal can be renamed and linked in one save",async()=>{
  const {save,original,plan,log}=fixture();
  const title="Draft[[Topic|Notes]]";
  await save(title);
  assert.equal(plan.text,title+", Study");
  assert.equal(log.text,original.replace("03 | Read","03 | Draft").replace("Read（次）","Draft（次）"));
});
test("appending a link or replacing an alias keeps the existing count key",async()=>{
  const {save,original,log}=fixture({legacy:false});
  await save("Read [[New|Alias]]",{before:"Read [[Old]]"});
  assert.equal(log.text,original);
});
test("renaming a linked task splits a shared column and keeps zero distinct from missing",async()=>{
  const {save,log}=fixture({shared:true,legacy:false});
  await save("New",{before:"Read [[Old]]"});
  const lines=log.text.split("\r\n");
  assert.equal(lines[0],"| 2028-03 | New | 1 | 次 |");
  assert.equal(lines[1],"| 2028-04 | Read | 10 | 次 |");
  assert.equal(lines[2],"| 日期 | Read（次） | Study（次） | New（次） |");
  assert.equal(lines[3],"| --- | ---: | ---: | ---: |");
  assert.equal(lines[4],"| 2028-03-01 |  | 16 | 1 |");
  assert.equal(lines[5],"| 2028-03-02 |  |  | 0 |");
  assert.equal(lines[6],"| 2028-04-01 | 2 | 3 |  |");
  assert.equal(lines[7],"untouched | footer");
});
test("a destination column used only in another month is reusable",async()=>{
  const {save,log}=fixture({shared:true,destination:"other"});
  await save("New");
  assert.ok(log.text.includes("| 2028-03-02 |  |  | 0 |"));
  assert.ok(log.text.includes("| 2028-04-01 | 2 | 3 | 9 |"));
});
test("a target containing even a zero count prevents both writes",async()=>{
  const {save,original,plan,log}=fixture({destination:"occupied"});
  await assert.rejects(save("New"),/已有/);
  assert.equal(log.text,original);
  assert.equal(plan.text,"plan");
});
test("swapping two tasks reads both values from the original row",async()=>{
  const {save,log}=fixture({shared:true});
  await save("Study",{second:"Read"});
  assert.ok(log.text.includes("| 2028-03-01 | 16 | 1 |"));
  assert.ok(log.text.includes("| 2028-03-02 |  | 0 |"));
  assert.ok(log.text.includes("| 2028-04-01 | 2 | 3 |"));
});
test("a stale log or failed log write leaves the old plan in place",async()=>{
  const {save,original,plan,log,vault,api}=fixture();
  const snapshot=await api.snapshot();
  log.text+="updated";
  await assert.rejects(save("New",{snapshot}),/已变动/);
  assert.equal(plan.text,"plan");
  log.text=original;
  const process=vault.process;
  vault.process=async(file,fn)=>{if(file===log)throw Error("write failed");await process(file,fn);};
  await assert.rejects(save("New"),/write failed/);
  assert.equal(log.text,original);
  assert.equal(plan.text,"plan");
});
