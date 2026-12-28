const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {createMonthOrder,moveSubject,bindSubjectOrder} = vm.runInNewContext(
  fs.readFileSync("src/order.js","utf8")+"\n({createMonthOrder,moveSubject,bindSubjectOrder})"
);
const config={tasks:"Task.md",records:"Log.md",presets:"Reading=22"};
const month="2026-12";
const tasks=[{name:"Draft [[Plan|Note]]",key:month,done:true},{name:"Reading",key:month,goalOnly:true},{name:"Other",key:month}];
const names=tasks.map(t=>t.name);
const plan=new Map([[month,tasks],["2027-01",tasks],["2026-12-28",tasks]]);
const titles=items=>Array.from(items.get(month),t=>t.name);

test("sorting keeps a linked task and a goal from the log intact across reloads",async()=>{
  let saved, refreshes=0;
  const order=createMonthOrder({...config,other:"keep"},async data=>{saved=data;});
  const stop=order.subscribe(()=>{refreshes++;});
  const moved=moveSubject(tasks,0,2);
  await order.set(config,month,moved);
  stop();
  const restored=createMonthOrder(saved,async()=>{}).apply(config,plan);
  assert.equal(refreshes,1);
  assert.deepEqual(titles(restored),[names[1],names[2],names[0]]);
  assert.equal(restored.get(month)[0].goalOnly,true);
  assert.equal(restored.get(month)[2].done,true);
  assert.equal(restored.get(month)[2].colorIndex,0);
  assert.deepEqual(titles(plan),names);
  assert.equal(restored.get("2027-01"),tasks);
  assert.equal(restored.get("2026-12-28"),tasks);
  assert.deepEqual(titles(order.apply({...config,records:"Other.md"},plan)),names);
  assert.equal(saved.other,"keep");
  await order.set(config,month,names);
  assert.equal(refreshes,1);
});

test("new tasks append and an edited list can retain the renamed task's position",async()=>{
  let saved;
  const order=createMonthOrder(null,async data=>{saved=data;});
  await order.set(config,month,names,true);
  assert.equal(saved,undefined);
  await order.set(config,month,moveSubject(tasks,2,0));
  const more=new Map([[month,[{name:"New"},...tasks]]]);
  assert.deepEqual(titles(order.apply(config,more)),[names[2],names[0],names[1],"New"]);
  await order.set(config,month,["Renamed",names[1],"New"],true);
  const edited=new Map([[month,[{name:"New"},tasks[1],{name:"Renamed"}]]]);
  assert.deepEqual(titles(order.apply(config,edited)),["Renamed",names[1],"New"]);
  await order.set(config,month,[],true);
  assert.deepEqual(titles(order.apply(config,edited)),titles(edited));
});

test("a write failure does not change the sort and later settings saves keep the order",async()=>{
  let fail=true,saved;
  const order=createMonthOrder(config,async data=>{if(fail)throw Error("full");saved=data;});
  const moved=moveSubject(tasks,1,0);
  await assert.rejects(order.set(config,month,moved),/full/);
  assert.deepEqual(titles(order.apply(config,plan)),names);
  fail=false;
  await Promise.all([order.set(config,month,moved),order.saveSettings({...config,presets:""})]);
  assert.equal(saved.presets,"");
  assert.deepEqual(titles(createMonthOrder(saved).apply(config,plan)),moved);
  assert.equal(moveSubject(tasks,0,-1),null);
  assert.equal(moveSubject(tasks,2,3),null);
  assert.equal(moveSubject(tasks,1,1),null);
});

test("dragging a handle targets the new row and cancels on Escape or pointer loss",async()=>{
  function element() {
    const events=new Map();
    return {classList:new Set(),focus(){},setAttribute(){},prepend(child){this.handle=child;},
      setPointerCapture(){},hasPointerCapture(){return true;},releasePointerCapture(){},
      addEventListener(name,fn){events.set(name,fn);},
      send(name,event){events.get(name)({button:0,pointerId:1,isPrimary:true,...event});}};
  }
  const rows=tasks.map((_,i)=>({cells:[element()],classList:{add(){},remove(){}},
    getBoundingClientRect:()=>({bottom:50*(i+1)})}));
  const moves=[];
  bindSubjectOrder({rows,isConnected:true,ownerDocument:{createElement:element}},tasks,(a,b)=>moves.push([a,b]));
  const label=rows[0].cells[0],handle=label.handle;
  function start() {
    label.send("pointerdown",{target:handle,clientY:20});
    handle.send("pointermove",{clientY:125});
  }
  start();
  handle.send("keydown",{key:"Escape"});
  handle.send("pointerup");
  start();
  handle.send("pointercancel");
  handle.send("pointerup");
  start();
  handle.send("lostpointercapture");
  handle.send("pointerup");
  assert.deepEqual(moves,[]);
  start();
  handle.send("pointerup");
  await Promise.resolve();
  handle.send("keydown",{key:"ArrowDown",preventDefault(){},stopPropagation(){}});
  assert.deepEqual(moves,[[0,2],[0,1]]);
});
