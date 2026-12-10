export const MCP_VERSION='2026-07-28';
const id={type:'string',pattern:'^[A-Za-z0-9_-]{1,80}$'};
const trialId={type:'string',pattern:'^[A-Za-z0-9_-]{1,160}$'};
const key={type:'string',pattern:'^[A-Za-z0-9_.:-]{1,128}$',description:'Persist and reuse this key when retrying the same intent.'};
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const tool=(name,title,description,inputSchema,readOnly=true)=>({name,title,description,inputSchema,annotations:{readOnlyHint:readOnly,destructiveHint:false,idempotentHint:true,openWorldHint:false}});
export const RESEARCH_TOOLS=[
  tool('research_workspace','Read research workspace','Read the authorized workspace, current experiments, reviews, and aggregate state.',schema()),
  tool('research_capabilities','Read runtime capabilities','Discover actual runner availability and execution limits.',schema()),
  tool('research_get_experiment','Inspect an experiment','Read authoritative state and retained history for one experiment.',schema({campaignId:id},['campaignId'])),
  tool('research_get_contract','Read scientific contract','Read the immutable goals, scorer bindings, split digests, and baseline identity.',schema({campaignId:id},['campaignId'])),
  tool('research_get_evidence','Read candidate evidence','Read a trial, measured observations, candidate artifacts, and execution receipt.',schema({campaignId:id,trialId},['campaignId','trialId'])),
  tool('research_create_experiment','Create an experiment','Create a bounded real retrieval benchmark or an explicitly synthetic experiment. A real runner rejects unbound scorers; it never substitutes fabricated measurements.',schema({campaignId:id,definition:{type:'object'}},['campaignId','definition']),false),
  tool('research_run_trial','Run one trial','Admit exactly one trial within the experiment limits. Returns a durable task when the client declares the tasks extension, otherwise an admission receipt with the trial identity.',schema({campaignId:id,idempotencyKey:key},['campaignId','idempotencyKey']),false),
  tool('research_control_search','Control a search','Start or pause admissions, or stop and cancel active trials. Pause allows current trials to finish.',schema({campaignId:id,action:{type:'string',enum:['start','pause','stop']},idempotencyKey:key},['campaignId','action','idempotencyKey']),false),
  tool('research_evaluate_holdout','Evaluate sealed holdout','Evaluate an eligible completed candidate on the sealed holdout using the pinned evaluator. This does not authorize promotion.',schema({campaignId:id,trialId,idempotencyKey:key},['campaignId','trialId','idempotencyKey']),false),
  tool('research_request_review','Request candidate review','Place a completed eligible candidate in the durable review queue.',schema({campaignId:id,trialId,idempotencyKey:key},['campaignId','trialId','idempotencyKey']),false),
  tool('research_record_review','Record candidate review','Record a decision and rationale for the exact candidate evidence. Approval requires all gates and the holdout; it does not deploy.',schema({campaignId:id,trialId,decision:{type:'string',enum:['approved','rejected']},note:{type:'string',minLength:1,maxLength:4000},idempotencyKey:key},['campaignId','trialId','decision','note','idempotencyKey']),false),
  tool('research_save_draft','Save experiment draft','Save a versioned experiment draft in the shared workspace.',schema({id:trialId,name:{type:'string',minLength:1,maxLength:160},definition:{type:'object'},expectedRevision:{type:'integer',minimum:0},idempotencyKey:key},['id','name','definition','idempotencyKey']),false),
  tool('research_save_dataset','Save dataset manifest','Validate and save a bounded private retrieval dataset with disjoint development, selection, and holdout cases. Use its dataset ID to create a measured experiment; workspace reads expose only its manifest.',schema({id:trialId,name:{type:'string',minLength:1,maxLength:160},description:{type:'string',maxLength:2000},manifest:{type:'object'},expectedRevision:{type:'integer',minimum:0},idempotencyKey:key},['id','name','manifest','idempotencyKey']),false),
  tool('research_annotate','Annotate evidence','Persist an annotation alongside campaign or trial evidence.',schema({id:trialId,campaignId:id,trialId,text:{type:'string',minLength:1,maxLength:4000},expectedRevision:{type:'integer',minimum:0},idempotencyKey:key},['id','campaignId','text','idempotencyKey']),false),
  tool('research_audit','Read workspace audit','Read the authorized append-only workspace audit.',schema()),
  tool('research_request_handoff','Request evidence handoff','Persist a delivery intent for an approved exact candidate. Supported targets create draft changes, verification, approval evidence, or preview requests; no merge or production deployment is authorized.',schema({campaignId:id,trialId,target:{type:'string',enum:['source','verify','approval','flightdeck']},idempotencyKey:key},['campaignId','trialId','target','idempotencyKey']),false),
  tool('research_get_handoff','Read evidence handoff','Read the durable handoff state and verified downstream receipt, if one exists.',schema({handoffId:trialId},['handoffId'])),
  tool('research_reconcile_handoff','Reconcile evidence handoff','Query the configured receiver using the persisted intent identity. Unknown outcomes are reconciled before submission is reconsidered.',schema({handoffId:trialId,idempotencyKey:key},['handoffId','idempotencyKey']),false),
];
export const MCP_CAPABILITIES={tools:{},resources:{subscribe:true},extensions:{'io.modelcontextprotocol/tasks':{}}};
export const RESOURCE_TEMPLATES=[
  {uriTemplate:'research://campaign/{campaignId}',name:'experiment',mimeType:'application/json'},
  {uriTemplate:'research://contract/{campaignId}',name:'scientific-contract',mimeType:'application/json'},
  {uriTemplate:'research://trial/{campaignId}/{trialId}',name:'candidate-evidence',mimeType:'application/json'},
];
