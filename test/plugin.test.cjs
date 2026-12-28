const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("main.js","utf8");
class TFile { constructor(path){this.path=path;} }
class TFolder extends TFile {}
class Plugin {
  async loadData() { return null; }
  addSettingTab() {}
  addRibbonIcon(icon,title,callback) { this.ribbon = {icon,title,callback}; }
  registerView(name,factory){ this.factory = factory; }
  addCommand(command){ this.commands.push(command); }
  registerMarkdownCodeBlockProcessor(id,render){this.code=id;this.render=render;}
}
function run() {
  const api = {Plugin,ItemView:class{},PluginSettingTab:class{},MarkdownRenderChild:class{},TFile,TFolder,normalizePath:p=>p};
  const context = {module:{},require:name=>{assert.equal(name,"obsidian");return api;}};
  vm.runInNewContext(source+"\nObject.assign(module,{parseSettings,createNotes,withMonthlyGoals,calendarYears,calendarSelection,monthlyTotal,taskCompleted,datedProgress,parseDatedTitle,datedMarker,datedAmounts,updateDatedAmounts,countChanges,defaults:DEFAULTS});",context);
  return context.module;
}
test("load without reading notes or loading other plugins",async()=>{
  const {exports:Board}=run();
  const plugin = new Board();
  plugin.commands=[];
  await plugin.onload();
  assert.equal(plugin.code,"plan-ymd");
  assert.equal(plugin.commands.length,2);
  assert.equal(plugin.ribbon.icon,"chart-pie");
  const view=plugin.factory({});
  assert.equal(view.getViewType(),"plan-year-month-day-view");
  assert.equal(view.getDisplayText(),"任务看板");
  assert.equal(view.getIcon(),plugin.ribbon.icon);
  assert.equal(plugin.ribbon.title,"打开任务看板");
  const command=plugin.commands.find(c=>c.id==="open-board");
  assert.equal(command.name,plugin.ribbon.title);
  assert.equal(command.icon,plugin.ribbon.icon);
  assert.equal(command.callback,plugin.ribbon.callback);
  let inserted;
  const insert=plugin.commands.find(c=>c.id==="insert-board");
  assert.equal(insert.name,"插入任务看板");
  insert.editorCallback({getCursor(){return 0;},replaceRange(s){inserted=s;}});
  assert.match(inserted,/plan-ymd\nall/);
  let error;
  plugin.render("..", {createEl(tag,args){error=args.text;}}, {});
  assert.ok(error);
  plugin.onunload();
});
test("reject ambiguous, hidden, absolute, or duplicate paths",()=>{
  const {parseSettings,defaults}=run();
  for(const tasks of ["../data.md",".settings/data.md","/tmp/file.md","a\\b.md","a/./b.md","a//b.md","doc.txt",defaults.records.toUpperCase().slice(0,-3)+".md"]) {
    assert.throws(()=>parseSettings({...defaults,tasks}));
  }
  assert.throws(()=>parseSettings({...defaults,records:defaults.tasks}));
  assert.throws(()=>parseSettings({...defaults,presets:"A=0"}));
  assert.throws(()=>parseSettings({...defaults,presets:"数学３=15\n数学三=29"}));
  const cfg=parseSettings({...defaults,presets:"题=12\n模拟题=23"});
  assert.equal(cfg.rules[0].amount,23);
});
test("explicit setup creates only missing data files and is idempotent",async()=>{
  const {parseSettings,createNotes,defaults}=run();
  const cfg=parseSettings(defaults);
  const files=new Map(), writes=[];
  const vault = {
    getAbstractFileByPath:p=>files.get(p),
    async createFolder(p){files.set(p,new TFolder(p));},
    async create(p,s){assert(!files.has(p)); files.set(p,new TFile(p)); writes.push([p,s]);}
  };
  const existing = new TFile(cfg.tasks);
  files.set(cfg.tasks,existing);
  await createNotes(vault,cfg);
  await createNotes(vault,cfg);
  assert.equal(writes.length,1);
  assert.equal(writes[0][0],cfg.records);
  assert.match(writes[0][1],/## 每日记录\n\n\| 日期 \|/);
  assert.equal(files.get(cfg.tasks),existing);
});

test("board styles avoid expensive relational selectors and forced overrides",()=>{
  const css=fs.readFileSync("styles.css","utf8").replace(/\/\*[\s\S]*?\*\//g,"");
  assert.doesNotMatch(css, /!\s*important\b/i);
  assert.doesNotMatch(css, /:has\s*\(/i);
});

test("legacy goals stay local to their month and never override an explicit schedule",()=>{
  const {withMonthlyGoals,calendarYears}=run();
  const plan=new Map([["2028-03",[{name:"reading"}]],["2028-04-02",[{name:"writing"}]]]);
  const goals=new Map([["2028-02|writing",{}],["2028-02|reading",{}],["2028-03|reading",{}]]);
  const visible=withMonthlyGoals(plan,goals,new Map());
  assert.deepEqual({...visible.get("2028-02")[0]},{key:"2028-02",name:"writing",done:false,goalOnly:true});
  assert.equal(visible.get("2028-02").length,1);
  assert.deepEqual(visible.get("2028-03"),plan.get("2028-03"));
  assert.equal(visible.has("2028-04"),false);
  assert.deepEqual({...calendarYears(visible).get(2028)},{monthly:2,dated:1});
  assert.equal(plan.has("2028-02"),false);
  assert.equal(withMonthlyGoals(plan,null,new Map()),plan);
});

test("all panels get the linked task once, followed by unscheduled study goals",()=>{
  const {withMonthlyGoals,taskCompleted}=run();
  const key="2028-03", name="Writing [[Notes|Draft]]";
  const plan=new Map([[key,Object.freeze([{key,name,done:false}])]]);
  const goals=new Map(["Writing","Study","Exercise"].map(n=>[key+"|"+n,{}]));
  const tasks=withMonthlyGoals(plan,goals,new Map()).get(key);
  assert.deepEqual(Array.from(tasks,t=>t.name),[name,"Study","Exercise"]);
  const reached=()=>new Set([name,"Exercise"]);
  assert.deepEqual(Array.from(tasks,t=>taskCompleted(t,reached)),[true,false,true]);
  assert.equal(plan.get(key).length,1);
  assert.equal(tasks[0].done,false);
  assert.equal(tasks[2].done,false);
});

test("calendar and monthly grid use the same totals including zero, missing and future dates",()=>{
  const {monthlyTotal}=run();
  const values=[{value:2},{kind:"missing"},{value:0},{value:3},{kind:"future"}];
  const dates=[0,1,2,3,4], read=i=>values[i], running=[];
  assert.equal(monthlyTotal(dates,read,(_date,_reading,total)=>running.push(total)),5);
  assert.deepEqual(running,[2,2,2,5,5]);
  assert.equal(monthlyTotal(dates,read),5);
  values[3]={value:1};
  assert.equal(monthlyTotal(dates,read),3);
});

test("automatic completion is scoped to a monthly task and leaves manual state alone",()=>{
  const {taskCompleted}=run();
  const month="2028-03", task=Object.freeze({name:"Reading [[Notes]]",key:month,done:false});
  const reached=new Set([task.name]);
  const lookup=key=>key===month ? reached : new Set();
  assert.equal(taskCompleted(task,lookup),true);
  assert.equal(taskCompleted({...task,key:"2028-03-05"},lookup),false);
  assert.equal(taskCompleted({...task,key:"2028-04"},lookup),false);
  assert.equal(taskCompleted({...task,name:"Other"},lookup),false);
  reached.clear();
  assert.equal(taskCompleted(task,lookup),false);
  assert.equal(taskCompleted({...task,done:true},lookup),true);
  assert.equal(taskCompleted({...task,key:"2028-03-05",done:true},lookup),true);
});

test("daily cards show only the selected day's one-off tasks, independent of monthly counts",()=>{
  const {datedProgress}=run();
  const key="2028-02-29", name="Review [[Notes|draft]]";
  const first={key,name,done:false}, second={key,name,done:true};
  const items=new Map([
    ["2028-02",[{key:"2028-02",name,done:true}]],
    [key,[first,second]],
    ["2028-03-01",[{key:"2028-03-01",name,done:true}]]
  ]);
  const ratios=date=>Array.from(datedProgress(items,date),r=>[r.value,r.goal.amount]);
  assert.deepEqual(ratios("2028-02"),[]);
  assert.deepEqual(ratios("2028-02-28"),[]);
  assert.deepEqual(ratios(key),[[0,1],[1,1]]);
  assert.equal(datedProgress(items,key)[0].task,first);
  first.done=true;
  assert.deepEqual(ratios(key),[[1,1],[1,1]]);
  first.done=false;
  assert.deepEqual(ratios(key),[[0,1],[1,1]]);
  assert.deepEqual(ratios("2028-03-01"),[[1,1]]);
});

test("a monthly grid keeps one row per dated task with an editor index local to that day",()=>{
  const {datedProgress}=run();
  const keys=["2028-02-01","2028-02-02","2028-02-29"];
  const task=(key,done=false)=>({key,name:"Report",done});
  const items=new Map([
    ["2028-03-01",[task("2028-03-01")]],
    ["2028-02",[task("2028-02",true)]],
    [keys[2],[task(keys[2])]],
    [keys[0],[task(keys[0]),task(keys[0],true)]]
  ]);
  const rows=keys.flatMap(key=>datedProgress(items,key));
  assert.deepEqual(rows.map(r=>[r.task.key,r.index,r.value,r.goal.amount]),[
    [keys[0],0,0,1],[keys[0],1,1,1],[keys[2],0,0,1]
  ]);
  for (const {task,index} of rows) assert.equal(items.get(task.key)[index],task);
});

test("raising, lowering and resetting a dated target preserves actual counts and aliases",()=>{
  const {datedAmounts,updateDatedAmounts,datedMarker,parseDatedTitle}=run();
  const name="Review [[Project#Draft|copy]]", key="2028-02-29";
  let task={name,key,done:true};
  function roundTrip(change,value,amount,done) {
    task=updateDatedAmounts(task,change);
    const marker=datedMarker(task);
    task={...parseDatedTitle(task.name+marker),key,done:task.done};
    assert.equal(task.name,name);
    assert.equal(task.done,done);
    assert.equal(datedAmounts(task).value,value);
    assert.equal(datedAmounts(task).goal.amount,amount);
    return marker;
  }
  assert.equal(datedMarker(task),"");
  roundTrip({amount:5},1,5,false);
  roundTrip({value:3},3,5,false);
  roundTrip({amount:3},3,3,true);
  roundTrip({amount:1},3,1,true);
  roundTrip({amount:6},3,6,false);
  roundTrip({value:0},0,6,false);
  assert.equal(roundTrip({amount:1},0,1,false),"");
});

test("checkbox and title edits retain the scheduled goal without affecting a same-name sibling",()=>{
  const {datedProgress,updateDatedAmounts,datedMarker,parseDatedTitle}=run();
  const key="2027-06-02", first={key,name:"Task",done:false};
  const second=updateDatedAmounts(first,{amount:4,value:2});
  const read=done=>({key,done,...parseDatedTitle("Renamed"+datedMarker({...second,done}))});
  const values=t=>Array.from(datedProgress(new Map([[key,[first,t]]]),key),r=>[r.value,r.goal.amount]);
  assert.deepEqual(values(second),[[0,1],[2,4]]);
  assert.deepEqual(values(read(true)),[[0,1],[4,4]]);
  assert.deepEqual(values({...read(true),done:false}),[[0,1],[0,4]]);
  assert.equal(read(false).name,"Renamed");
});

test("invalid dated targets and completion counts are rejected",()=>{
  const {updateDatedAmounts,parseDatedTitle}=run();
  for(const amount of [0,-1,0.5,Infinity,NaN,Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>updateDatedAmounts({done:false},{amount}),/正整数/);
  for(const value of [-1,0.5,NaN,Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>updateDatedAmounts({done:false},{value}),/正整数/);
  assert.throws(()=>parseDatedTitle("Task <!-- pymd-day:1/0 -->"),/日任务/);
  assert.equal(parseDatedTitle("Review <!-- comment -->").name,"Review <!-- comment -->");
});

test("daily and cumulative inputs share one dated count and keep same-name tasks separate",()=>{
  const {countChanges}=run();
  const task={key:"2027-03-12",name:"Read [[Note|title]]",done:false,dayCount:2,dayGoal:5};
  const tasks=[task,{...task}];
  for (const cumulative of [false,true]) {
    const {edits,monthlyChanged}=countChanges(tasks,["","5"],["16"],["16"],cumulative);
    assert.equal(monthlyChanged,false);
    assert.equal(edits[0],task);
    assert.equal(edits[1].dayCount,5);
    assert.equal(edits[1].done,true);
    assert.equal(countChanges(edits,["2","5"],[],[],cumulative).edits,null);
    const reset=countChanges(edits,["","0"],["18"],["16"],cumulative);
    assert.equal(reset.monthlyChanged,true);
    assert.equal(reset.edits[1].done,false);
    assert.equal(reset.edits[1].dayCount,0);
    assert.equal(reset.edits[1].dayGoal,5);
  }
});

test("dated count forms reject invalid entries and preserve blank totals",()=>{
  const {countChanges}=run();
  const tasks=[{name:"Read",done:false}];
  for (const bad of ["-1","1.5","9007199254740992","1e1","no"])
    assert.throws(()=>countChanges(tasks,[bad],["1"],[""],false),/日任务/);
  assert.throws(()=>countChanges(tasks,[""],[],[],true),/至少填写/);
  assert.equal(countChanges(tasks,["2"],["","8"],["1","8"],true).monthlyChanged,false);
  assert.equal(countChanges(tasks,["2"],["","8"],["1","8"],false).monthlyChanged,true);
  assert.equal(countChanges(tasks,[""],["8"],["7"],false).edits,null);
});

test("annual view counts dated and monthly tasks without counting week or year headings",()=>{
  const {calendarYears,calendarSelection}=run();
  const years=calendarYears(new Map([
    ["2027-12-18",[{done:false}]],["2027-01",[{},{},{done:true}]],
    ["2026-12",[]],["2026",[{}]],["W:2026-12-21",[{}]],["2025-11",[{}]]
  ]));
  assert.deepEqual([...years.keys()],[2025,2027]);
  assert.equal(years.get(2027).monthly,3);
  assert.equal(years.get(2027).dated,1);
  assert.equal(calendarSelection(years,2026),2027);
  assert.equal(calendarSelection(years,2025),2025);
  assert.equal(calendarSelection(years,2028),2027);
  assert.equal(calendarSelection(years,2026,undefined,2024),2024);
  assert.equal(calendarSelection(new Map(),2026),2026);
});

test("follow a newly scheduled task across years and preserve navigation on ordinary reloads",()=>{
  const {calendarYears,calendarSelection}=run();
  const prev=calendarYears(new Map([["2026-02",[{}]]]));
  const plan=new Map([["2026-02",[{done:true}]], ["2028-02-29",[{}]]]);
  const next=calendarYears(plan);
  assert.equal(calendarSelection(next,2026,prev,2026),2028);
  assert.equal(calendarSelection(next,2026,next,2025),2025);
  assert.equal(calendarSelection(prev,2026,next,2025),2025);
  plan.set("2028-07",[{}]);
  assert.equal(calendarSelection(calendarYears(plan),2026,next,2026),2028);
  plan.set("2030-04",[{}]);
  assert.equal(calendarSelection(calendarYears(plan),2026,next,2026),2026);
});
