const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const taskChanges = vm.runInNewContext(fs.readFileSync("src/removal.js","utf8")+"\ntaskChanges;");
const original = [
  "| 2027-03 | A | 12 | 次 |",
  "| 2027-04 | A | 15 | 次 |",
  "| 2027-03-01 | 3 | 5 |",
  "| 2027-03-02 | 0 | 4 |",
  "| 2027-04-01 | 5 | 9 |",
  "Keep | unrelated content."
].join("\r\n");

function setup() {
  const plan = {text:"A, B"}, log = {text:original};
  const vault = {
    read:async file=>file.text,
    process:async(file,fn)=>{file.text=fn(file.text);}
  };
  const api=taskChanges({
    vault, planFile:()=>plan, recordFile:()=>log,
    parseLog:text=>{
      const lines=text.split("\r\n");
      const map=new Map([2,3,4].map(i=>[lines[i].split("|")[1].trim(),[{i,line:lines[i]}]]));
      return {lines,map,issues:[],names:["A","B"]};
    },
    parseGoals:()=>({entries:new Map([["2027-03|A",{i:0}],["2027-04|A",{i:1}]])}),
    updatePlan(text){if(text!=="A, B")throw Error("stale plan");return "B";}
  });
  const remove=(snapshot,key="2027-03")=>api.save(key,[{name:"A"},{name:"B"}],[{remove:true},{name:"B"}],snapshot);
  return {api,plan,log,vault,remove};
}
test("count saves touch only changed files and preflight a mixed edit before writing",async()=>{
  const {api,plan,log,vault}=setup();
  const writes=[], process=vault.process;
  vault.process=async (file,fn)=>{writes.push(file);return process(file,fn);};
  const save=(edits,change)=>api.saveCounts("2027-03-02",[],edits,change);
  await save(null,null);
  await assert.rejects(save([{}],()=>{throw Error("bad count");}),/bad count/);
  assert.deepEqual(writes,[]);
  await save(null,text=>text+"updated");
  assert.deepEqual(writes,[log]);
  await save([{}],null);
  assert.deepEqual(writes,[log,plan]);
  assert.equal(plan.text,"B");
  assert.equal(log.text,original+"updated");
});
test("mixed count saves reject stale plans and compensate after concurrent log changes",async()=>{
  const {api,plan,log,vault}=setup();
  const save=()=>api.saveCounts("2027-03-02",[],[{}],text=>text+"updated");
  plan.text="edited";
  await assert.rejects(save(),/stale plan/);
  assert.equal(log.text,original);
  plan.text="A, B";
  const process=vault.process;
  vault.process=async (file,fn)=>{if(file===log)log.text="external";return process(file,fn);};
  await assert.rejects(save(),/已变动/);
  assert.equal(plan.text,"A, B");
  assert.equal(log.text,"external");
  vault.process=process;
  await save();
  assert.equal(plan.text,"B");
  assert.equal(log.text,"externalupdated");
});
test("monthly removal clears zero, positive counts and only the matching target",async()=>{
  const {api,plan,log,remove}=setup();
  await remove(api.snapshot());
  assert.equal(plan.text,"B");
  assert.equal(log.text,original.split("\r\n").slice(1).join("\r\n")
    .replace("01 | 3 |","01 |  |").replace("02 | 0 |","02 |  |"));
});
test("removal on a fixed date never opens the log",async()=>{
  const {log,remove,vault}=setup();
  vault.read=async()=>{throw Error("unexpected read");};
  await remove(null,"2027-03-01");
  assert.equal(log.text,original);
});
test("removing a legacy monthly task validates the plan but only writes the log",async()=>{
  const plan={text:"Plan"}, log={text:original}, writes=[];
  const vault={
    read:async f=>f.text,
    process:async(f,fn)=>{writes.push(f); f.text=fn(f.text);}
  };
  const api=taskChanges({vault,planFile:()=>plan,recordFile:()=>log,
    parseLog:text=>({legacy:true,lines:text.split("\r\n"),issues:[],names:["A","B"],map:new Map()}),
    parseGoals:()=>({entries:new Map([["2027-03|A",{i:0}]])}),
    updatePlan(text){if(text !== "Plan") throw Error("stale plan");return text;}
  });
  const remove=()=>api.save("2027-03",[{name:"A",done:false,goalOnly:true}],
    [{remove:true},{name:"",done:false}],api.snapshot());
  plan.text="edited";
  await assert.rejects(remove(),/stale plan/);
  assert.equal(log.text,original);
  plan.text="Plan";
  await remove();
  assert.deepEqual(writes,[log]);
  assert.equal(log.text,original.split("\r\n").slice(1).join("\r\n"));
});
test("stale counts prevent both writes",async()=>{
  const {api,plan,log,remove}=setup();
  const before=await api.snapshot();
  log.text+="updated";
  await assert.rejects(remove(before),/已变动/);
  assert.equal(plan.text,"A, B");
  assert.equal(log.text,original+"updated");
});
test("a failed second write restores the plan",async()=>{
  const {api,plan,log,remove,vault}=setup();
  const process=vault.process;
  vault.process=async(f,fn)=>{if(f===log) throw Error("write failed");return process(f,fn);};
  await assert.rejects(remove(api.snapshot()),/write failed/);
  assert.equal(plan.text,"A, B");
  assert.equal(log.text,original);
});
test("rollback never overwrites a concurrent edit",async()=>{
  const {api,plan,log,remove,vault}=setup();
  const process=vault.process;
  vault.process=async(f,fn)=>{
    if(f===log){plan.text="another edit";throw Error("write failed");}
    return process(f,fn);
  };
  await assert.rejects(remove(api.snapshot()),/未能自动还原/);
  assert.equal(plan.text,"another edit");
  assert.equal(log.text,original);
});
