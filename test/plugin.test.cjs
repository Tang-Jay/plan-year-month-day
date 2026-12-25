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
  vm.runInNewContext(source+"\nObject.assign(module,{parseSettings,createNotes,monthSubjectNames,calendarYears,calendarSelection,defaults:DEFAULTS});",context);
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
  const {monthSubjectNames}=run();
  const plan=new Map([["2028-03",[{name:"reading"}]],["2028-04-02",[{name:"writing"}]]]);
  const goals=new Map([["2028-02|writing",{}],["2028-02|reading",{}],["2028-03|reading",{}]]);
  assert.deepEqual([...monthSubjectNames(plan,"2028-02",goals)],["writing"]);
  assert.deepEqual([...monthSubjectNames(plan,"2028-03",goals)],["reading"]);
  assert.deepEqual([...monthSubjectNames(plan,"2028-04",goals)],[]);
  assert.deepEqual([...monthSubjectNames(plan,"2028-02",null)],[]);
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
