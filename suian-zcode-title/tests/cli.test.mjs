import test from "node:test";
import assert from "node:assert/strict";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:http";
import {WebSocketServer} from "../../suian-zcode-common/node_modules/ws/wrapper.mjs";
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
const cli=fileURLToPath(new URL("../cli.mjs",import.meta.url));
test("Source Server 原生安装区分尚未配置与主动暂停，不安装 Windows 通知",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-source-install-")),config=join(root,"config.json"),state=join(root,"state");
  const install=fileURLToPath(new URL("../install.mjs",import.meta.url));
  try {
    const args=[install,state,"--native-plugin","--source-server","--config",config];
    const checked=spawnSync(process.execPath,[...args,"--check-only"],{encoding:"utf8",windowsHide:true});
    assert.equal(checked.status,0,checked.stdout+checked.stderr);
    assert.equal(existsSync(config),false,"仅检查不写配置");
    assert.equal(Object.hasOwn(JSON.parse(checked.stdout),"toast"),false);
    const initialized=spawnSync(process.execPath,args,{encoding:"utf8",windowsHide:true});
    assert.equal(initialized.status,0,initialized.stdout+initialized.stderr);
    assert.deepEqual(JSON.parse(initialized.stdout).actions,{hook:"plugin_managed",skill:"plugin_managed"});
    const actual=JSON.parse(readFileSync(config,"utf8"));
    assert.equal(actual.transport,"source-server");
    assert.equal(Object.hasOwn(actual,"enabled"),false,"首次待配置不是用户暂停");
    assert.equal(actual.registration,"native");
    writeFileSync(config,JSON.stringify({...actual,enabled:false}));
    const upgraded=spawnSync(process.execPath,args,{encoding:"utf8",windowsHide:true});
    assert.equal(upgraded.status,0,upgraded.stdout+upgraded.stderr);
    assert.equal(JSON.parse(readFileSync(config,"utf8")).enabled,false);
  } finally {rmSync(root,{recursive:true});}
});
test("Source Server 的 status 与 probe 不访问桌面网关或通知",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-source-cli-")),config=join(root,"config.json");
  const invoke=command=>spawnSync(process.execPath,[cli,command,"--config",config],{
    encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture"}),windowsHide:true,
    env:{...process.env,ZCODE_DATA_BASE_DIR:root}
  });
  try {
    writeFileSync(config,JSON.stringify({dataDir:join(root,"state"),transport:"source-server",gatewayConfigPath:join(root,"missing-gateway.json")}));
    const status=invoke("status");
    assert.equal(status.status,0,status.stdout+status.stderr);
    const result=JSON.parse(status.stdout);
    assert.equal(result.transport,"source-server");
    assert.equal(Object.hasOwn(result,"toast"),false);
    const probe=invoke("probe");
    assert.equal(probe.status,0,probe.stdout+probe.stderr);
    assert.equal(JSON.parse(probe.stdout).reasonCode,"source_server_not_ready");
  } finally {rmSync(root,{recursive:true});}
});
test("非命名命令不读取损坏提示词，run 在锁内恢复并保留备份",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-prompt-cli-")),state=join(root,"state"),config=join(root,"config.json"),db=join(root,"session.sqlite"),index=join(root,"index.sqlite");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3",env={...process.env,OIL_ZCODE_TITLE_DISABLE_TOAST:"1"},input=JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"});
  try {
    mkdirSync(state);writeFileSync(join(state,"naming-prompt.md"),"损坏原文");
    execFileSync(sqliteBin,[db,"CREATE TABLE session(id,title,directory,path,revert,title_source,task_type TEXT);CREATE TABLE message(id,session_id,time_created,time_updated,data,sequence);CREATE TABLE part(id,message_id,session_id,time_created,time_updated,data,sequence);INSERT INTO session(id,title,directory,path,revert,title_source) VALUES('sess_fixture','原名','D:\\fixture',NULL,NULL,'custom');"]);
    execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('sess_fixture','D:\\fixture','原名',0,0,'completed');"]);
    writeFileSync(config,JSON.stringify({dataDir:state,sessionDb:db,indexDb:index,sqliteBin,assistantMaxChars:null}));
    const status=spawnSync(process.execPath,[cli,"status","--config",config],{encoding:"utf8",input,windowsHide:true,env});
    assert.equal(status.status,0,status.stderr);assert.equal(readFileSync(join(state,"naming-prompt.md"),"utf8"),"损坏原文");
    const run=spawnSync(process.execPath,[cli,"run","--config",config],{encoding:"utf8",input,windowsHide:true,env});
    assert.equal(run.status,0,run.stderr);assert.equal(JSON.parse(run.stdout).status,"empty");
    const log=readFileSync(join(state,"runner.log.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
    const restored=log.find(x=>x.event==="naming_prompt_restored");assert.equal(readFileSync(restored.backupPath,"utf8"),"损坏原文");
    assert.match(readFileSync(join(state,"naming-prompt.md"),"utf8"),/^---\r?\nversion:/);
    assert.match(log.find(x=>x.event==="snapshot_config_fallback").reason,/assistantMaxChars/);
    assert.equal(JSON.parse(readFileSync(config,"utf8")).assistantMaxChars,null);
  } finally {rmSync(root,{recursive:true});}
});
test("probe 网关配置缺失时明确报错，不依赖远控链接",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-gateway-probe-")),config=join(root,"config.json");
  try {
    writeFileSync(config,JSON.stringify({dataDir:join(root,"state"),gatewayConfigPath:join(root,"missing-gateway.json")}));
    const run=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(run.status,0,run.stderr);
    assert.equal(JSON.parse(run.stdout).reasonCode,"gateway_not_configured");
  } finally {rmSync(root,{recursive:true});}
});
test("CLI 接收会话事件，无正文时跳过；非法事件不回显凭据",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-cli-")),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
  try {
    execFileSync(sqliteBin,[db,"CREATE TABLE session(id,title,directory,path,revert,title_source,task_type TEXT);CREATE TABLE message(id,session_id,time_created,time_updated,data,sequence);CREATE TABLE part(id,message_id,session_id,time_created,time_updated,data,sequence);INSERT INTO session(id,title,directory,path,revert,title_source) VALUES('sess_fixture','原名','D:\\fixture',NULL,NULL,'custom');"]);
    execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('sess_fixture','D:\\fixture','原名',0,0,'completed');"]);
    writeFileSync(config,JSON.stringify({sessionDb:db,indexDb:index,sqliteBin,dataDir:join(root,"state")}));
    const run=spawnSync(process.execPath,[cli,"run","--apply","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(run.status,0,run.stderr);assert.equal(JSON.parse(run.stdout).status,"empty");
    const invalid=spawnSync(process.execPath,[cli,"run","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"x';DELETE",authorization_url:"private-credential-fixture"}),windowsHide:true});
    assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stdout).status,"failed");
    assert.ok(!invalid.stdout.includes("private-credential-fixture"));
  } finally {rmSync(root,{recursive:true});}
});
test("--help 不需要远控凭据，说明 run / doctor / models / probe",()=>{
  const run=spawnSync(process.execPath,[cli,"--help"],{encoding:"utf8",windowsHide:true});
  assert.equal(run.status,0);for(const name of ["run","doctor","models","probe","lock","unlock","policy"])assert.ok(run.stdout.includes(name));
});
test("CLI 实际使用 SQLITE_BIN，显式环境路径无效时不静默改用 PATH",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-sqlite-env-")),config=join(root,"config.json");
  try {
    const missing=join(root,"missing-sqlite3.exe");
    for(const sqliteBin of [undefined,null]) {
      writeFileSync(config,JSON.stringify({sessionDb:join(root,"session.sqlite"),indexDb:join(root,"index.sqlite"),dataDir:join(root,"state"),sqliteBin}));
      const run=spawnSync(process.execPath,[cli,"run","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true,env:{...process.env,SQLITE_BIN:missing,OIL_ZCODE_TITLE_DISABLE_TOAST:"1"}});
      assert.equal(run.status,1);
      const result=JSON.parse(run.stdout);
      assert.equal(result.status,"failed");
      assert.ok(result.error.includes(missing),result.error);
      assert.match(result.error,/ENOENT/);
    }
  } finally {rmSync(root,{recursive:true});}
});
test("auth 子命令加密落盘不回显，unauth 清除",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-auth-cli-")),config=join(root,"config.json");
  try {
    writeFileSync(config,JSON.stringify({dataDir:join(root,"state"),gatewayConfigPath:join(root,"missing-gateway.json")}));
    const save=spawnSync(process.execPath,[cli,"auth","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_auth",cwd:"D:\\fixture",authorization_url:"https://zcode.z.ai/remote/v4?sid=cli-secret&hash=h&mid=m"}),windowsHide:true});
    assert.equal(save.status,0,save.stderr);
    assert.equal(JSON.parse(save.stdout).status,"auth_saved");
    assert.ok(!save.stdout.includes("cli-secret"),"auth 输出不得回显链接");
    const blob=readFileSync(join(root,"state","remote.blob"),"utf8");
    assert.ok(!blob.includes("cli-secret"),"落盘必须是密文");
    const probe=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_auth",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(JSON.parse(probe.stdout).reasonCode,"gateway_not_configured","旧授权不应触发官方 terminal 回退");
    const clear=spawnSync(process.execPath,[cli,"unauth","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_auth",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(JSON.parse(clear.stdout).status,"auth_cleared");
    const again=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_auth",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(JSON.parse(again.stdout).reasonCode,"gateway_not_configured");
  } finally {rmSync(root,{recursive:true});}
});
test("status 汇总本地状态，enable/disable 原子修改 enabled 且写前复核",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-ctl-")),config=join(root,"config.json");
  const env={...process.env};delete env.OIL_ZCODE_REMOTE_URL;delete env.OIL_ZCODE_TITLE_DISABLE_TOAST;
  try {
    writeFileSync(config,JSON.stringify({dataDir:join(root,"state"),selection:{providerId:"p",modelId:"m",options:{reasoningLevel:"low"}}}));
    const status=spawnSync(process.execPath,[cli,"status","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_ctl",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(status.status,0,status.stderr);
    const parsed=JSON.parse(status.stdout);
    assert.equal(parsed.status,"status");
    assert.equal(parsed.enabled,true);
    assert.equal(parsed.selection.modelId,"m");
    assert.ok(parsed.toast,"status 必须报告 Toast 资产状态");
    assert.ok(!status.stdout.includes("OIL_ZCODE_REMOTE_URL"));
    const off=spawnSync(process.execPath,[cli,"disable","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_ctl",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(off.status,0,off.stderr);
    assert.equal(JSON.parse(off.stdout).status,"disabled_writing");
    assert.equal(JSON.parse(readFileSync(config,"utf8")).enabled,false,"disable 必须落盘到配置");
    const runOff=spawnSync(process.execPath,[cli,"run","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_ctl",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(JSON.parse(runOff.stdout).status,"disabled");
    const on=spawnSync(process.execPath,[cli,"enable","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_ctl",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(JSON.parse(on.stdout).status,"enabled_writing");
    assert.equal(JSON.parse(readFileSync(config,"utf8")).enabled,true);
  } finally {rmSync(root,{recursive:true});}
});
test("status 只报告旧凭据文件存在，不解密或验证其正文",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-legacy-status-")),state=join(root,"state"),config=join(root,"config.json");
  try {
    mkdirSync(state);writeFileSync(join(state,"remote.blob"),"not-a-dpapi-blob-fixture");
    writeFileSync(config,JSON.stringify({dataDir:state}));
    const status=spawnSync(process.execPath,[cli,"status","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(status.status,0,status.stderr);
    const parsed=JSON.parse(status.stdout);
    assert.equal(parsed.transport,"gateway");
    assert.equal(parsed.legacyAuthorizationFilePresent,true);
    assert.equal(Object.hasOwn(parsed,"authorization"),false,"不把旧凭据有效性作为默认连接状态");
    assert.equal(status.stdout.includes("not-a-dpapi-blob-fixture"),false);
  } finally {rmSync(root,{recursive:true});}
});

test("run 网关未配置时给出分层原因且可静音 Toast",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-clip-")),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
  const env={...process.env};delete env.OIL_ZCODE_REMOTE_URL;env.OIL_ZCODE_TITLE_DISABLE_TOAST="1";
  try {
    execFileSync(sqliteBin,[db,"CREATE TABLE session(id,title,directory,path,revert,title_source,task_type TEXT);CREATE TABLE message(id,session_id,time_created,time_updated,data,sequence);CREATE TABLE part(id,message_id,session_id,time_created,time_updated,data,sequence);INSERT INTO session(id,title,directory,path,revert,title_source) VALUES('sess_fixture','原名','D:\\fixture',NULL,NULL,'custom');INSERT INTO message VALUES('u1','sess_fixture',1,1,'"+JSON.stringify({role:"user"})+"',1);INSERT INTO part VALUES('p1','u1','sess_fixture',1,1,'"+JSON.stringify({type:"text",text:"改进编辑体验"})+"',1);"]);
    execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('sess_fixture','D:\\fixture','原名',0,0,'completed');"]);
    writeFileSync(config,JSON.stringify({sessionDb:db,indexDb:index,sqliteBin,dataDir:join(root,"state"),probeTimeoutMs:2000,gatewayConfigPath:join(root,"missing-gateway.json")}));
    const run=spawnSync(process.execPath,[cli,"run","--apply","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(run.status,1,run.stderr);
    const parsed=JSON.parse(run.stdout);
    assert.equal(parsed.status,"failed");
    assert.equal(parsed.stage,"config");
    assert.equal(parsed.reasonCode,"gateway_not_configured");
    assert.equal(parsed.toast,"disabled","静音变量必须被尊重");
    const logLines=readFileSync(join(root,"state","runner.log.jsonl"),"utf8").trim().split("\n");
    const entry=JSON.parse(logLines[logLines.length-1]);
    assert.equal(entry.command,"run");
    assert.equal(entry.status,"failed");
    assert.equal(entry.reasonCode,"gateway_not_configured");
    assert.equal(entry.stage,"config","runner 不能丢掉失败阶段");
    assert.ok(entry.durationMs!==undefined,"失败也必须留日志");
    const titles=execFileSync(sqliteBin,["-readonly",index,"SELECT title FROM tasks;"],{encoding:"utf8"});
    assert.ok(titles.includes("原名"),"失败时不得改动标题");
  } finally {rmSync(root,{recursive:true});}
});
test("run 仅跳过侧边聊天，未入索引的普通分叉仍保留 RPC 告警",async t=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-side-chat-")),state=join(root,"state"),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json"),gatewayConfigPath=join(root,"gateway.json");
  t.after(()=>rmSync(root,{recursive:true}));
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3",cwd="D:\\fixture";
  execFileSync(sqliteBin,[db,[
    "CREATE TABLE session(id,title,directory,path,revert,title_source,task_type,parent_id);",
    "CREATE TABLE message(id,session_id,time_created,time_updated,data,sequence);",
    "CREATE TABLE part(id,message_id,session_id,time_created,time_updated,data,sequence);",
    ...[["sess_side","selection_side_chat"],["sess_fork","fork"]].flatMap(([id,kind])=>[
      "INSERT INTO session VALUES('"+id+"','原名','"+cwd+"',NULL,NULL,'generated','"+kind+"','sess_parent');",
      "INSERT INTO message VALUES('u_"+id+"','"+id+"',1,1,json_object('role','user'),1);",
      "INSERT INTO part VALUES('p_"+id+"','u_"+id+"','"+id+"',1,1,json_object('type','text','text','讨论编辑体验'),1);"
    ])
  ].join("\n")]);
  execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);"]);
  let probes=0;
  const http=createServer((_req,res)=>{probes++;res.end(JSON.stringify({service:"suian-zcode-gateway",rpc_protocol_version:1,desktop_connected:true,upstream_connected:true}));});
  const ws=new WebSocketServer({server:http});
  ws.on("connection",socket=>socket.once("message",()=>socket.send(JSON.stringify({type:"error",code:"gateway_rpc_failed",message:"Session is not present in the requested workspace"}))));
  http.listen(0,"127.0.0.1");await once(http,"listening");
  t.after(()=>{for(const socket of ws.clients)socket.terminate();ws.close();http.close();});
  writeFileSync(gatewayConfigPath,JSON.stringify({version:1,port:http.address().port,control_token:"fixture"}));
  writeFileSync(config,JSON.stringify({dataDir:state,sessionDb:db,indexDb:index,sqliteBin,gatewayConfigPath}));
  const invoke=async sessionId=>{
    const child=spawn(process.execPath,[cli,"run","--apply","--config",config],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:{...process.env,OIL_ZCODE_TITLE_DISABLE_TOAST:"1"}});
    let stdout="",stderr="";
    child.stdout.on("data",bytes=>stdout+=bytes);child.stderr.on("data",bytes=>stderr+=bytes);
    child.stdin.end(JSON.stringify({session_id:sessionId,cwd}));
    const [code]=await once(child,"close");
    return {code,result:JSON.parse(stdout),stderr};
  };
  const side=await invoke("sess_side");
  assert.equal(side.result.status,"skipped_side_chat");
  assert.equal(side.code,0,side.stderr);
  assert.equal(side.result.title,"原名");
  assert.equal(Object.hasOwn(side.result,"toast"),false);
  assert.equal(probes,0,"侧边聊天不访问网关");
  const fork=await invoke("sess_fork");
  assert.equal(fork.code,1,fork.stderr);
  assert.equal(fork.result.reasonCode,"gateway_rpc_failed");
  assert.equal(fork.result.toast,"disabled","非侧边聊天仍走原告警路径，只受显式静音变量控制");
});
test("probe 的 runner 日志保留安全诊断 ID 和阶段，不落盘对端正文",async t=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-rpc-diagnostic-")),config=join(root,"config.json"),gatewayConfigPath=join(root,"gateway.json");
  t.after(()=>rmSync(root,{recursive:true}));
  const http=createServer((_req,res)=>res.end(JSON.stringify({service:"suian-zcode-gateway",rpc_protocol_version:1,desktop_connected:true,upstream_connected:true})));
  const ws=new WebSocketServer({server:http});
  ws.on("connection",socket=>socket.once("message",()=>socket.send(JSON.stringify({type:"error",code:"gateway_rpc_protocol_error",message:"fixture",diagnostic:{
    id:"11111111-1111-4111-8111-111111111111",at:"2026-10-23T13:00:00.000Z",phase:"desktop_payload",causeCode:"remote.rpcFrame.physicalGap",seq:9,expectedSeq:2,payload:"private-title-sentinel"
  }}))));
  http.listen(0,"127.0.0.1");await once(http,"listening");
  t.after(()=>{for(const socket of ws.clients)socket.terminate();ws.close();http.close();});
  writeFileSync(gatewayConfigPath,JSON.stringify({version:1,port:http.address().port,control_token:"private-control-sentinel"}));
  writeFileSync(config,JSON.stringify({dataDir:join(root,"state"),gatewayConfigPath}));
  const child=spawn(process.execPath,[cli,"probe","--config",config],{windowsHide:true,stdio:["pipe","pipe","pipe"]});
  let stdout="",stderr="";child.stdout.on("data",bytes=>stdout+=bytes);child.stderr.on("data",bytes=>stderr+=bytes);
  child.stdin.end(JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}));
  const [code]=await once(child,"close");assert.equal(code,0,stderr);
  const result=JSON.parse(stdout);
  const logged=readFileSync(join(root,"state","runner.log.jsonl"),"utf8");
  const entry=JSON.parse(logged.trim());
  assert.equal(result.status,"probe_failed");
  assert.equal(entry.stage,"gateway");
  assert.equal(entry.diagnostic.id,result.diagnostic.id);
  assert.equal(entry.diagnostic.causeCode,"remote.rpcFrame.physicalGap");
  assert.equal(entry.diagnostic.clientPhase,"attach");
  assert.equal(logged.includes("private-"),false);
});
test("runner 日志不可写时向 stderr 报告，保留原命令结果",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-log-unwritable-")),config=join(root,"config.json"),state=join(root,"state");
  try {
    mkdirSync(join(state,"runner.log.jsonl"),{recursive:true});
    writeFileSync(config,JSON.stringify({dataDir:state,gatewayConfigPath:join(root,"missing-gateway.json")}));
    const run=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(run.status,0,run.stderr);
    assert.equal(JSON.parse(run.stdout).status,"probe_failed");
    const logged=JSON.parse(run.stderr.trim());
    assert.equal(logged.event,"runner_log_failed");
    assert.equal(logged.command,"probe");
    assert.ok(logged.code);
    assert.equal(run.stderr.includes(root),false);
  } finally {rmSync(root,{recursive:true});}
});
test("probe 网关未配置时不建立连接且尊重共享锁",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-probe-")),config=join(root,"config.json");
  const env={...process.env};delete env.OIL_ZCODE_REMOTE_URL;
  try {
    writeFileSync(config,JSON.stringify({dataDir:join(root,"state"),gatewayConfigPath:join(root,"missing-gateway.json")}));
    const noAuth=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_probe_case",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(noAuth.status,0,noAuth.stderr);
    const parsed=JSON.parse(noAuth.stdout);
    assert.equal(parsed.status,"probe_failed");
    assert.equal(parsed.reasonCode,"gateway_not_configured");
    assert.equal(parsed.ok,false);
    const leaked=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_probe_case",cwd:"D:\\fixture",authorization_url:"secret-auth-fixture"}),windowsHide:true,env});
    assert.equal(JSON.parse(leaked.stdout).reasonCode,"gateway_not_configured");
    assert.ok(!leaked.stdout.includes("secret-auth-fixture"),"probe 输出不回显授权链接");
    mkdirSync(join(root,"state"),{recursive:true});
    writeFileSync(join(root,"state","worker.lock"),"{}");
    const busy=spawnSync(process.execPath,[cli,"probe","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_probe_case",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(busy.status,1);
    assert.ok(JSON.parse(busy.stdout).error.includes("busy"),"持锁时 probe 应让位给命名进程");
  } finally {rmSync(root,{recursive:true});}
});
test("lock/unlock/policy 写公共策略：查询、幂等、读回复核与落盘格式",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-policy-")),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json"),policyDir=join(root,"policy");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
  const invoke=(command,sessionId)=>spawnSync(process.execPath,[cli,command,"--config",config],{encoding:"utf8",input:JSON.stringify({session_id:sessionId,cwd:"D:\\fixture"}),windowsHide:true});
  try {
    execFileSync(sqliteBin,[db,"CREATE TABLE session(id,title,directory,path,revert,title_source);INSERT INTO session VALUES('sess_fixture','原名','D:\\fixture',NULL,NULL,'generated');"]);
    execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('sess_fixture','D:\\fixture','原名',0,0,'completed');"]);
    writeFileSync(config,JSON.stringify({sessionDb:db,indexDb:index,sqliteBin,dataDir:join(root,"state"),titlePolicyDirectory:policyDir}));
    const before=invoke("policy","sess_fixture");
    assert.equal(before.status,0,before.stderr);
    assert.deepEqual(JSON.parse(before.stdout),{status:"policy",sessionId:"sess_fixture",policy:null},"未设置策略时 policy 为 null");
    const lock=invoke("lock","sess_fixture");
    assert.equal(lock.status,0,lock.stderr);
    assert.deepEqual(JSON.parse(lock.stdout),{status:"locked",sessionId:"sess_fixture",previous:null,policy:{version:1,locked:true}},"首次固定 previous 为 null，policy 透传公共策略结构");
    assert.deepEqual(JSON.parse(readFileSync(join(policyDir,"sess_fixture.json"),"utf8")),{version:1,locked:true},"落盘必须是公共策略 v1 格式");
    const reread=invoke("policy","sess_fixture");
    assert.deepEqual(JSON.parse(reread.stdout).policy,{version:1,locked:true},"查询须反映写入结果");
    const again=invoke("lock","sess_fixture");
    assert.equal(again.status,0,again.stderr);
    assert.deepEqual(JSON.parse(again.stdout),{status:"locked",sessionId:"sess_fixture",previous:{version:1,locked:true},policy:{version:1,locked:true}},"重复固定幂等成功且 previous 如实");
    const unlock=invoke("unlock","sess_fixture");
    assert.equal(unlock.status,0,unlock.stderr);
    assert.deepEqual(JSON.parse(unlock.stdout),{status:"unlocked",sessionId:"sess_fixture",previous:{version:1,locked:true},policy:{version:1,locked:false}},"解除固定返回 previous 与新策略");
    assert.deepEqual(JSON.parse(readFileSync(join(policyDir,"sess_fixture.json"),"utf8")),{version:1,locked:false},"解除固定落盘 locked:false 而非删除文件");
  } finally {rmSync(root,{recursive:true});}
});
test("lock/unlock/policy 目标会话不存在时报错，不静默写策略",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-policy-missing-")),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json"),policyDir=join(root,"policy");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
  const invoke=(command,sessionId)=>spawnSync(process.execPath,[cli,command,"--config",config],{encoding:"utf8",input:JSON.stringify({session_id:sessionId,cwd:"D:\\fixture"}),windowsHide:true});
  try {
    execFileSync(sqliteBin,[db,"CREATE TABLE session(id,title,directory,path,revert,title_source);INSERT INTO session VALUES('sess_other','他者','D:\\fixture',NULL,NULL,'generated');"]);
    execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('sess_other','D:\\fixture','他者',0,0,'completed');"]);
    writeFileSync(config,JSON.stringify({sessionDb:db,indexDb:index,sqliteBin,dataDir:join(root,"state"),titlePolicyDirectory:policyDir}));
    for(const command of ["lock","unlock","policy"]) {
      const run=invoke(command,"sess_missing");
      assert.equal(run.status,1,run.stderr);
      const parsed=JSON.parse(run.stdout);
      assert.equal(parsed.status,"failed",command+" 对不存在会话必须显式失败");
      assert.ok(parsed.error.includes("不存在"),command+" 的报错须说明目标会话不存在");
    }
    assert.ok(!existsSync(join(policyDir,"sess_missing.json")),"失败后不得残留策略文件");
  } finally {rmSync(root,{recursive:true});}
});
test("lock 双库不可读时上抛失败，不把“查不了”误报为“不存在”",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-policy-unreadable-")),config=join(root,"config.json"),policyDir=join(root,"policy");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
  try {
    writeFileSync(config,JSON.stringify({sessionDb:join(root,"missing-session.sqlite"),indexDb:join(root,"missing-index.sqlite"),sqliteBin,dataDir:join(root,"state"),titlePolicyDirectory:policyDir}));
    const run=spawnSync(process.execPath,[cli,"lock","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true});
    assert.equal(run.status,1,run.stderr);
    const parsed=JSON.parse(run.stdout);
    assert.equal(parsed.status,"failed");
    assert.ok(!parsed.error.includes("不存在"),"查询异常不得误报为会话不存在");
    assert.ok(!existsSync(join(policyDir,"sess_fixture.json")),"查询失败不得写策略");
  } finally {rmSync(root,{recursive:true});}
});
test("run 双库标题不一致时以 index_title_mismatch 显式失败，不弹 Toast",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-mismatch-")),db=join(root,"session.sqlite"),index=join(root,"index.sqlite"),config=join(root,"config.json");
  const sqliteBin=process.env.SQLITE_BIN||"sqlite3";
  const env={...process.env,OIL_ZCODE_TITLE_DISABLE_TOAST:"1"};delete env.OIL_ZCODE_REMOTE_URL;
  try {
    execFileSync(sqliteBin,[db,"CREATE TABLE session(id,title,directory,path,revert,title_source,task_type TEXT);CREATE TABLE message(id,session_id,time_created,time_updated,data,sequence);CREATE TABLE part(id,message_id,session_id,time_created,time_updated,data,sequence);INSERT INTO session(id,title,directory,path,revert,title_source) VALUES('sess_fixture','CLI 库标题','D:\\fixture',NULL,NULL,'generated');INSERT INTO message VALUES('u1','sess_fixture',1,1,'"+JSON.stringify({role:"user"})+"',1);INSERT INTO part VALUES('p1','u1','sess_fixture',1,1,'"+JSON.stringify({type:"text",text:"调研内容"})+"',1);"]);
    execFileSync(sqliteBin,[index,"CREATE TABLE tasks(task_id,workspace_path,title,archived,deleted,task_status);INSERT INTO tasks VALUES('sess_fixture','D:\\fixture','索引标题',0,0,'completed');"]);
    writeFileSync(config,JSON.stringify({sessionDb:db,indexDb:index,sqliteBin,dataDir:join(root,"state"),gatewayConfigPath:join(root,"missing-gateway.json")}));
    const run=spawnSync(process.execPath,[cli,"run","--apply","--config",config],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture",cwd:"D:\\fixture"}),windowsHide:true,env});
    assert.equal(run.status,1,run.stderr);
    const parsed=JSON.parse(run.stdout);
    assert.equal(parsed.status,"failed");
    assert.equal(parsed.reasonCode,"index_title_mismatch","双库不一致须带可诊断 reasonCode");
    assert.ok(parsed.error.includes("不一致"));
    assert.equal(parsed.toast,undefined,"本地校验失败不弹 Toast");
  } finally {rmSync(root,{recursive:true});}
});

test("status 与 doctor 传入不存在的 --config 时返回 reasonCode: not_configured",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-no-config-")),missing=join(root,"absent","config.json");
  try {
    for(const command of ["status","doctor"]) {
      const run=spawnSync(process.execPath,[cli,command,"--config",missing],{encoding:"utf8",input:JSON.stringify({session_id:"sess_fixture"}),windowsHide:true});
      assert.equal(run.status,1);
      const parsed=JSON.parse(run.stdout);
      assert.equal(parsed.status,"failed");
      assert.equal(parsed.reasonCode,"not_configured");
      assert.match(parsed.error,/尚未初始化|不存在/);
    }
    assert.equal(existsSync(join(root,"absent")),false,"配置文件缺失时不得建数据目录");
  } finally {rmSync(root,{recursive:true});}
});

test("doctor CLI 在 sqliteBin 缺失时仍输出结构化诊断而非直接崩溃",()=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-cli-sqlite-doctor-")),config=join(root,"config.json");
  const missingSqlite=join(root,"missing-sqlite3");
  try {
    writeFileSync(config,JSON.stringify({
      dataDir:join(root,"state"),
      transport:"source-server",
      sqliteBin:missingSqlite,
      gatewayConfigPath:join(root,"missing-gateway.json"),
    }));
    const run=spawnSync(process.execPath,[cli,"doctor","--config",config],{
      encoding:"utf8",
      input:JSON.stringify({session_id:"sess_fixture"}),
      windowsHide:true,
      env:{...process.env,ZCODE_DATA_BASE_DIR:root},
    });
    assert.equal(run.status,0,run.stderr);
    const parsed=JSON.parse(run.stdout);
    assert.equal(parsed.status,"not_ready");
    assert.equal(parsed.reasonCode,"sqlite_unavailable");
    assert.equal(parsed.sqlite.ok,false);
    assert.equal(parsed.sqlite.bin,missingSqlite);
    assert.equal(parsed.modelCheckError.reasonCode,"source_server_not_ready");
  } finally {rmSync(root,{recursive:true});}
});

test("set-model 校验宿主真实模型目录后原子写入并保留既有配置，不可用模型拒绝写入",async t=>{
  const root=mkdtempSync(join(tmpdir(),"z-title-set-model-")),config=join(root,"config.json"),dataDir=join(root,"state");
  t.after(()=>rmSync(root,{recursive:true}));
  const runDir=join(root,".zcode","server","run");
  mkdirSync(runDir,{recursive:true});
  const {randomUUID}=await import("node:crypto");
  const {VSBuffer}=await import("../../suian-zcode-common/vendor/buffer.js");
  const {BufferReader,BufferWriter,deserialize,serialize}=await import("../../suian-zcode-common/vendor/serialization.js");
  const server=new WebSocketServer({host:"127.0.0.1",port:0});
  t.after(()=>{for(const socket of server.clients)socket.terminate();server.close();});
  await once(server,"listening");
  const port=server.address().port,token=randomUUID();
  writeFileSync(join(runDir,"status.json"),JSON.stringify({state:"ready",host:"127.0.0.1",port}));
  writeFileSync(join(runDir,"ingress-token"),token);
  const view={providers:[{providerId:"zai",models:[{modelId:"glm-4.5-air",config:{optionSpecs:{reasoningLevel:{values:["low","high"]}}}}]}]};
  const send=(socket,header,value)=>{
    const writer=new BufferWriter();serialize(writer,header);serialize(writer,value);
    const body=writer.buffer.buffer,frame=Buffer.alloc(13);frame[0]=1;frame.writeUInt32BE(body.length,9);
    socket.send(frame);socket.send(body);
  };
  server.on("connection",socket=>{
    send(socket,[200]);
    socket.on("message",frame=>{
      const reader=new BufferReader(VSBuffer.wrap(frame.subarray(13)));
      const [,id,channel,method]=deserialize(reader);
      if(channel==="model-selection"&&method==="getView")send(socket,[201,id],view);
    });
  });
  const initial={registration:"native",transport:"source-server",dataDir,enabled:false,installedPluginsPath:join(root,"installed_plugins.json")};
  writeFileSync(config,JSON.stringify(initial,null,2));
  const invoke=async payload=>{
    const child=spawn(process.execPath,[cli,"set-model","--config",config],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:{...process.env,ZCODE_DATA_BASE_DIR:root}});
    let stdout="",stderr="";
    child.stdout.on("data",bytes=>stdout+=bytes);child.stderr.on("data",bytes=>stderr+=bytes);
    child.stdin.end(JSON.stringify(payload));
    const [status]=await once(child,"close");
    return {status,stdout,stderr};
  };
  const bad=await invoke({session_id:"sess_fixture",selection:{providerId:"zai",modelId:"missing-model",options:{reasoningLevel:"low"}},enable:true});
  assert.equal(bad.status,1);
  assert.equal(JSON.parse(bad.stdout).reasonCode,"naming_model_unavailable");
  assert.deepEqual(JSON.parse(readFileSync(config,"utf8")),initial,"不可用模型绝不能修改配置文件");
  const keepPaused=await invoke({session_id:"sess_fixture",selection:{providerId:"zai",modelId:"glm-4.5-air",options:{reasoningLevel:"low"}}});
  assert.equal(keepPaused.status,0,keepPaused.stdout+keepPaused.stderr);
  assert.equal(JSON.parse(keepPaused.stdout).enabled,false,"省略 enable 时必须保留既有主动暂停状态");
  assert.equal(JSON.parse(readFileSync(config,"utf8")).enabled,false);
  assert.deepEqual(JSON.parse(readFileSync(config,"utf8")).selection,{providerId:"zai",modelId:"glm-4.5-air",options:{reasoningLevel:"low"}});
  const ok=await invoke({session_id:"sess_fixture",selection:{providerId:"zai",modelId:"glm-4.5-air",options:{reasoningLevel:"high"}},enable:true});
  assert.equal(ok.status,0,ok.stdout+ok.stderr);
  const parsed=JSON.parse(ok.stdout);
  assert.equal(parsed.status,"model_configured");
  assert.equal(parsed.enabled,true);
  const saved=JSON.parse(readFileSync(config,"utf8"));
  assert.equal(saved.registration,"native");
  assert.equal(saved.transport,"source-server");
  assert.equal(saved.dataDir,dataDir);
  assert.equal(saved.enabled,true);
  assert.deepEqual(saved.selection,{providerId:"zai",modelId:"glm-4.5-air",options:{reasoningLevel:"high"}});
});

