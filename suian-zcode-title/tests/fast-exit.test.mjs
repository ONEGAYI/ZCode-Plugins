import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {win32,join} from "node:path";
import {fileURLToPath} from "node:url";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {createServer} from "node:net";
import {createServer as createHttpServer} from "node:http";
import * as history from "../history.mjs";
import {runNaming} from "../naming.mjs";
import {createBackend} from "../backend.mjs";

// #243 快速退出：Stop 在没有“用户进展”时不重建完整历史。
// 用户进展 = 新的真人消息、标题变化、或挂在真人消息下的最近三轮正文变化；后台通知触发的回复不算。

const {recentSnapshot,readHistory,ensureProjectionPolicy}=history;
// 经命名空间取轻量探测：未实现时由用例自身报错，而不是整个文件加载失败。
const readProgress=(...args)=>history.readProgress(...args);

const cli=fileURLToPath(new URL("../cli.mjs",import.meta.url));
const selection={providerId:"fixture-provider",modelId:"fixture-model",options:{reasoningLevel:"low"}};
const candidate={action:"rename",title:"🧩 双链联想｜编辑体验改进",reason:"基于持续目标"};
const notice=(id,text)=>({id,role:"user",text,parentID:null,extra:{synthetic:true,source:"task_notification"}});
const M=(id,role,text,parentID,extra={})=>({id,role,text,parentID,extra});

function namingBox() {
  const snapshot={title:"原名",fingerprint:"content-v1",turnsDigest:"digest-v1",latestUserId:"u3",turnCount:3,context:{current_title:"原名",recent_turns:[]}};
  const box={snapshot,progress:{title:"原名",latestUserId:"u3",turnCount:3,turnsDigest:"digest-v1",titlePolicy:null},state:{},generations:0,renames:0,reads:0};
  box.backend={
    probe:async()=>structuredClone(box.progress),
    read:async()=>{box.reads++;return structuredClone(box.snapshot);},
    generate:async()=>{box.generations++;return{text:JSON.stringify(candidate),finishReason:"stop"};},
    rename:async title=>{box.renames++;box.snapshot.title=title;},
    saveState:async state=>{box.state=structuredClone(state);},
    confirmFreezeTitle:async()=>false,
  };
  return box;
}
// 改名路径在生成前后与读回各读一次完整历史，这里只断言进了完整流程。
const entered=box=>assert.ok(box.reads>0,"进入完整流程");
const settled={lastUserId:"u3",lastTitle:"原名",lastFingerprint:"fp-earlier",lastTurnsDigest:"digest-v1"};

test("只有通知批次的 Stop 快速退出：不读完整历史、不调用模型、不写状态",async()=>{
  const box=namingBox();
  const result=await runNaming({backend:box.backend,selection,state:settled,apply:true});
  assert.equal(result.status,"no_user_progress");
  assert.equal(result.title,"原名");
  assert.equal(box.reads,0,"快速退出不读取完整历史");
  assert.equal(box.generations,0);
  assert.deepEqual(box.state,{},"快速退出不写状态");
});

test("出现新的真人消息、回退到更早的真人消息、标题被改动或真人消息下的正文变化时照常进入完整流程",async()=>{
  const run=async mutate=>{
    const box=namingBox();mutate(box);
    const result=await runNaming({backend:box.backend,selection,state:settled,apply:true});
    return{box,result};
  };
  // 新的真人消息
  {const{box,result}=await run(box=>{box.progress.latestUserId="u4";box.snapshot.latestUserId="u4";});
    assert.equal(result.status,"renamed");entered(box);assert.equal(box.state.lastUserId,"u4");}
  // 回退后最近真人消息换成更早的一条
  {const{box,result}=await run(box=>{box.progress.latestUserId="u2";box.snapshot.latestUserId="u2";});
    assert.equal(result.status,"renamed");entered(box);}
  // 手动改名：保护并锁定，不调用模型
  {const{box,result}=await run(box=>{box.progress.title="用户手改的标题";box.snapshot.title="用户手改的标题";box.snapshot.titleSource="custom";});
    assert.equal(result.status,"manual_title");assert.equal(box.state.locked,true);entered(box);assert.equal(box.generations,0);}
  // 宿主自动改名：重新命名
  {const{box,result}=await run(box=>{box.progress.title="宿主生成标题";box.snapshot.title="宿主生成标题";box.snapshot.titleSource="generated";});
    assert.equal(result.status,"renamed");entered(box);assert.equal(box.generations,1);}
  // 同一条真人消息下重新生成：助手正文变了
  {const{box,result}=await run(box=>{box.progress.turnsDigest="digest-v2";});
    assert.equal(result.status,"renamed");entered(box);assert.equal(box.generations,1);}
});

test("状态缺少 lastUserId 或 lastTurnsDigest 时照常进入完整流程，成功后补齐",async()=>{
  for(const state of [{lastTitle:"原名",lastFingerprint:"fp-earlier"},{...settled,lastTurnsDigest:undefined}]) {
    const box=namingBox();
    const result=await runNaming({backend:box.backend,selection,state,apply:true});
    assert.equal(result.status,"renamed");
    entered(box);
    assert.equal(box.state.lastUserId,"u3");
    assert.equal(box.state.lastTurnsDigest,"digest-v1");
    // 补齐后，下一次没有进展的 Stop 即可快速退出。
    box.progress.title=candidate.title;
    const reads=box.reads;
    const next=await runNaming({backend:box.backend,selection,state:box.state,apply:true});
    assert.equal(next.status,"no_user_progress");
    assert.equal(box.reads,reads,"快速退出不再读取完整历史");
  }
});

test("快速退出不绕过事件过期与标题锁：仍返回 outdated_event 与 locked",async()=>{
  {const box=namingBox();
    const result=await runNaming({backend:box.backend,selection,state:settled,apply:true,eventUserId:"u2"});
    assert.equal(result.status,"outdated_event");entered(box);}
  {const box=namingBox();box.progress.titlePolicy={version:1,locked:true};box.snapshot.titlePolicy={version:1,locked:true};
    const result=await runNaming({backend:box.backend,selection,state:settled,apply:true});
    assert.equal(result.status,"locked");entered(box);assert.equal(box.generations,0);}
  {const box=namingBox();
    const result=await runNaming({backend:box.backend,selection,state:{...settled,locked:true},apply:true});
    assert.equal(result.status,"locked");entered(box);assert.equal(box.generations,0);}
});

test("轻量探测出错时回落到完整流程并报告，不影响命名结果",async()=>{
  const box=namingBox();const errors=[];
  box.backend.probe=async()=>{throw new Error("探测查询失败");};
  const result=await runNaming({backend:box.backend,selection,state:settled,apply:true,onProbeError:error=>errors.push(error.message)});
  assert.equal(result.status,"renamed");
  entered(box);
  assert.deepEqual(errors,["探测查询失败"]);
});

test("后端没有轻量探测时保持原行为",async()=>{
  const box=namingBox();delete box.backend.probe;
  const result=await runNaming({backend:box.backend,selection,state:settled,apply:true});
  assert.equal(result.status,"renamed");entered(box);assert.equal(box.generations,1);
});

test("成功后把最近三轮正文摘要存进状态",async()=>{
  const box=namingBox();
  await runNaming({backend:box.backend,selection,state:{},apply:true});
  assert.equal(box.state.lastTurnsDigest,"digest-v1");
  assert.equal(box.state.lastUserId,"u3");
});

// 改动前（dev e49954f0）的 recentSnapshot 在下面两组固定输入上算出的去重指纹，用来锁住指纹口径。
const BASELINE_FINGERPRINTS={
  mixed:"9ad9fdfa5fa5106448e24b127e1a5ea51f8a41e6b76d3d450ff2f6f163bdde1f",
  legacyNotice:"b1743d6772c7d24e45ef27a540261a1933845de0a81f0fc4810aab19987f66ce",
};
const shaped=(id,role,text,parentID,extra={},parts=[{type:"text",text}])=>({info:{id,role,parentID,...extra},parts});
const baselineMixed=[
  shaped("u0","user","最早需求"),shaped("a0","assistant","最早回答","u0"),shaped("u1","user","第一轮"),
  shaped("n1","user","<task-notification>后台任务完成</task-notification>",null,{synthetic:true,source:"task_notification"}),
  shaped("a1","assistant","回复一","u1"),shaped("a1n","assistant","后台结果汇报","n1")];
const longReply="头".repeat(800)+"中".repeat(400)+"尾".repeat(1200),changedMiddle="头".repeat(800)+"改".repeat(400)+"尾".repeat(1200);
const underUser=text=>[shaped("u","user","目标"),shaped("a","assistant",text,"u")];

test("去重指纹与改动前一致：取所选轮次的完整内容，截断只作用于送给模型的上下文",async()=>{
  await ensureProjectionPolicy();
  const snapshot=recentSnapshot({session:{title:"原名"},messages:baselineMixed},"D:/fixture");
  assert.equal(snapshot.fingerprint,BASELINE_FINGERPRINTS.mixed);
  // 截断预算只影响上下文，不影响指纹。
  assert.equal(recentSnapshot({session:{title:"原名"},messages:baselineMixed},"D:/fixture",{assistantMaxChars:5,assistantHeadPercent:40}).fingerprint,BASELINE_FINGERPRINTS.mixed);
  // 长回复只改被首尾截掉的中段：指纹要变，上下文不变。
  const before=recentSnapshot({session:{title:"原名"},messages:underUser(longReply)},"D:/fixture");
  const after=recentSnapshot({session:{title:"原名"},messages:underUser(changedMiddle)},"D:/fixture");
  assert.notEqual(after.fingerprint,before.fingerprint);
  assert.deepEqual(after.context,before.context);
});

test("同一条真人消息下只改了被截掉的中段：照常命名，不返回 unchanged",async()=>{
  await ensureProjectionPolicy();
  const before=recentSnapshot({session:{title:"原名"},messages:underUser(longReply)},"D:/fixture");
  const box=namingBox();box.snapshot=recentSnapshot({session:{title:"原名"},messages:underUser(changedMiddle)},"D:/fixture");
  // 上一次成功命名保存的基线：标题与最近真人消息都没变，只有回复的中段变了。
  const result=await runNaming({backend:box.backend,selection,state:{lastUserId:"u",lastTitle:"原名",lastFingerprint:before.fingerprint},apply:true});
  assert.equal(result.status,"renamed");assert.equal(box.generations,1);
});

test("旧格式通知只靠正文标签时，其可见回复仍进入完整命名上下文，指纹与改动前一致",async()=>{
  await ensureProjectionPolicy();
  // 文本分片自身标了 synthetic，消息没有来源字段：通知的识别只能靠正文开头的标签。
  const messages=[shaped("u","user","目标"),shaped("n","user","",null,{},[{type:"text",text:"<task-notification>内部结果</task-notification>",synthetic:true}]),shaped("an","assistant","任务结果汇报","n")];
  const snapshot=recentSnapshot({session:{title:"原名"},messages},"D:/fixture");
  assert.deepEqual(snapshot.context.recent_turns[0].messages,[{role:"user",text:"目标"},{role:"assistant",text:"任务结果汇报"}]);
  assert.equal(snapshot.fingerprint,BASELINE_FINGERPRINTS.legacyNotice);
});

test("正文摘要只统计最近三轮的真人消息与挂在真人消息下的助手正文，通知触发的回复不计入",async()=>{
  await ensureProjectionPolicy();
  const m=(id,role,text,parentID,extra={})=>({info:{id,role,parentID,...extra},parts:[{type:"text",text},{type:"reasoning",text:"不交给命名模型"}]});
  const base=[m("u","user","目标"),m("a","assistant","回答","u"),m("n","user","<task-notification>内部结果</task-notification>",null,{synthetic:true,source:"task_notification"}),m("an","assistant","任务结果汇报","n")];
  const snap=recentSnapshot({session:{title:"原名"},messages:base},"D:/fixture");
  assert.deepEqual(snap.context.recent_turns[0].messages,[{role:"user",text:"目标"},{role:"assistant",text:"回答\n任务结果汇报"}],"通知触发的回复仍进入送给模型的上下文");
  // 又一批通知及其回复：摘要不变。
  const more=recentSnapshot({session:{title:"原名"},messages:[...base,m("n2","user","<task-notification>又一条</task-notification>",null,{synthetic:true,source:"task_notification"}),m("an2","assistant","又一次汇报","n2")]},"D:/fixture");
  assert.equal(more.turnsDigest,snap.turnsDigest);
  assert.notEqual(more.fingerprint,snap.fingerprint);
  // 同一条真人消息下重新生成：摘要变化，最近真人消息不变。
  const regenerated=recentSnapshot({session:{title:"原名"},messages:[...base,m("a2","assistant","改写后的回答","u")]},"D:/fixture");
  assert.notEqual(regenerated.turnsDigest,snap.turnsDigest);
  assert.equal(regenerated.latestUserId,"u");
  // 新的真人消息：最近真人消息与摘要都变化。
  const advanced=recentSnapshot({session:{title:"原名"},messages:[...base,m("u9","user","后续输入")]},"D:/fixture");
  assert.equal(advanced.latestUserId,"u9");
  assert.notEqual(advanced.turnsDigest,snap.turnsDigest);
});

// ---------- 轻量探测与完整读取的一致性（真实 SQLite） ----------

const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
const workspace="D:/fixture";
const sessionId="session_probe_fixture";
const conversation=[
  M("u0","user","最早需求"),
  M("a0","assistant","最早回答","u0"),
  M("u1","user","第一轮"),
  M("a1","assistant","回复一","u1"),
  M("a2","assistant","回复二","u1"),
  M("bad","user","已回退内容"),
  M("aBad","assistant","旧分支","bad"),
  M("notice","user","Conversation rewind applied.",null,{synthetic:true,source:"rewind"}),
  M("u2","user","第二轮"),
  M("sys","user","内部提醒",null,{semantics:{origin:"agent_runtime",uiVisibility:"hidden"}}),
  M("a3","assistant","第二轮回答","u2"),
  M("u3","user","第三轮"),
  // 真实助手消息的正文夹在步骤标记之间，不在首位
  {...M("a4","assistant","第三轮回答","u3"),parts:[{type:"step-start"},{type:"text",text:"第三轮回答"},{type:"step-finish"}]},
  notice("n1","<task-notification>后台任务完成</task-notification>"),
  {...M("a4n","assistant","后台任务结果汇报","n1"),parts:[{type:"step-start"},{type:"text",text:"后台任务结果汇报"},{type:"step-finish"}]},
  M("x","assistant","缺失父节点","missing"),
];
const rewind={targetMessageID:"bad",createdMessageID:"notice",keptMessageIDs:["u0","a0","u1","a1","a2"]};
let seed=0x243,policy;
const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};

function seedSession(db,{revert=null,messages,title="原名"}={}) {
  const sql=[
    "CREATE TABLE IF NOT EXISTS session(id,title,directory,path,revert,title_source,task_type TEXT);",
    "CREATE TABLE IF NOT EXISTS message(id,session_id,time_created,time_updated,data,sequence);",
    "CREATE TABLE IF NOT EXISTS part(id,message_id,session_id,time_created,time_updated,data,sequence);",
    "DELETE FROM session;DELETE FROM message;DELETE FROM part;",
    `INSERT INTO session VALUES('${sessionId}','${title}','${workspace}',NULL,${revert===null?"NULL":"'"+JSON.stringify(revert)+"'"},'generated',NULL);`,
    ...messages.flatMap((message,index)=>{
      // shuffled：消息与分片都不带序号，先后退回创建时间，用来打乱通知与回复的次序
      const created=message.shuffled?1+Math.floor(random()*1e9):index+1,sequence=message.shuffled?"NULL":index+1;
      const parts=message.parts??[{type:"text",text:message.text},{type:"reasoning",text:"不交给命名模型"}];
      return [
        `INSERT INTO message VALUES('${message.id}','${sessionId}',${created},${created},'${JSON.stringify({role:message.role,parentID:message.parentID??null,...message.extra})}',${sequence});`,
        ...parts.map((part,position)=>`INSERT INTO part VALUES('${message.id}-p${position}','${message.id}','${sessionId}',${created},${created},'${JSON.stringify(part)}',${sequence});`),
      ];
    }),
  ].join("\n");
  execFileSync(sqliteBin,[db,sql]);
}
const summary=({title,taskType,latestUserId,turnCount,turnsDigest})=>({title,taskType,latestUserId,turnCount,turnsDigest});

test("轻量探测与完整读取得出相同的最近真人消息、轮数与正文摘要，回退裁剪与通知回复的处理一致",{timeout:20000},async t=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-progress-")),db=join(root,"session.sqlite");
  t.after(()=>rmSync(root,{recursive:true}));
  await ensureProjectionPolicy();
  const compare=async options=>{
    seedSession(db,options);
    const full=recentSnapshot(await readHistory({dbPath:db,sessionId,workspacePath:workspace,sqliteBin}),workspace);
    const light=await readProgress({dbPath:db,sessionId,workspacePath:workspace,sqliteBin});
    assert.deepEqual(summary(light),summary(full));
    return{full,light};
  };
  const rewound=await compare({revert:rewind,messages:conversation});
  assert.deepEqual(rewound.light,summary(rewound.full),"轻量探测只返回判定所需的字段");
  assert.equal(rewound.light.latestUserId,"u3");
  assert.equal(rewound.light.turnCount,4,"回退分支里的用户消息不计入");
  // 又一批通知及其回复：两者都不变。
  const notified=await compare({revert:rewind,messages:[...conversation,notice("n2","<task-notification>又一条</task-notification>"),M("a5n","assistant","又一次汇报","n2")]});
  assert.equal(notified.light.turnsDigest,rewound.light.turnsDigest);
  assert.equal(notified.full.fingerprint===rewound.full.fingerprint,false,"完整指纹仍随通知回复变化");
  // 同一条真人消息下重新生成：两者都变化且一致。
  const regenerated=await compare({revert:rewind,messages:[...conversation,M("a4b","assistant","改写后的第三轮回答","u3")]});
  assert.notEqual(regenerated.light.turnsDigest,rewound.light.turnsDigest);
  // 新的真人消息。
  const advanced=await compare({revert:rewind,messages:[...conversation,M("u4","user","后续输入"),M("a5","assistant","后续回答","u4")]});
  assert.equal(advanced.light.latestUserId,"u4");
  // 没有回退、按分支切点回退、标题不同，逐个一致。
  await compare({messages:conversation});
  await compare({revert:{...rewind,branchCutAfterMessageID:"aBad"},messages:conversation});
  await compare({revert:rewind,messages:conversation,title:"另一个标题"});
  // 工作区不符时与完整读取一样拒绝。
  seedSession(db,{revert:rewind,messages:conversation});
  await assert.rejects(readProgress({dbPath:db,sessionId,workspacePath:"D:/other",sqliteBin}),/工作区/);
});

test("轻量探测随 backend 暴露：只读索引行、会话库与标题策略，不连接原 Host",{timeout:20000},async t=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-probe-backend-")),db=join(root,"session.sqlite"),index=join(root,"index.sqlite");
  t.after(()=>rmSync(root,{recursive:true}));
  seedSession(db,{revert:rewind,messages:conversation});
  execFileSync(sqliteBin,[index,`CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('${sessionId}','${workspace}','原名',0,0,'completed');`]);
  const policies=[];let connections=0;
  const backend=createBackend({event:{session_id:sessionId,workspace_path:workspace},config:{sessionDb:db,indexDb:index,sqliteBin},prompt:"x",
    readTitlePolicy:async options=>{policies.push(options);return {version:1,locked:false};},
    connect:async()=>{connections++;throw new Error("轻量探测不得连接原 Host");}});
  const probe=await backend.probe();
  backend.close();
  assert.equal(probe.latestUserId,"u3");
  assert.equal(probe.turnsDigest,recentSnapshot(await readHistory({dbPath:db,sessionId,workspacePath:workspace,sqliteBin}),workspace).turnsDigest);
  assert.equal(probe.title,"原名");
  assert.equal(probe.archived,false);
  assert.equal(probe.running,false);
  assert.deepEqual(probe.titlePolicy,{version:1,locked:false});
  assert.equal(connections,0);
  assert.equal(policies.length,1);
});

test("命令行：没有用户进展的 Stop 返回 no_user_progress，不连接网关；有进展时才进入完整流程",{timeout:30000},async t=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-fast-exit-cli-")),state=join(root,"state"),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json"),gatewayConfigPath=join(root,"gateway.json");
  t.after(()=>rmSync(root,{recursive:true}));
  seedSession(db,{messages:[M("u1","user","讨论编辑体验"),M("a1","assistant","先看现状","u1")]});
  execFileSync(sqliteBin,[index,`CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('${sessionId}','${workspace}','原名',0,0,'completed');`]);
  mkdirSync(state);
  await ensureProjectionPolicy();
  const full=recentSnapshot(await readHistory({dbPath:db,sessionId,workspacePath:workspace,sqliteBin}),workspace);
  const light=await readProgress({dbPath:db,sessionId,workspacePath:workspace,sqliteBin});
  let probes=0;
  // 网关桩：只数健康探测；升级请求直接断开，让完整流程以网关类失败结束。不依赖 ws。
  const http=createHttpServer((_req,res)=>{probes++;res.end(JSON.stringify({service:"suian-zcode-gateway",rpc_protocol_version:1,desktop_connected:true,upstream_connected:true}));});
  http.on("upgrade",(_req,socket)=>socket.destroy());
  http.listen(0,"127.0.0.1");await once(http,"listening");
  t.after(()=>http.close());
  writeFileSync(gatewayConfigPath,JSON.stringify({version:1,port:http.address().port,control_token:"fixture"}));
  writeFileSync(config,JSON.stringify({dataDir:state,sessionDb:db,indexDb:index,sqliteBin,gatewayConfigPath}));
  const invoke=async()=>{
    const child=spawn(process.execPath,[cli,"run","--apply","--config",config],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:{...process.env,OIL_ZCODE_TITLE_DISABLE_TOAST:"1"}});
    let stdout="",stderr="";
    child.stdout.on("data",bytes=>stdout+=bytes);child.stderr.on("data",bytes=>stderr+=bytes);
    child.stdin.end(JSON.stringify({session_id:sessionId,cwd:workspace}));
    const [code]=await once(child,"close");
    return{code,result:JSON.parse(stdout),stderr};
  };
  // 状态里记着上次成功命名时的基线。
  writeFileSync(join(state,sessionId+".json"),JSON.stringify({lastUserId:"u1",lastTitle:"原名",lastFingerprint:full.fingerprint,lastTurnsDigest:light.turnsDigest}));
  const quick=await invoke();
  assert.equal(quick.code,0,quick.stderr);
  assert.equal(quick.result.status,"no_user_progress");
  assert.equal(probes,0,"快速退出不访问网关");
  const usage=readFileSync(join(state,"usage.jsonl"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(usage.at(-1).status,"no_user_progress");
  assert.equal(Object.hasOwn(usage.at(-1),"usage"),false,"快速退出不计用量");
  const runner=readFileSync(join(state,"runner.log.jsonl"),"utf8").trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(runner.at(-1).status,"no_user_progress");
  // 基线对不上（模拟上次没处理过这条用户消息）：进入完整流程并访问网关。
  writeFileSync(join(state,sessionId+".json"),JSON.stringify({lastUserId:"u0",lastTitle:"原名",lastFingerprint:"stale-fingerprint",lastTurnsDigest:light.turnsDigest}));
  const full2=await invoke();
  assert.equal(full2.code,1,full2.stderr);
  assert.match(String(full2.result.reasonCode),/^gateway_/,"有进展时照常进入完整流程并连接网关");
  assert.equal(probes,1);
});

// ---------- 护栏：轻量探测依赖的两点，投影策略的行为与两种读取的一致性 ----------

// 改动前的 recentSnapshot（逐条遍历），从 git 基线原样抄录，用来守住拆分后的输出不变
function legacySnapshot({session,messages},workspacePath) {
  let active=messages;
  const revert=session.revert;
  if(revert?.targetMessageID) {
    const ids=new Map(messages.map(m=>[m.info.id,m]));
    const targetIndex=messages.findIndex(m=>m.info.id===revert.targetMessageID);
    if(!revert.keptMessageIDs&&targetIndex<0)throw new Error("回退目标不在持久化历史中");
    const kept=revert.keptMessageIDs?revert.keptMessageIDs.map(id=>ids.get(id)).filter(Boolean):messages.slice(0,targetIndex);
    if(revert.branchCutAfterMessageID) {
      const cutIndex=messages.findIndex(m=>m.info.id===revert.branchCutAfterMessageID);
      active=cutIndex>=0?[...kept,...messages.slice(cutIndex+1)]:kept;
    } else {
      const createdIndex=messages.findIndex(m=>m.info.id===revert.createdMessageID);
      active=createdIndex>=0?[...kept,...messages.slice(createdIndex)]:kept;
    }
  }
  const users=[],byUser=new Map(),notificationParents=new Map();
  for(const message of active) {
    const kind=policy(message);
    const text=message.parts.filter(p=>p.type==="text"&&!p.ignored&&!p.synthetic).map(p=>p.text).join("").trim();
    if(message.info.role==="user"&&kind==="realUserInput") {
      const turn={id:message.info.id,user:text,assistant:[]};users.push(turn);byUser.set(turn.id,turn);
    } else if(message.info.role==="user"&&kind==="providerContextOnly"&&(
      [message.info.source,message.info.metadata?.source,message.info.semantics?.source,...message.parts.map(p=>p.metadata?.source)].includes("task_notification")||
      message.parts.filter(p=>p.type==="text"&&!p.ignored).map(p=>p.text??"").join("").trimStart().startsWith("<task-notification>")
    )) {
      const prior=[...users].reverse().find(turn=>turn.user);
      if(prior)notificationParents.set(message.info.id,prior);
    } else if(message.info.role==="assistant"&&kind==="visibleAssistant"&&text) {
      const parent=message.info.parentID;
      if(parent===revert?.createdMessageID&&text.endsWith("Rewound conversation to before message "+revert.targetMessageID+"."))continue;
      const turn=byUser.get(parent)??notificationParents.get(parent);
      if(turn)turn.assistant.push(text);
    }
  }
  const effective=users.filter(t=>t.user),selected=effective.slice(-3);
  const truncate=text=>{const chars=Array.from(text);return chars.length<=2000?text:chars.slice(0,800).join("")+"\n…\n"+chars.slice(-1200).join("");};
  const recent=selected.map(t=>({id:t.id,messages:[
    {role:"user",text:t.user.slice(0,1200)},
    ...t.assistant.length?[{role:"assistant",text:truncate(t.assistant.join("\n"))}]:[]
  ]}));
  // 去重指纹取所选轮次的完整内容；上面的截断只用于送给模型的上下文
  const signature={policy:1,activeIds:active.map(m=>m.info.id),originalGoal:effective[0]?.user??"",recent:selected};
  return {
    title:session.title,taskType:session.taskType,
    fingerprint:createHash("sha256").update(JSON.stringify(signature)).digest("hex"),
    latestUserId:effective.at(-1)?.id,turnCount:effective.length,
    context:{current_title:session.title,project_hint:win32.basename(workspacePath),original_goal:effective[0]?.user.slice(0,800)??"",recent_turns:recent}
  };
}

test("投影策略只在遗留分支读正文，正文只会把消息降为仅供模型",async()=>{
  policy=await ensureProjectionPolicy();
  const bodies=["","目标",'<system-reminder source="goal-continuation">继续</system-reminder>',"<system-reminder>Current session goal state: active</system-reminder>","Conversation rewind applied. Rewound conversation to before message x.","<task-notification>结果</task-notification>","<subagent-notification>结果</subagent-notification>"];
  const shapes=[
    {role:"user"},{role:"user",synthetic:true},{role:"user",source:"rewind"},{role:"user",semantics:{origin:"real_user"}},
    {role:"user",semantics:{origin:"agent_runtime",uiVisibility:"hidden"}},{role:"user",semantics:{kind:"compact_summary"}},
    {role:"user",visibility:"model-only"},{role:"user",synthetic:true,source:"task_notification"},
    {role:"assistant"},{role:"assistant",synthetic:true},{role:"assistant",source:"fork"},
    {role:"assistant",semantics:{kind:"assistant_response",uiVisibility:"visible",transcriptVisibility:"visible"}},
    {role:"assistant",semantics:{kind:"assistant_response",uiVisibility:"hidden"}},
  ];
  // bare 是去掉正文的分片，即轻量探测拿到的形状
  const judged=(shape,body)=>policy({info:{id:"m",...shape},parts:[{type:"text",...(body===undefined?{}:{text:body})}]});
  for(const shape of shapes)for(const body of bodies) {
    const bare=judged(shape),full=judged(shape,body),label=JSON.stringify([shape,body]);
    if(["providerContextOnly","timelineOnly"].includes(bare))assert.equal(full,bare,label);
    if(bare==="hiddenSynthetic"&&shape.role==="assistant")assert.ok(["hiddenSynthetic","providerContextOnly"].includes(full),label);
  }
});

test("随机消息序列下轻量探测与完整读取一致：乱序、回退、被正文降级的消息",{timeout:90000},async t=>{
  policy=await ensureProjectionPolicy();
  const root=mkdtempSync(join(tmpdir(),"z-title-progress-random-")),db=join(root,"session.sqlite");
  t.after(()=>rmSync(root,{recursive:true}));
  let serial=0;
  const pick=list=>list[Math.floor(random()*list.length)];
  const rewindNotice="Conversation rewind applied.",visibleAssistant={kind:"assistant_response",uiVisibility:"visible",transcriptVisibility:"visible"};
  for(let round=0;round<24;round++) {
    const messages=[],parents=[],notices=[],rewinds=[];
    // 一半消息的正文夹在步骤标记之间，另一半正文在前、推理在后
    const add=(role,text,parentID,extra,parts)=>{
      const message={...M("m"+serial++,role,text,parentID,extra),shuffled:random()<0.4,
        parts:parts??(random()<0.5?[{type:"step-start"},{type:"text",text},{type:"step-finish"}]:[{type:"text",text},{type:"reasoning",text:"不交给命名模型"}])};
      messages.push(message);return message.id;
    };
    for(let index=0,length=18+Math.floor(random()*24);index<length;index++) {
      // 回复三成挂在后台通知下，其余挂在真人消息候选下
      const prior=()=>{const pool=random()<0.3&&notices.length?notices:parents;return pool.length?pick(pool):"missing";};
      switch(Math.floor(random()*22)) {
        case 0:case 1:parents.push(add("user","需求 "+index,null,{semantics:{origin:"real_user"}}));break;
        case 2:parents.push(add("user","旧版输入 "+index,null));break;
        case 3:parents.push(add("user","继续 "+rewindNotice,null,{semantics:{origin:"real_user"}}));break;
        case 4:parents.push(add("user",'<system-reminder source="goal-continuation">继续</system-reminder>',null));break;
        case 5:parents.push(add("user","Workspace rewind applied.",null));break;
        case 6:notices.push(add("user","<task-notification>后台任务完成</task-notification>",null,{synthetic:true,source:"task_notification"}));break;
        // 一半在消息上标 synthetic，一半只在文本分片上标（旧格式，识别只能靠正文开头的标签）
        case 7:notices.push(random()<0.5?add("user","<task-notification>旧版通知</task-notification>",null,{synthetic:true}):add("user","",null,{},[{type:"text",text:"<task-notification>旧版通知</task-notification>",synthetic:true}]));break;
        case 8:notices.push(add("user","<subagent-notification>子代理完成</subagent-notification>",null,{synthetic:true}));break;
        case 9:{const notice1=add("user",rewindNotice,null,{synthetic:true,source:"rewind"});notices.push(notice1);rewinds.push(notice1);break;}
        case 10:add("user","内部提醒",null,{semantics:{origin:"agent_runtime",uiVisibility:"hidden"}});break;
        case 11:add("user","压缩后的摘要。".repeat(200),null,{semantics:{kind:"compact_summary"}});break;
        case 12:add("user","目标提醒",null,{synthetic:true,metadata:{source:"goal-continuation"}});break;
        case 13:parents.push(add("user","",null,{semantics:{origin:"real_user"}}));break;
        case 14:parents.push(add("user","",null,{},[{type:"text",text:"被忽略",ignored:true},{type:"text",text:"可见部分"}]));break;
        case 15:case 16:add("assistant","回答 "+index,prior(),{semantics:visibleAssistant});break;
        case 17:add("assistant","回答 "+index,prior());break;
        case 18:add("assistant","前文 "+rewindNotice+" 后文",prior());break;
        case 19:add("assistant","",prior(),{},[{type:"text",text:"仅模型可见",metadata:{visibility:"model-only"}},{type:"reasoning",text:"推理"}]);break;
        case 20:add("assistant","",prior(),{},[{type:"timeline",text:"时间线"}]);break;
        default:rewinds.length?add("assistant","Rewound conversation to before message "+pick(messages).id+".",pick(rewinds)):add("assistant","合成正文",prior(),{},[{type:"text",text:"合成",synthetic:true},{type:"text",text:"正文"}]);break;
      }
    }
    const ids=messages.map(message=>message.id),kept=()=>ids.filter(()=>random()<0.5);
    const revert=pick([null,
      {targetMessageID:pick(ids),createdMessageID:pick(ids)},
      {targetMessageID:pick(ids),createdMessageID:pick(ids),keptMessageIDs:kept()},
      {targetMessageID:pick(ids),keptMessageIDs:kept(),branchCutAfterMessageID:pick(ids)}]);
    seedSession(db,{revert,messages,title:pick(["原名","另一个标题"])});
    const history1=await readHistory({dbPath:db,sessionId,workspacePath:workspace,sqliteBin});
    const full=recentSnapshot(history1,workspace),light=await readProgress({dbPath:db,sessionId,workspacePath:workspace,sqliteBin});
    assert.deepEqual(summary(light),summary(full),"第 "+round+" 轮：轻量探测与完整读取");
    // 拆分前的快照实现在相同输入上的输出，除新增的正文摘要外逐字段一致
    const order=new Map(history1.messages.map((message,position)=>[message.info.id,position]));
    const whole=messages.map(message=>({info:{id:message.id,sessionID:sessionId,role:message.role,parentID:message.parentID??null,...message.extra},
      parts:(message.parts??[{type:"text",text:message.text},{type:"reasoning",text:"不交给命名模型"}]).map((part,position)=>({...part,id:message.id+"-p"+position,sessionID:sessionId,messageID:message.id}))}))
      .sort((left,right)=>order.get(left.info.id)-order.get(right.info.id));
    const {turnsDigest,...compared}=full;
    assert.deepEqual(compared,legacySnapshot({session:history1.session,messages:whole},workspace),"第 "+round+" 轮：与拆分前的实现");
  }
});
