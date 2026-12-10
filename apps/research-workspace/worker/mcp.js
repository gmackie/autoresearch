import {MCP_VERSION,MCP_CAPABILITIES,RESEARCH_TOOLS,RESOURCE_TEMPLATES} from './mcp-catalog.js';
const encoder=new TextEncoder();
const TASK_EXTENSION='io.modelcontextprotocol/tasks';
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
class RpcError extends Error{constructor(code,message,data){super(message);this.code=code;this.data=data;}}
const invalid=message=>{throw new RpcError(-32602,message);};
const complete=(body={})=>({resultType:'complete',...body});
const toolResult=(value,isError=false)=>complete({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:object(value)?value:{value},isError});
const taskId=(campaign,trial)=>`trial.${campaign}.${trial}`;
function parseTask(id){const m=/^trial\.([A-Za-z0-9_-]{1,80})\.([A-Za-z0-9_-]{1,160})$/.exec(id||'');if(!m)invalid('Unknown task.');return {campaignId:m[1],trialId:m[2]};}
const hasTasks=params=>object(params?._meta?.['io.modelcontextprotocol/clientCapabilities']?.extensions?.[TASK_EXTENSION]);
function requireTasks(params){if(!hasTasks(params))throw new RpcError(-32021,'Declare the tasks extension on this request.',{requiredCapabilities:{extensions:{[TASK_EXTENSION]:{}}}});}
function validateArguments(args,schema){
  if(!object(args))invalid('Tool arguments must be an object.');
  for(const key of schema.required||[])if(!(key in args))invalid(`Missing argument: ${key}.`);
  for(const [key,value]of Object.entries(args)){
    const rule=schema.properties[key];if(!rule)invalid(`Unknown argument: ${key}.`);
    if(rule.type==='object'&&!object(value)||rule.type==='string'&&typeof value!=='string'||rule.type==='integer'&&!Number.isSafeInteger(value))invalid(`Invalid argument type: ${key}.`);
    if(rule.enum&&!rule.enum.includes(value)||rule.pattern&&!new RegExp(rule.pattern).test(value)||rule.minLength!=null&&value.length<rule.minLength||rule.maxLength!=null&&value.length>rule.maxLength||rule.minimum!=null&&value<rule.minimum)invalid(`Invalid argument value: ${key}.`);
  }
}
function resourcePath(uri){
  if(uri==='research://workspace')return '/workspace';
  if(uri==='research://repositories')return '/repository/runs';
  let repository=/^research:\/\/repository\/([A-Za-z0-9_-]{1,80})$/.exec(uri||'');if(repository)return `/repository/runs/${repository[1]}`;
  repository=/^research:\/\/repository-trial\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,80})$/.exec(uri||'');if(repository)return `/repository/runs/${repository[1]}/trials/${repository[2]}`;
  let m=/^research:\/\/(campaign|contract|links)\/([A-Za-z0-9_-]{1,80})$/.exec(uri||'');
  if(m)return `/campaigns/${m[2]}${m[1]==='campaign'?'':'/'+m[1]}`;
  m=/^research:\/\/trial\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,160})$/.exec(uri||'');
  if(m)return `/campaigns/${m[1]}/trials/${m[2]}`;
  invalid('Unknown research resource.');
}
function trialFrom(value,id){return value.trial||value.state?.trials?.find(t=>t.id===id);}
export function taskForTrial(campaignId,trial){
  const terminal=['completed','failed','cancelled'].includes(trial.phase);
  const status=trial.phase==='cancelled'?'cancelled':terminal?'completed':'working';
  return {taskId:taskId(campaignId,trial.id),status,statusMessage:trial.phase,createdAt:new Date(trial.startedAt||trial.admittedAt||0).toISOString(),lastUpdatedAt:new Date(trial.finishedAt||trial.heartbeat||trial.startedAt||0).toISOString(),ttlMs:null,pollIntervalMs:2000,...(status==='completed'?{result:toolResult({campaignId,trial},trial.phase==='failed')}:{} )};
}
async function getTask(id,api){const ids=parseTask(id);let value;try{value=await api(`/campaigns/${ids.campaignId}/trials/${ids.trialId}`);}catch(error){if(error.status===404)invalid('Unknown task.');throw error;}const trial=trialFrom(value,ids.trialId);if(!trial)invalid('Unknown task.');return taskForTrial(ids.campaignId,trial);}
async function callTool(name,args,params,api){
  const definition=RESEARCH_TOOLS.find(t=>t.name===name);if(!definition)invalid('Unknown tool.');validateArguments(args,definition.inputSchema);
  if(name==='research_repository_action'&&['validate','approve','handoff'].includes(args.action)&&!args.candidateId)invalid('This repository action requires candidateId.');
  const campaign=args.campaignId&&`/campaigns/${args.campaignId}`;
  const {idempotencyKey,...record}=args;
  switch(name){
    case 'research_workspace':return toolResult(await api('/workspace'));
    case 'research_capabilities':return toolResult(await api('/runtime'));
    case 'research_get_paradigms':return toolResult(await api('/paradigms'));
    case 'research_repository_capabilities':return toolResult(await api('/repository/capabilities'));
    case 'research_repository_example':return toolResult(await api('/repository/example'));
    case 'research_repository_source_snapshot':return toolResult(await api('/repository/source-acquisition',args.input));
    case 'research_repository_list':return toolResult(await api('/repository/runs'));
    case 'research_repository_create':return toolResult(await api('/repository/runs',{name:args.name,input:args.input,idempotencyKey}));
    case 'research_repository_get':return toolResult(await api(`/repository/runs/${args.runId}`));
    case 'research_repository_action':return toolResult(await api(`/repository/runs/${args.runId}/actions`,{action:args.action,idempotencyKey,...(args.candidateId?{candidateId:args.candidateId}:{})}));
    case 'research_repository_evidence':return toolResult(await api(`/repository/runs/${args.runId}/trials/${args.candidateId}`));
    case 'research_repository_events':return toolResult(await api(`/repository/runs/${args.runId}/events${args.cursor===undefined?'':`?cursor=${args.cursor}`}`));
    case 'research_get_experiment':return toolResult(await api(campaign));
    case 'research_get_contract':return toolResult(await api(campaign+'/contract'));
    case 'research_get_system_links':return toolResult(await api(campaign+'/links'));
    case 'research_get_evidence':return toolResult(await api(`${campaign}/trials/${args.trialId}`));
    case 'research_audit':return toolResult(await api('/workspace/audit'));
    case 'research_get_handoff':return toolResult(await api(`/handoffs/${args.handoffId}`));
    case 'research_reconcile_handoff':return toolResult(await api(`/handoffs/${args.handoffId}/reconcile`,{idempotencyKey}));
    case 'research_create_experiment':return toolResult(await api(campaign,{campaign:{...args.definition,id:args.campaignId},trials:[]}));
    case 'research_run_trial':{
      const value=await api(campaign+'/commands',{action:'step',idempotencyKey});
      const id=value.command?.trialId||value.state?.trials?.find(t=>t.requestId===`command:${idempotencyKey}`)?.id;
      if(id&&hasTasks(params)){const task=await getTask(taskId(args.campaignId,id),api);return {...task,resultType:'task'};}
      return toolResult({...value,taskId:id?taskId(args.campaignId,id):null});
    }
    case 'research_control_search':return toolResult(await api(campaign+'/commands',{action:args.action,idempotencyKey}));
    case 'research_evaluate_holdout':return toolResult(await api(campaign+'/commands',{action:'holdout',trialId:args.trialId,idempotencyKey}));
    default:{const actions={research_request_review:'review.request',research_record_review:'review.record',research_save_draft:'draft.save',research_save_dataset:'dataset.save',research_annotate:'annotation.save',research_request_handoff:'handoff.request'};return toolResult(await api('/workspace/commands',{action:actions[name],record,idempotencyKey}));}
  }
}
async function subscribe(message,request,api,openStream){
  const filter=message.params?.notifications||{},uris=filter.resourceSubscriptions||[],ids=filter.taskIds||[];
  if(!Array.isArray(uris)||!Array.isArray(ids)||uris.length+ids.length>32)invalid('Subscribe to at most 32 resources or tasks.');
  if(ids.length)requireTasks(message.params);
  // Authorize every requested resource before acknowledging a stream.
  for(const uri of uris)await api(resourcePath(uri));
  for(const id of ids)await getTask(id,api);
  const upstream=await openStream();if(!upstream.webSocket)throw new RpcError(-32603,'Workspace stream unavailable.');
  const socket=upstream.webSocket;socket.accept();
  let active=true,controller,processing=Promise.resolve(),timer;
  const meta={'io.modelcontextprotocol/subscriptionId':message.id};
  const send=value=>{if(active)controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(value)}\n\n`));};
  const stop=()=>{if(!active)return;active=false;clearInterval(timer);try{socket.close(1000,'Subscription ended');}catch{}try{controller.close();}catch{}};
  const stream=new ReadableStream({start(c){controller=c;send({jsonrpc:'2.0',method:'notifications/subscriptions/acknowledged',params:{_meta:meta,notifications:{resourceSubscriptions:uris,taskIds:ids,...(filter.resourcesListChanged?{resourcesListChanged:true}:{})}}});},cancel:stop});
  socket.addEventListener('message',()=>{processing=processing.then(async()=>{
    if(!active)return;
    try{
      // Re-check membership on each emission. Revocation also closes the
      // source WebSocket in WorkspaceDO.
      await api('/workspace');
      for(const uri of uris)send({jsonrpc:'2.0',method:'notifications/resources/updated',params:{_meta:meta,uri}});
      if(filter.resourcesListChanged)send({jsonrpc:'2.0',method:'notifications/resources/list_changed',params:{_meta:meta}});
      for(const id of ids)send({jsonrpc:'2.0',method:'notifications/tasks',params:{_meta:meta,...await getTask(id,api)}});
    }catch{stop();}
  });});
  socket.addEventListener('close',stop);socket.addEventListener('error',stop);request.signal.addEventListener('abort',stop,{once:true});
  timer=setInterval(()=>{try{if(active)controller.enqueue(encoder.encode(': keepalive\n\n'));}catch{stop();}},20000);
  return new Response(stream,{headers:{'content-type':'text/event-stream','cache-control':'no-store','x-content-type-options':'nosniff'}});
}
export async function handleMcp(message,request,{api,openStream}){
  const reply=result=>Response.json({jsonrpc:'2.0',id:message.id,result},{headers:{'cache-control':'no-store'}});
  try{
    if(!object(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string'||Array.isArray(message))throw new RpcError(-32600,'Invalid JSON-RPC request.');
    if(message.id===undefined){if(message.method.startsWith('notifications/'))return new Response(null,{status:202});throw new RpcError(-32600,'A request ID is required.');}
    if(typeof message.id!=='string'&&!Number.isSafeInteger(message.id))throw new RpcError(-32600,'Invalid request ID.');
    const params=message.params||{};
    const metaVersion=params._meta?.['io.modelcontextprotocol/protocolVersion'],headerVersion=request.headers.get('mcp-protocol-version');
    if(metaVersion&&headerVersion&&metaVersion!==headerVersion)throw new RpcError(-32020,'Protocol version header does not match request metadata.');
    const version=metaVersion||headerVersion,supported=[MCP_VERSION,'2025-11-25'];
    if(version&&!supported.includes(version))throw new RpcError(-32022,'Unsupported protocol version.',{supported,requested:version});
    for(const [header,expected]of [['mcp-method',message.method],['mcp-name',message.method.startsWith('tasks/')?params.taskId:message.method==='tools/call'?params.name:undefined]])if(request.headers.has(header)&&request.headers.get(header)!==expected)throw new RpcError(-32020,'Routing header does not match the request.');
    switch(message.method){
      case 'server/discover':return reply(complete({supportedVersions:supported,capabilities:MCP_CAPABILITIES,_meta:{'io.modelcontextprotocol/serverInfo':{name:'autoresearch',version:'2.0.0'}}}));
      case 'initialize':return reply({protocolVersion:'2025-11-25',capabilities:{tools:{},resources:{}},serverInfo:{name:'autoresearch',version:'2.0.0'},instructions:'Use idempotency keys for commands. Real and synthetic runners are explicitly distinguished.'});
      case 'ping':return reply(complete());
      case 'tools/list':return reply(complete({tools:RESEARCH_TOOLS}));
      case 'tools/call':try{return reply(await callTool(params.name,params.arguments||{},params,api));}catch(error){if(error instanceof RpcError)throw error;return reply(toolResult({error:error.message},true));}
      case 'resources/templates/list':return reply(complete({resourceTemplates:RESOURCE_TEMPLATES}));
      case 'resources/list':{const snapshot=await api('/workspace');return reply(complete({resources:[{uri:'research://workspace',name:'workspace',mimeType:'application/json'},{uri:'research://repositories',name:'repository-experiments',mimeType:'application/json'},...(snapshot.state?.campaigns||[]).map(c=>({uri:`research://campaign/${c.id}`,name:c.name,mimeType:'application/json'}))]}));}
      case 'resources/read':return reply(complete({contents:[{uri:params.uri,mimeType:'application/json',text:JSON.stringify(await api(resourcePath(params.uri)))}]}));
      case 'tasks/get':requireTasks(params);return reply(complete(await getTask(params.taskId,api)));
      case 'tasks/update':requireTasks(params);await getTask(params.taskId,api);return reply(complete());
      case 'tasks/cancel':{requireTasks(params);const ids=parseTask(params.taskId);await getTask(params.taskId,api);const digest=await crypto.subtle.digest('SHA-256',encoder.encode(params.taskId));const key=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');await api(`/campaigns/${ids.campaignId}/commands`,{action:'cancel-trial',trialId:ids.trialId,idempotencyKey:`mcp-cancel:${key}`});return reply(complete());}
      case 'subscriptions/listen':return await subscribe(message,request,api,openStream);
      default:throw new RpcError(-32601,'Method not found.');
    }
  }catch(error){return Response.json({jsonrpc:'2.0',...(message?.id!=null?{id:message.id}:{}),error:{code:error instanceof RpcError?error.code:-32603,message:error instanceof RpcError?error.message:'Research operation failed.',...(error.data?{data:error.data}:{})}},{headers:{'cache-control':'no-store'}});}
}
