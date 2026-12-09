import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {win32} from "node:path";
import {createHash} from "node:crypto";
import {commonRuntime} from "./common-access.mjs";

// 会话消息投影策略来自 common（client 契约）。readHistory 先确保就绪；
// recentSnapshot 是纯函数，同步消费已加载的策略。
let projectionPolicy;
export async function ensureProjectionPolicy(options={}) {
  projectionPolicy??=(await commonRuntime(options)).getConversationMessageProjectionPolicy;
  return projectionPolicy;
}

const SESSION_ID_RE=/^sess(?:ion)?_[A-Za-z0-9_-]+$/;
const runQuery=(dbPath,sql,sqliteBin)=>promisify(execFile)(sqliteBin,["-readonly","-json",dbPath,sql],{encoding:"utf8",windowsHide:true,maxBuffer:256*1024*1024});
// 会话库只读查询：会话行、消息头（去掉上下文快照）与分片行，按同一顺序输出；partData 决定分片带不带正文。
function historySql(sessionId,partData) {
  const quoted="'"+sessionId+"'";
  return [
    "PRAGMA query_only=ON; BEGIN;",
    "SELECT 'session' kind,id,'' message_id,0 missing_seq,0 sequence,0 time_created,id sort_key,json_object('id',id,'title',title,'directory',coalesce(path,directory),'revert',json(revert),'titleSource',title_source,'taskType',task_type) data FROM session WHERE id="+quoted,
    "UNION ALL SELECT 'message',id,'',sequence IS NULL,sequence,time_created,rowid,json_remove(data,'$.contextSnapshot') FROM message WHERE session_id="+quoted,
    "UNION ALL SELECT 'part',id,message_id,sequence IS NULL,sequence,time_created,id,"+partData+" FROM part WHERE session_id="+quoted,
    "ORDER BY kind,message_id,missing_seq,sequence,time_created,sort_key; COMMIT;"
  ].join("\n");
}
const PART_SHAPE="json_object('type',json_extract(data,'$.type'),'synthetic',json_extract(data,'$.synthetic'),'metadata',json_extract(data,'$.metadata'))";
const FULL_PART="CASE WHEN json_extract(data,'$.type')='text' THEN data ELSE "+PART_SHAPE+" END";
const LIGHT_PART="CASE WHEN json_extract(data,'$.type')='text' THEN json_remove(data,'$.text') ELSE "+PART_SHAPE+" END";
const parseRows=stdout=>stdout.trim()?JSON.parse(stdout):[];
function assemble(rows,sessionId,workspacePath) {
  const sessionRow=rows.find(r=>r.kind==="session");
  if(!sessionRow)throw new Error("会话不在指定 SQLite 库中");
  const session=JSON.parse(sessionRow.data);
  if(win32.normalize(session.directory).toLowerCase()!==win32.normalize(workspacePath).toLowerCase())throw new Error("会话数据库的工作区不匹配");
  const parts=new Map();
  for(const row of rows) {
    if(row.kind!=="part")continue;
    const list=parts.get(row.message_id)??[];
    list.push({...JSON.parse(row.data),id:row.id,sessionID:sessionId,messageID:row.message_id});
    parts.set(row.message_id,list);
  }
  return {session,messages:rows.filter(r=>r.kind==="message").map(r=>({
    info:{...JSON.parse(r.data),id:r.id,sessionID:sessionId},
    parts:parts.get(r.id)??[]
  }))};
}

export async function readHistory({dbPath,sessionId,workspacePath,sqliteBin="sqlite3"}) {
  await ensureProjectionPolicy();
  if(!SESSION_ID_RE.test(sessionId))throw new Error("无效会话 ID");
  const {stdout}=await runQuery(dbPath,historySql(sessionId,FULL_PART),sqliteBin);
  return assemble(JSON.parse(stdout),sessionId,workspacePath);
}

export function snapshotLimits(config={}) {
  const total=Object.hasOwn(config,"assistantMaxChars")?config.assistantMaxChars:2000,percent=Object.hasOwn(config,"assistantHeadPercent")?config.assistantHeadPercent:40;
  if(!Number.isSafeInteger(total)||total<2)return {total:2000,percent:40,reason:"assistantMaxChars 必须是至少为 2 的安全整数"};
  if(!Number.isInteger(percent)||percent<=0||percent>=100)return {total:2000,percent:40,reason:"assistantHeadPercent 必须是 1–99 的整数"};
  const head=Math.floor(total*percent/100);
  if(head<1||head>=total)return {total:2000,percent:40,reason:"字符预算和头部比例须保证首尾各有字符"};
  return {total,percent};
}

// 回退裁剪只用消息 ID，完整读取与轻量探测共用。
function activeMessages(messages,revert) {
  if(!revert?.targetMessageID)return messages;
  const ids=new Map(messages.map(m=>[m.info.id,m]));
  const targetIndex=messages.findIndex(m=>m.info.id===revert.targetMessageID);
  if(!revert.keptMessageIDs&&targetIndex<0)throw new Error("回退目标不在持久化历史中");
  const kept=revert.keptMessageIDs?revert.keptMessageIDs.map(id=>ids.get(id)).filter(Boolean):messages.slice(0,targetIndex);
  // 新回退结构以提交前的历史尾部为切点；切点后的消息属于新分支，不再写 createdMessageID。
  if(revert.branchCutAfterMessageID) {
    const cutIndex=messages.findIndex(m=>m.info.id===revert.branchCutAfterMessageID);
    return cutIndex>=0?[...kept,...messages.slice(cutIndex+1)]:kept;
  }
  const createdIndex=messages.findIndex(m=>m.info.id===revert.createdMessageID);
  return createdIndex>=0?[...kept,...messages.slice(createdIndex)]:kept;
}

const visibleText=message=>message.parts.filter(p=>p.type==="text"&&!p.ignored&&!p.synthetic).map(p=>p.text).join("").trim();
const notificationSource=message=>[message.info.source,message.info.metadata?.source,message.info.semantics?.source,...message.parts.map(p=>p.metadata?.source)].includes("task_notification");
// 通知的识别沿用改动前的规则：来源字段，或正文开头的标签。看标签时不排除标了 synthetic 的文本分片，
// 旧格式通知的正文只标在分片上；用于命名上下文的可见正文仍由 visibleText 过滤。
const isNotification=message=>notificationSource(message)||message.parts.filter(p=>p.type==="text"&&!p.ignored).map(p=>p.text??"").join("").trimStart().startsWith("<task-notification>");
// 真人轮次与后台通知的归属。逐条遍历时为每条助手消息记下“此刻”可归属的轮次，
// 与正文何时取回无关；同一消息在裁剪结果里重复出现时也保持逐条遍历的结果。
// direct 是直接挂在真人消息下的回复，assistant 另含通知触发的回复。
function userTurns(active,look) {
  const users=[],byUser=new Map(),notificationParents=new Map(),targets=new Map();
  active.forEach((message,position)=>{
    if(message.info.role==="user") {
      const {policy,text}=look(message);
      if(policy==="realUserInput") {
        const turn={id:message.info.id,user:text,direct:[],assistant:[]};users.push(turn);byUser.set(turn.id,turn);
      } else if(policy==="providerContextOnly"&&isNotification(message)) {
        const prior=[...users].reverse().find(turn=>turn.user);
        if(prior)notificationParents.set(message.info.id,prior);
      }
    } else if(message.info.role==="assistant") {
      const direct=byUser.get(message.info.parentID),turn=direct??notificationParents.get(message.info.parentID);
      if(turn)targets.set(position,{turn,direct:!!direct});
    }
  });
  return {users,byUser,notificationParents,targets};
}
function attachAssistant(turns,message,text,revert,position) {
  const parent=message.info.parentID;
  if(parent===revert?.createdMessageID&&text.endsWith("Rewound conversation to before message "+revert.targetMessageID+"."))return;
  const target=turns.targets.get(position);
  if(!target)return;
  target.turn.assistant.push(text);
  if(target.direct)target.turn.direct.push(text);
}
// 最近三轮的正文摘要：真人消息的前 1200 字与直接挂在它下面的回复全文。
// 通知触发的回复归在通知消息下，不算用户进展；截断预算等配置不影响摘要。
const turnsDigestOf=selected=>createHash("sha256").update(JSON.stringify({policy:1,turns:selected.map(t=>[t.id,t.user.slice(0,1200),t.direct])})).digest("hex");
function summarize({session,workspacePath,config,active,turns}) {
  const effective=turns.users.filter(t=>t.user),selected=effective.slice(-3);
  const {total,percent}=snapshotLimits(config),head=Math.floor(total*percent/100);
  const truncate=text=>{const chars=Array.from(text);return chars.length<=total?text:chars.slice(0,head).join("")+"\n…\n"+chars.slice(-(total-head)).join("");};
  const recent=selected.map(t=>({id:t.id,messages:[
    {role:"user",text:t.user.slice(0,1200)},
    ...t.assistant.length?[{role:"assistant",text:truncate(t.assistant.join("\n"))}]:[]
  ]}));
  // 去重指纹取所选轮次的完整内容，截断只作用于送给模型的上下文；形状与改动前一致，
  // 状态里已保存的指纹仍可比。快速退出另用只含真人消息与直接回复的正文摘要。
  const signature={policy:1,activeIds:active.map(m=>m.info.id),originalGoal:effective[0]?.user??"",recent:selected.map(t=>({id:t.id,user:t.user,assistant:t.assistant}))};
  return {
    title:session.title,
    taskType:session.taskType,
    fingerprint:createHash("sha256").update(JSON.stringify(signature)).digest("hex"),
    latestUserId:effective.at(-1)?.id,
    turnCount:effective.length,
    turnsDigest:turnsDigestOf(selected),
    context:{current_title:session.title,project_hint:win32.basename(workspacePath),original_goal:effective[0]?.user.slice(0,800)??"",recent_turns:recent}
  };
}

export function recentSnapshot({session,messages},workspacePath,config={}) {
  if(!projectionPolicy)throw new Error("投影策略未就绪：recentSnapshot 需在 readHistory 或 ensureProjectionPolicy 之后调用");
  const active=activeMessages(messages,session.revert);
  const turns=userTurns(active,message=>({policy:projectionPolicy(message),text:visibleText(message)}));
  active.forEach((message,position)=>{
    if(message.info.role!=="assistant"||projectionPolicy(message)!=="visibleAssistant")return;
    const text=visibleText(message);
    if(text)attachAssistant(turns,message,text,session.revert,position);
  });
  return summarize({session,workspacePath,config,active,turns});
}

// 轻量探测（#243）：Stop 没有用户进展时不必重建完整历史。
// 投影策略只在遗留上下文分支读取正文，正文只会把一条消息降为“仅供模型”；
// 所以去掉正文的分片已能确定“不可见”的消息，可能受正文影响的少数消息再单独取正文复核。
export async function readProgress({dbPath,sessionId,workspacePath,sqliteBin="sqlite3"}) {
  await ensureProjectionPolicy();
  if(!SESSION_ID_RE.test(sessionId))throw new Error("无效会话 ID");
  const {stdout}=await runQuery(dbPath,historySql(sessionId,LIGHT_PART),sqliteBin);
  const {session,messages}=assemble(parseRows(stdout),sessionId,workspacePath);
  const active=activeMessages(messages,session.revert);
  const judged=new Map(active.map(message=>[message.info.id,projectionPolicy(message)]));
  // 只补齐指定消息的正文分片，其余分片沿用轻量行；顺序与完整读取一致。
  const withTexts=async listed=>{
    const ids=listed.map(m=>"'"+m.info.id.replaceAll("'","''")+"'").join(",");
    const rows=parseRows((await runQuery(dbPath,[
      "PRAGMA query_only=ON;",
      "SELECT message_id,data FROM part WHERE session_id='"+sessionId+"' AND message_id IN ("+ids+") AND json_extract(data,'$.type')='text'",
      "ORDER BY message_id,sequence IS NULL,sequence,time_created,id;"
    ].join("\n"),sqliteBin)).stdout);
    const texts=new Map();
    for(const row of rows) {
      const list=texts.get(row.message_id)??[];
      list.push(JSON.parse(row.data));
      texts.set(row.message_id,list);
    }
    const full=new Map(listed.map(message=>{
      const loaded=texts.get(message.info.id)??[];
      if(loaded.length!==message.parts.filter(part=>part.type==="text").length)throw new Error("会话消息在探测期间发生变化");
      // 正文分片可能排在步骤标记等其它分片之后，按正文自身的次序对位
      let cursor=0;
      return [message.info.id,{...message,parts:message.parts.map(part=>part.type==="text"?{...loaded[cursor++],id:part.id,sessionID:sessionId,messageID:part.id}:part)}];
    }));
    return message=>full.get(message.info.id)??message;
  };
  // 用户消息：真人输入与合成隐藏可能被正文降级；非任务通知来源的仅供模型消息还可能以通知标签开头。
  const users=active.filter(message=>message.info.role==="user"&&(
    ["realUserInput","hiddenSynthetic"].includes(judged.get(message.info.id))||
    judged.get(message.info.id)==="providerContextOnly"&&!notificationSource(message)));
  const resolved=new Map(),userView=users.length?await withTexts(users):message=>message;
  const turns=userTurns(active,message=>{
    if(!resolved.has(message.info.id)) {
      const full=userView(message);
      resolved.set(message.info.id,{policy:projectionPolicy(full),text:visibleText(full)});
    }
    return resolved.get(message.info.id);
  });
  // 助手消息：只复核挂在最近三轮真人消息（或其后台通知）下的可见回复。
  const owners=new Set(turns.users.filter(t=>t.user).slice(-3).map(t=>t.id));
  for(const [notice,turn] of turns.notificationParents)if(owners.has(turn.id))owners.add(notice);
  const replies=[];
  active.forEach((message,position)=>{
    if(message.info.role==="assistant"&&judged.get(message.info.id)==="visibleAssistant"&&owners.has(message.info.parentID))replies.push({message,position});
  });
  const replyView=replies.length?await withTexts(replies.map(reply=>reply.message)):message=>message;
  for(const {message,position} of replies) {
    const full=replyView(message),text=visibleText(full);
    if(projectionPolicy(full)==="visibleAssistant"&&text)attachAssistant(turns,message,text,session.revert,position);
  }
  const {title,taskType,latestUserId,turnCount,turnsDigest}=summarize({session,workspacePath,config:{},active,turns});
  return {title,taskType,latestUserId,turnCount,turnsDigest};
}
