import {hydrateCreativeDocument} from "./creative-payloads.mjs";
import {readStoryboardDraft} from "../canvas-text-content.mjs";
import{randomUUID,createHash}from"node:crypto";
import {claimSkillJobGrant} from "./skill-job-grants.mjs";
import{EXECUTION_MODES,assertJobTransition}from"./contracts.mjs";
const problem=code=>Object.assign(new Error(code),{code,statusCode:409});
const invalid=code=>Object.assign(new Error(code),{code,statusCode:400});
export function writeTransaction(db,fn){
 db.exec("BEGIN IMMEDIATE");
 try{
  const result=fn();
  if(result&&typeof result.then==="function")throw Error("async_transaction_forbidden");
  db.exec("COMMIT");return result;
 }catch(e){db.exec("ROLLBACK");throw e}
}
export function stableJson(value){
 if(Array.isArray(value))return"["+value.map(stableJson).join(",")+"]";
 if(value!==null&&typeof value==="object")return"{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stableJson(value[k])).join(",")+"}";
 if(value===undefined)throw Error("undefined_in_frozen_snapshot");
 return JSON.stringify(value);
}
/** The frozen job payload must not carry a provider key into the task database. */
export function assertNoRawCredentials(value,depth=0){
 if(depth>40)throw Object.assign(Error("invalid_job_request"),{code:"invalid_job_request",statusCode:400});
 if(!value||typeof value!=="object")return;
 if(Array.isArray(value)){for(const item of value)assertNoRawCredentials(item,depth+1);return}
 for(const [key,nested] of Object.entries(value)){
  if(/^(api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|private[_-]?key|secret)$/i.test(key))
   throw Object.assign(Error("raw_credentials_forbidden"),{code:"raw_credentials_forbidden",statusCode:400});
  assertNoRawCredentials(nested,depth+1);
 }
}
/** Generation inputs only: moving or resizing a node and transient execution UI
 * state never change the frozen request. Keep every unknown metadata field
 * (fail closed on newly introduced generation controls).
 * This projection is mirrored by backend-source-fingerprint.ts.
 */
const PRESENTATION_META=new Set(["status","errorDetails","comfyExecution","videoTask","textVersions",
 "videoDownloadError","skillTrace","skillMetrics","interactive","groupId",
 "fontSize","freeResize"]);
function generationNode(node){
 const {title,position,width,height,metadata,...rest}=node;
 if(!metadata)return rest;
 const safe={...metadata};
 for(const key of PRESENTATION_META)delete safe[key];
 if(safe.comfyWorkflow){
  safe.comfyWorkflow={...safe.comfyWorkflow};
  delete safe.comfyWorkflow.lastRunId;
  // Validation status can be cleared by backup/import or an unavailable instance;
  // the actual template, inputs and explicit instance identity stay fingerprinted.
  delete safe.comfyWorkflow.bindingState;
 }
 if(safe.comfyMediaPreset){
  safe.comfyMediaPreset={...safe.comfyMediaPreset};
  delete safe.comfyMediaPreset.lastRunId;
 }
 if(Array.isArray(safe.images))safe.images=safe.images.map(image=>{
  const {status,errorDetails,...stable}=image;return stable;
 });
 return Object.keys(safe).length?{...rest,metadata:safe}:rest;
}
/** A completed resource is a saved input snapshot, not a request to re-run its provenance.
 * The explicit target still traverses its parents even when it has old content. */
function isMaterializedGenerationResource(node){
 const kind=node?.type,meta=node?.metadata;
 if(!["text","image","video","audio"].includes(kind)||!meta)return false;
 return typeof meta.content==="string"&&meta.content.length>0||
  kind==="text"&&typeof meta.prompt==="string"&&meta.prompt.length>0||
  kind==="image"&&Array.isArray(meta.images)&&meta.images.some(image=>
   typeof image?.content==="string"&&image.content.length>0&&
   typeof image?.storageKey==="string"&&image.storageKey.length>0);
}
/** The original full-node digest remains readable for jobs created before v2. */
function sourceDigest(document,targetNodeId,version,materializedBoundary=true){
 if(!Array.isArray(document?.nodes)||!Array.isArray(document?.connections))throw problem("invalid_project_document");
 const byId=new Map(document.nodes.map(node=>[node.id,node]));
 if(byId.size!==document.nodes.length||!byId.has(targetNodeId))throw problem("stale_generation_source");
 const parents=new Map();
 for(const edge of document.connections){
  if(!byId.has(edge.fromNodeId)||!byId.has(edge.toNodeId))throw problem("stale_generation_source");
  const edges=parents.get(edge.toNodeId)||[];
  edges.push(edge);parents.set(edge.toNodeId,edges);
 }
 const ids=new Set(),visiting=new Set(),incoming=[];
 function visit(id){
  if(visiting.has(id))throw problem("cyclic_generation_source");
  if(ids.has(id))return;
  visiting.add(id);
   // Existing outputs are input snapshots: don't follow provenance back to a
   // source job which may now consume the result. v1 hashes stay unchanged.
   if(version===1||!materializedBoundary||id===targetNodeId||!isMaterializedGenerationResource(byId.get(id))){
    for(const edge of parents.get(id)||[]){
     incoming.push(edge);
     visit(edge.fromNodeId);
    }
    if(version===2){
     const target=byId.get(id);
     const slotBindings=[target?.metadata?.comfyMediaPreset,...Object.values(target?.metadata?.comfyWorkflowSelections||{})].filter(Boolean);
     for(const [slotId,ref] of Object.entries(Object.assign({},...slotBindings.map(binding=>binding.slots||{})))){
      if(!ref||typeof ref.nodeId!=="string"||!byId.has(ref.nodeId))throw problem("stale_generation_source");
      const source=byId.get(ref.nodeId);
      incoming.push({fromNodeId:ref.nodeId,fromPortId:source.type,toNodeId:id,toPortId:slotId,mediaAssetId:ref.imageId??null});
      if(ref.nodeId!==id)visit(ref.nodeId);
     }
    }
   }
   visiting.delete(id);ids.add(id);
 }
 visit(targetNodeId);
 const nodes=[...ids].sort().map(id=>version===2?generationNode(byId.get(id)):byId.get(id));
 const edges=version===2?incoming.map(({id,...edge})=>edge):incoming;
 edges.sort((a,b)=>stableJson(a).localeCompare(stableJson(b)));
 return createHash("sha256").update(stableJson({nodes,incoming:edges})).digest("hex");
}
export function fingerprintSource(document,targetNodeId){
 return "v2:"+sourceDigest(document,targetNodeId,2);
}
export function fingerprintSourceLegacy(document,targetNodeId){
 return sourceDigest(document,targetNodeId,1);
}
/** Existing standalone Comfy jobs pinned their complete executable request,
 * but old full-node hashes also captured harmless UI/layout changes. Replay
 * only when every executable input can be reverified from that frozen snapshot.
 * Legacy model/media-input jobs retain strict old-hash verification.
 */
function matchesLegacyStandaloneComfy(document,targetNodeId,snapshot){
 if(snapshot?.adapterKind!=="comfy"||!snapshot.comfyRequest||!snapshot.comfyTemplate)return false;
 const request=snapshot.comfyRequest;
 if(request.instanceId!==snapshot.instanceId||!Array.isArray(request.nodes)||request.nodes.length!==1||
   request.nodes[0].id!==targetNodeId||!Array.isArray(request.edges)||request.edges.length||
   !Array.isArray(request.externalInputs)||request.externalInputs.length)return false;
 if(document.connections.some(e=>e.toNodeId===targetNodeId))return false;
 const source=document.nodes.find(n=>n.id===targetNodeId);
 if(source?.type!=="comfy:workflow")return false;
 const binding=source.metadata?.comfyWorkflow;
 // A backup/import can clear the local instance binding AFTER this GPU job
 // succeeded. That prohibits a NEW submit, not adoption of an already-collected
 // artifact when the exact frozen template, overrides, and input graph match.
 const validBinding=binding?.bindingState==="bound"||
  binding?.bindingState==="needs-instance-binding"&&binding.instanceId===undefined;
 if(!validBinding||
   binding.templateId!==request.nodes[0].templateId||
   binding.templateRevision!==request.nodes[0].templateRevision||
   binding.templateId!==snapshot.comfyTemplate.id||
   binding.templateRevision!==snapshot.comfyTemplate.revision||
   binding.instanceId&&binding.instanceId!==snapshot.instanceId)return false;
 try{return stableJson(binding.inputOverrides??{})===stableJson(request.nodes[0].inputOverrides??{})}
 catch{return false}
}
/** Jobs submitted before materialized snapshot boundaries used the full v2 ancestry.
 * Verify those frozen jobs with their original algorithm so in-flight results can
 * still be materialized, without weakening the new generation's source fence. */
function previousV2Fingerprint(document,targetNodeId){
 return "v2:"+sourceDigest(document,targetNodeId,2,false);
}
export function matchesSourceFingerprint(document,targetNodeId,frozenFingerprint,snapshot){
 if(typeof frozenFingerprint!=="string")return false;
 if(frozenFingerprint.startsWith("v2c:")){
  const binding=snapshot?.comfyTargetBinding;
  if(snapshot?.adapterKind!=="comfy"||!binding||typeof binding.mode!=="string"||!binding.binding)return false;
  const makeDigest=graphFingerprint=>"v2c:"+createHash("sha256").update(stableJson({graphFingerprint,targetBinding:binding})).digest("hex");
  if(frozenFingerprint===makeDigest(fingerprintSource(document,targetNodeId)))return true;
  try{return frozenFingerprint===makeDigest(previousV2Fingerprint(document,targetNodeId))}catch{return false}
 }
 if(frozenFingerprint.startsWith("v2:")){
  if(fingerprintSource(document,targetNodeId)===frozenFingerprint)return true;
  try{return previousV2Fingerprint(document,targetNodeId)===frozenFingerprint}catch{return false}
 }
 if(!/^[a-f0-9]{64}$/.test(frozenFingerprint))return false;
 if(fingerprintSourceLegacy(document,targetNodeId)===frozenFingerprint)return true;
 return matchesLegacyStandaloneComfy(document,targetNodeId,snapshot);
}
const emit=(db,jobId,kind,payload)=>db.prepare("INSERT INTO job_events(job_id,kind,payload_json,created_at) VALUES(?,?,?,?)").run(jobId,kind,stableJson(payload),Date.now());
/** Caller must own BEGIN IMMEDIATE; Task P2a links Job and Attempt atomically. */
export function submitJobInTransaction(db,{jobId=randomUUID(),principal="local-owner",projectId=null,targetNodeId=null,expectedProjectRevision=null,sourceNodeFingerprint=null,idempotencyKey,requestFingerprint,executionMode,snapshot,skillAuthorizationId,requireSkillGrant=false}){
 if(!idempotencyKey||!requestFingerprint||!EXECUTION_MODES.includes(executionMode)||!snapshot||typeof snapshot!=="object")throw invalid("invalid_job_request");
 assertNoRawCredentials(snapshot);
 const sketch=snapshot.dramaSketch;
 const comfySketchUseCase=sketch&&snapshot.adapterKind==="comfy"?snapshot.comfyTemplate?.mediaUseCase:undefined;
 const comfySketchMode=snapshot.comfyTargetBinding?.generationMode;
 const comfyPromptPort=comfySketchUseCase?.modeBindings?.[comfySketchMode]?.promptPortId??comfySketchUseCase?.promptPortId;
 const sketchPrompt=comfySketchUseCase?snapshot.comfyRequest?.nodes?.[0]?.inputOverrides?.[comfyPromptPort]:snapshot.task?.prompt;
 if(sketch!==undefined&&(!projectId||!(comfySketchUseCase?
   comfySketchUseCase.channel==="image"&&snapshot.comfyTargetBinding?.mode==="image"&&
    snapshot.comfyRequest?.rootOutputs?.length===1&&snapshot.comfyRequest.rootOutputs[0]?.portId===comfySketchUseCase.primaryOutputPortId:
   snapshot.adapterKind==="model"&&snapshot.task?.kind==="image"&&snapshot.task.count===1&&
    snapshot.task.size==="1024x1536"&&!snapshot.task.writeBack&&!snapshot.task.operation)||
   !sketch||Object.keys(sketch).length!==(sketch.format===undefined?4:5)||
   sketch.format!==undefined&&!["single","quad","grid"].includes(sketch.format)||sketch.storyboardNodeId!==targetNodeId||
   ![sketch.episodeId,sketch.shotId].every(id=>typeof id==="string"&&id.length>0&&id.length<=256)||
   typeof sketchPrompt!=="string"||
   sketch.inputFingerprint!==createHash("sha256").update(sketchPrompt).digest("hex")))throw invalid("invalid_job_request");
 if(projectId===null&&(targetNodeId!==null||expectedProjectRevision!==null||sourceNodeFingerprint!==null))throw invalid("invalid_project_reference");
 if(projectId!==null&&(!targetNodeId||!Number.isSafeInteger(expectedProjectRevision)||!sourceNodeFingerprint))throw invalid("generation_save_barrier_required");
 return (()=>{
  const scope=projectId??"";
  const existing=db.prepare("SELECT id,request_fingerprint,execution_mode,snapshot_json,target_node_id,expected_project_revision,source_fingerprint FROM jobs WHERE principal=? AND project_scope=? AND idempotency_key=?").get(principal,scope,idempotencyKey);
  // Do not trust only the caller-provided request fingerprint: compare the actual frozen payload and source fence.
  if(existing){if(existing.request_fingerprint!==requestFingerprint||existing.execution_mode!==executionMode||existing.snapshot_json!==stableJson(snapshot)||existing.target_node_id!==targetNodeId||existing.expected_project_revision!==expectedProjectRevision||existing.source_fingerprint!==sourceNodeFingerprint)throw problem("idempotency_key_conflict");return{jobId:existing.id,existing:true}}
  // Keep non-text model jobs serialized per source. Text generation is an
  // explicit per-click request; older text jobs (including unknown outcomes)
  // must not block another independent request. Never replay old jobs here.
  // Every new request still has its own idempotency key and credential fence.
  if(projectId!==null&&((snapshot.adapterKind==="model"&&snapshot.task?.kind!=="text")||snapshot.adapterKind==="comfy")){
   const projectRow=db.prepare("SELECT document_json FROM projects WHERE id=?").get(projectId);
   const source=projectRow&&hydrateCreativeDocument(db,projectId,JSON.parse(projectRow.document_json)).nodes?.find(node=>node.id===targetNodeId);
   const mediaSource=["image","video","audio"].includes(source?.type);
   const active=db.prepare("SELECT id,snapshot_json FROM jobs WHERE principal=? AND project_id=? AND target_node_id=? AND status NOT IN ('succeeded','failed','cancelled')")
    .all(principal,projectId,targetNodeId).find(row=>{
     const previous=JSON.parse(row.snapshot_json);
     if(sketch||previous.dramaSketch)return Boolean(sketch&&previous.dramaSketch&&
      previous.dramaSketch.episodeId===sketch.episodeId&&previous.dramaSketch.shotId===sketch.shotId);
     return mediaSource||snapshot.adapterKind==="model"&&previous.adapterKind==="model"&&previous.task?.kind!=="text";
    });
   if(active)throw problem("backend_prior_job_not_terminal");
  }
  // The immutable credential reference is checked under the same write
  // transaction as inserting the JobSnapshot, after idempotency lookup.
  if(snapshot.channelId!==undefined||snapshot.secretVersionRef!==undefined){
   if(typeof snapshot.channelId!=="string"||!snapshot.channelId||
      typeof snapshot.secretVersionRef!=="string"||!snapshot.secretVersionRef)
    throw invalid("credential_reference_required");
   const credential=db.prepare("SELECT channel_id,revoked_at FROM credential_versions WHERE id=?")
     .get(snapshot.secretVersionRef);
   if(!credential||credential.channel_id!==snapshot.channelId)
    throw Object.assign(Error("credential_missing"),{code:"credential_missing",statusCode:404});
   if(credential.revoked_at!==null)throw problem("credential_revoked");
  }
  if(projectId!==null){
   const project=db.prepare("SELECT document_json,revision,deleted_at FROM projects WHERE id=?").get(projectId);
   if(!project||project.deleted_at!==null||project.revision!==expectedProjectRevision)throw problem("stale_generation_source");
   const graph=hydrateCreativeDocument(db,projectId,JSON.parse(project.document_json));
   if(sketch){
    const source=graph.nodes.find(node=>node.id===targetNodeId);
    const draft=source?.type==="drama:storyboard"&&
     readStoryboardDraft(source.metadata?.dramaDraft||source.metadata?.dramaConfirmed||source.metadata?.content||"");
    if(!draft||!draft.shots.some(shot=>shot.id===sketch.shotId&&shot.episodeId===sketch.episodeId&&
     (shot.action?.trim()||shot.description.trim())))throw problem("stale_generation_source");
   }
   const current=snapshot.adapterKind==="comfy"&&snapshot.comfyTargetBinding?
    "v2c:"+createHash("sha256").update(stableJson({graphFingerprint:fingerprintSource(graph,targetNodeId),targetBinding:snapshot.comfyTargetBinding})).digest("hex"):
    sourceNodeFingerprint.startsWith("v2:")?fingerprintSource(graph,targetNodeId):fingerprintSourceLegacy(graph,targetNodeId);
   if(current!==sourceNodeFingerprint)throw problem("stale_generation_source");
  }
  const now=Date.now();
  db.prepare(`INSERT INTO jobs(id,principal,project_scope,project_id,target_node_id,expected_project_revision,source_fingerprint,idempotency_key,request_fingerprint,snapshot_json,execution_mode,status,created_at,updated_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,'queued',?,?)`).run(jobId,principal,scope,projectId,targetNodeId,expectedProjectRevision,sourceNodeFingerprint,idempotencyKey,requestFingerprint,stableJson(snapshot),executionMode,now,now);
  // The FK points to the new Job; both operations still commit or roll back together.
  if(requireSkillGrant)claimSkillJobGrant(db,{projectId,snapshot,skillAuthorizationId,jobId});
  emit(db,jobId,"job_queued",{status:"queued"});return{jobId,existing:false};
 })();
}
export function submitJob(db,options){
 return writeTransaction(db,()=>submitJobInTransaction(db,options));
}
export function transitionJob(db,jobId,next,evidence={}){
 return writeTransaction(db,()=>{
  const job=db.prepare("SELECT status,execution_mode FROM jobs WHERE id=?").get(jobId);
  if(!job)throw Error("job_not_found");
  assertJobTransition(job.status,next,{executionMode:job.execution_mode,...evidence});
  db.prepare("UPDATE jobs SET status=?,updated_at=? WHERE id=? AND status=?").run(next,Date.now(),jobId,job.status);
  emit(db,jobId,"job_status",{from:job.status,to:next});return next;
 });
}
export function appendArtifact(db,{id=randomUUID(),jobId,portId=null,itemKey,blobId,kind,mime,sha256,metadata={}}){
 if(portId==="")throw Error("empty_artifact_port");
 return writeTransaction(db,()=>{
  const old=db.prepare("SELECT id,sha256,blob_id FROM artifacts WHERE job_id=? AND port_id IS ? AND item_key=?").get(jobId,portId,itemKey);
  if(old){if(old.sha256!==sha256||old.blob_id!==blobId)throw problem("artifact_identity_conflict");return{artifactId:old.id,existing:true}}
  db.prepare("INSERT INTO artifacts(id,job_id,port_id,item_key,blob_id,kind,mime,sha256,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)").run(id,jobId,portId,itemKey,blobId,kind,mime,sha256,stableJson(metadata));
  return{artifactId:id,existing:false};
 });
}
/** The snapshot and cursor are read from one SQLite view. An SSE router must replay seq>cursor on registration. */
export function readJobsSnapshot(db,{statuses=null}={}){
 db.exec("BEGIN");
 try{
  const jobs=statuses===null?db.prepare("SELECT * FROM jobs ORDER BY created_at").all():statuses.length?db.prepare(`SELECT * FROM jobs WHERE status IN (${statuses.map(()=>"?").join(",")}) ORDER BY created_at`).all(...statuses):[];
  const eventCursor=db.prepare("SELECT COALESCE(MAX(seq),0) AS seq FROM job_events").get().seq;
  db.exec("COMMIT");return{jobs,eventCursor};
 }catch(e){db.exec("ROLLBACK");throw e}
}
export function readEventsAfter(db,cursor,limit=200){
 if(!Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error("invalid_event_cursor");
 return db.prepare("SELECT seq,job_id,kind,payload_json,created_at FROM job_events WHERE seq>? ORDER BY seq LIMIT ?").all(cursor,limit);
}
