const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const wiki = vm.runInNewContext(fs.readFileSync("src/wiki.js","utf8")+
  "\n({wikiAt,wikiParts,wikiLabel,linkSuggestions,linkedCountKeys})");

test("link insertion replaces only the token at the caret, preserving aliases and following text",()=>{
  const at=(before,after="")=>{
    const q=wiki.wikiAt(before+after,before.length);
    return before.slice(0,q.start)+"[[Note"+q.suffix+"]]"+(before+after).slice(q.end);
  };
  assert.equal(at("Write [["," today"),"Write [[Note]] today");
  assert.equal(at("[[A]] [[N","otice#Heading|Label]] after"),"[[A]] [[Note#Heading|Label]] after");
  assert.equal(at("[[N","]]"),"[[Note]]");
  assert.equal(at("[[N","]"),"[[Note]]");
  for(const s of ["regular","[","[[A]]","[[A|foo","[[A]] b[", "x[[a]"]) assert.equal(wiki.wikiAt(s,s.length),null);
});
test("links as content, headings, paths, aliases, multiple and unfinished links",()=>{
  const title="Prepare [[one/Example#Draft|copy]] and [[two/Notes]] <b> [[";
  assert.equal(wiki.wikiLabel(title),"Prepare copy and Notes <b> [[");
  assert.equal(wiki.wikiParts(title)[1].target,"one/Example#Draft");
  assert.equal(wiki.wikiLabel("[[Page#Work]]"),"Page#Work");
});
test("suggestions handle recent files, aliases, ambiguous paths, attachments and headings",()=>{
  const files=["A/Topic.md","B/Topic.md","Other.md","Index.pdf"].map((path,i)=>({
    path,name:path.split("/").pop(),basename:path.split("/").pop().split(".")[0],
    extension:path.split(".").pop(),stat:{mtime:i}
  }));
  const app={
    vault:{
      getFileByPath:path=>files.find(f=>f.path===path),
      getFolderByPath:path=>path==="B"?{isRoot:()=>false,children:[files[1]]}:null
    },
    workspace:{getLastOpenFiles:()=>["Other.md"]},
    metadataCache:{
      getCache:path=>path==="Tasks.md"?{links:[{link:"Index.pdf"},{link:"Other#第一章"}]}:null,
      getFileCache:f=>f===files[2]?{frontmatter:{aliases:["别名"]},headings:[{heading:"第一章"}]}:null,
      fileToLinktext:f=>f.extension==="md"?f.basename:f.name,
      getFirstLinkpathDest:path=>files.find(f=>f.basename===path||f.path===path)
    }
  };
  const state={};
  const find=q=>wiki.linkSuggestions(app,"Tasks.md",q,state);
  assert.equal(find("")[0].link,"Other");
  assert.equal(find("别名")[0].alias,"别名");
  assert.equal(find("other")[0].link,"Other");
  assert.equal(find("B/To")[0].link,"B/Topic");
  assert.equal(find("Other#一")[0].link,"Other#第一章");
  assert.equal(find("index")[0].link,"Index.pdf");
  assert.equal(find("none").length,0);
});
test("a link query only touches recent, referenced, exact or explicitly scoped targets",()=>{
  const note=path=>({path,name:path.split("/").pop(),basename:path.split("/").pop().slice(0,-3),extension:"md",stat:{mtime:0}});
  const recent=note("Draft.md"), linked=note("Work/Plan.md"), exact=note("Elsewhere/Final.md"), other=note("Work/Report.md");
  const touched=[], folders=[], refs=[];
  const app={
    vault:{
      getFileByPath:path=>path===recent.path?recent:null,
      getFolderByPath:path=>{
        folders.push(path);
        return {isRoot:()=>path!=="Work",get children(){
          assert.equal(path,"Work");
          return [linked,other,{path:"Work/Nested",get children(){throw Error("recursive access");}}];
        }};
      }
    },
    workspace:{getLastOpenFiles:()=>["Gone.md",recent.path]},
    metadataCache:{
      getCache:path=>{refs.push(path);return {links:[{link:"Plan#Next"},{link:"Plan"}]};},
      getFileCache:f=>{touched.push(f.path);return {frontmatter:{aliases:[f.basename+" alias"]},headings:[{heading:"Next"}]};},
      fileToLinktext:f=>f.basename,
      getFirstLinkpathDest:q=>[recent,linked,exact,other].find(f=>f.basename===q||f.path===q)
    }
  };
  const state={};
  const find=q=>wiki.linkSuggestions(app,"Tasks.md",q,state);
  assert.deepEqual(Array.from(find(""),r=>r.title),["Draft","Plan"]);
  assert.deepEqual(touched,[recent.path,linked.path]);
  assert.equal(find("Fin").length,0);
  assert.equal(find("Final")[0].link,"Final");
  assert.deepEqual(refs,["Tasks.md"]);
  assert.deepEqual(touched,[recent.path,linked.path,exact.path]);
  assert.equal(find("Work/Rep")[0].detail,other.path);
  assert.equal(find("Work/Report alias")[0].alias,"Report alias");
  assert.equal(find("Work/wor").length,0);
  assert.deepEqual(folders,["Work"]);
  for (const path of ["../","//","/","./","Work/../"]) find(path);
  assert.deepEqual(folders,["Work"]);
  assert.equal(find("Root/").length,0);
  assert.deepEqual(folders,["Work","Root"]);
});
test("heading lookup can run without any access to workspace history or folders",()=>{
  const file={path:"Book.md"};
  const metadataCache={
    getFirstLinkpathDest:name=>name==="Book"?file:null,
    getFileCache:f=>{assert.equal(f,file);return {headings:[{heading:"Part one"}]};}
  };
  assert.equal(wiki.linkSuggestions({metadataCache},"Tasks.md","Book#one")[0].link,"Book#Part one");
});
test("shipping code avoids vault-wide file listing and flagged style declarations",()=>{
  assert.doesNotMatch(fs.readFileSync("main.js","utf8"),/\b(?:getFiles|getMarkdownFiles|getAllLoadedFiles|getLinkSuggestions)\s*\(/);
  assert.doesNotMatch(fs.readFileSync("styles.css","utf8"),/\b(?:column-gap|text-decoration-line)\s*:/);
});
test("appending links preserves only unambiguous, current-month counts including zero",()=>{
  const key=(names,values={},goals=[])=>wiki.linkedCountKeys(names.map(name=>({name})),"2028-03",
    new Map([["2028-03-12",[{fields:new Map(Object.entries(values).map(([k,raw])=>[k,{raw}]))}]]]),
    new Map(goals.map(id=>[id,{}])));
  const x="Read[[A]]", y="Read [[B|title]]";
  assert.equal(key([x],{Read:"0"}).get(x),"Read");
  assert.equal(key([x],{},["2028-03|Read"]).get(x),"Read");
  assert.equal(key([x],{Read:""},["2028-04|Read"]).get(x),x);
  assert.equal(key([x],{[x]:"3",Read:"1"}).get(x),x);
  const multi=x+" [[B|alias]]";
  assert.equal(key([multi],{[x]:"3",Read:"1"}).get(multi),x);
  assert.equal(key([multi],{Read:"1"}).get(multi),"Read");
  assert.equal(key(["Read[[A]]extra"],{Read:"1"}).get("Read[[A]]extra"),"Read[[A]]extra");
  assert.equal(key([x,y],{Read:"1"}).get(x),x);
  assert.equal(key(["Read",x],{Read:"1"}).get(x),x);
  assert.equal(key(["[[A]]"]).get("[[A]]"),"[[A]]");
});

test("removing a linked goal clears just its original column and month",()=>{
  const changes=vm.runInNewContext(fs.readFileSync("src/wiki.js","utf8")+"\n"+fs.readFileSync("src/removal.js","utf8")+"\ntaskChanges;");
  const api=changes({
    parseLog:text=>({lines:text.split("\n"),names:["Read","Other"],issues:[],
      map:new Map([["2028-03-12",[{i:1,line:text.split("\n")[1],fields:new Map([["Read",{raw:"3"}]])}]]])}),
    parseGoals:()=>({entries:new Map([["2028-03|Read",{i:0}]])})
  });
  const title="Read [[Chapter|First]]";
  const text="| 2028-03 | Read | 20 | 次 |\n| 2028-03-12 | 3 | 0 |\n| 2028-04-01 | 8 | 1 |";
  const clear=edits=>api.clearMonth(text,"2028-03",new Set([title]),[{name:title}],edits);
  assert.equal(clear([{remove:true}]),"| 2028-03-12 |  | 0 |\n| 2028-04-01 | 8 | 1 |");
  assert.throws(()=>clear([{remove:true},{name:"Read"}]),/共用计数/);
});
