import type {CanvasConnection,CanvasNodeData} from "@/types/canvas";
import type {BackendJobView,DramaSketchSource} from "@/types/backend-contracts";
import {canvasApi} from "./canvas-api";
import {createSqliteComfyBridge} from "./sqlite-comfy-bridge";
import type {FrozenArkReference} from "./seedance-frozen-references";
import type {ReferenceImage} from "@/types/image";
import {freezeModelImages,type FrozenModelImage} from "./frozen-model-images";
import {normalizeCompatBaseUrl} from "./model-channel-autoroute";
import {assertTextPromptSize,assertTextHistorySize} from "./text-model-limits";

export type FrozenTextTurn=
 | {role:"system"|"user"|"assistant";content:string}
 | {role:"assistant";content:string;toolCalls:{id:string;name:string;argumentsJson:string}[]}
 | {role:"tool";content:string;callId:string;name:string};

async function fingerprintEndpoint(value:string){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
 return "sha256:"+[...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}
function normalizeGeminiEndpoint(value:string){
 const base=normalizeCompatBaseUrl(value);
 return /\/v1(?:beta)?$/i.test(base)?base:`${base}/v1beta`;
}

/** Ordinary OpenAI calls use the same SQLite revision/source-fingerprint fence
 * as Comfy, with encrypted backend channel references (never raw API keys).
 * P5.4d allows frozen CAS images for official OpenAI image edits or text
 * questions, retaining a single output and no browser credential references.
 */
export async function startSqliteModelGeneration({
 projectId,sourceNodeId,nodes,connections,channelId,channelBaseUrl,provider="openai",task,
 skillAuthorizationId,referenceImages=[],maskImage,beforeSubmit,submitFrozenJob,assistantInitiated,dramaSketch,
 api=canvasApi,bridge=createSqliteComfyBridge({projectId,
  getLocalGraph:()=>({nodes:[...nodes],connections:[...connections]})})
}:{
 projectId:string;sourceNodeId:string;
 nodes:readonly CanvasNodeData[];connections:readonly CanvasConnection[];
 channelId:string;channelBaseUrl?:string;provider?:"openai"|"openai_compatible"|"google_gemini"|"volcengine_ark";
 task:{kind:"image"|"audio"|"text"|"video";model:string;prompt:string;
  size?:string;quality?:string;count?:number;voice?:string;format?:string;speed?:number;instructions?:string;
  duration?:number;ratio?:string;resolution?:string;generateAudio?:boolean;watermark?:boolean;
  mode?:"text_to_video"|"first_frame"|"first_last_frame"|"omni_reference";
  references?:FrozenArkReference[];
  operation?:"edit";images?:FrozenModelImage[];mask?:FrozenModelImage;
  messages?:FrozenTextTurn[];stream?:boolean;skills?:{blobId:string};script?:string;writeBack?:boolean};
 beforeSubmit?:()=>void;
 assistantInitiated?:boolean;
 dramaSketch?:DramaSketchSource;
 submitFrozenJob?:(payload:Record<string,unknown>)=>Promise<BackendJobView>;
 skillAuthorizationId?:string;
 referenceImages?:readonly ReferenceImage[];maskImage?:ReferenceImage;
 api?:typeof canvasApi;bridge?:ReturnType<typeof createSqliteComfyBridge>;
}):Promise<BackendJobView>{
 beforeSubmit?.();
 if(!nodes.some(node=>node.id===sourceNodeId))throw Error("model_source_node_missing");
 if(task.script!==undefined&&(task.skills||
   referenceImages.length>0||maskImage||typeof task.script!=="string"||
   new TextEncoder().encode(task.script).length>16_384))
  throw Error("自定义脚本后端不支持图片参考或 Skill，脚本最大 16KB");
 if(task.script&&task.kind==="video"&&task.references?.some(ref=>
    !["image","video","audio"].includes(ref.kind)||
    ref.kind==="image"&&!["first_frame","last_frame","reference_image"].includes(ref.role)||
    ref.kind==="video"&&ref.role!=="reference_video"||
    ref.kind==="audio"&&ref.role!=="reference_audio"||
    !ref.blobId||ref.blobId!==ref.sha256||!(/^[a-f0-9]{64}$/.test(ref.blobId))))
  throw Error("自定义视频脚本参考素材必须是已冻结的图片、视频或音频 CAS 文件");
 if(task.skills&&provider!=="openai"&&provider!=="openai_compatible")
  throw Error("model_skill_provider_unsupported: Skill 文本工具循环仅支持 OpenAI 与 OpenAI 兼容渠道");
 if((provider==="google_gemini"&&task.kind!=="image"&&task.kind!=="text")||
    (provider==="volcengine_ark"&&task.kind!=="video"))
  throw Error("model_provider_kind_unsupported");
 const capability=await api<{autoDispatch:boolean;modelKinds?:string[]}>(
  "/api/v1/execution/capabilities");
 if(!capability.autoDispatch||!capability.modelKinds?.includes(task.kind))
  throw Error("本地模型执行服务不可用，请确认本地后端已启动并更新到当前版本");
 // A URL is public config, not a secret. Freeze it with the job so a
 // later channel edit cannot silently redirect a paid queued task.
 const endpointBaseUrl=provider==="google_gemini"?normalizeGeminiEndpoint(channelBaseUrl??""):
  provider==="openai_compatible"?normalizeCompatBaseUrl(channelBaseUrl??""):undefined;
 const endpointFingerprint=endpointBaseUrl?await fingerprintEndpoint(endpointBaseUrl):undefined;
 const channel=await api<{id:string;provider:string;hasKey:boolean;keyVersion:string|null}>(
  "/api/v1/channels/"+encodeURIComponent(channelId));
 if(channel.id!==channelId||channel.provider!==provider||!channel.hasKey||!channel.keyVersion)
  throw Error("本地后端未配置此模型渠道的加密密钥");
 if((referenceImages.length||maskImage)&&!["openai","openai_compatible","google_gemini"].includes(provider))
  throw Error("model_provider_image_inputs_unsupported");
 if((referenceImages.length||maskImage)&&!(task.kind==="image"||task.kind==="text"||
    task.kind==="video"&&["openai","openai_compatible"].includes(provider)))
  throw Error("model_image_inputs_kind_unsupported");
 if(maskImage&&(task.kind!=="image"||referenceImages.length!==1))
  throw Error("model_image_mask_inputs_invalid");
 if(task.images||task.mask||task.operation)
  throw Error("model_task_references_must_be_frozen");
 if(task.kind==="text"){
  assertTextPromptSize(task.prompt);
  if(task.messages){
   if(!Array.isArray(task.messages)||task.messages.length>32||
     task.messages.some(item=>typeof item.content!=="string"||item.content.includes("data:image/")))
    throw Error("model_text_history_invalid");
   assertTextHistorySize(task.messages);
  }
 }else if(task.messages||task.stream!==undefined)
  throw Error("model_text_options_kind_invalid");
 if(task.skills&&(task.kind!=="text"||!/^[a-f0-9]{64}$/.test(task.skills.blobId)))
  throw Error("model_skill_catalog_invalid");
 if(task.skills&&!skillAuthorizationId)throw Error("skill_grant_required");
 if(skillAuthorizationId&&(!task.skills||!/^[0-9a-f-]{36}$/.test(skillAuthorizationId)))
  throw Error("skill_grant_invalid");
 const images=referenceImages.length?await freezeModelImages(referenceImages,bridge):[];
 const mask=maskImage?(await freezeModelImages([maskImage],bridge))[0]:undefined;
 // Text model requests are explicit per-click submissions; a previous
 // submission_unknown text task cannot block a new request. Non-text media
 // retain the existing active-job guard.
 if(task.kind!=="text"&&!dramaSketch)await bridge.assertNoActiveJob(sourceNodeId);
 const frozen={nodes:[...nodes],connections:[...connections]};
 const fence=await bridge.saveProjectNow(frozen,sourceNodeId);
 const idempotencyKey=crypto.randomUUID();
 beforeSubmit?.();
 const payload={
  ...(skillAuthorizationId?{skillAuthorizationId}:{}),
  projectId,targetNodeId:sourceNodeId,
  expectedProjectRevision:fence.revision,sourceNodeFingerprint:fence.sourceNodeFingerprint,
  idempotencyKey,requestFingerprint:idempotencyKey,executionMode:task.kind==="video"?"poll":"immediate",
  snapshot:{adapterKind:"model",provider,channelId,...(assistantInitiated?{generationOrigin:"assistant"}:{}),
    ...(dramaSketch?{dramaSketch}:{}),
    sourceNodeType:nodes.find(node=>node.id===sourceNodeId)?.type,
   secretVersionRef:channel.keyVersion,...(endpointBaseUrl?{endpointBaseUrl,endpointFingerprint}:{}),task:{...task,
    ...(images.length?{images}:{}),
    ...(images.length&&task.kind==="image"?{operation:"edit"}:{}),
    ...(mask?{mask}:{})}}
 };
 return submitFrozenJob?submitFrozenJob(payload):api<BackendJobView>("/api/v1/jobs","POST",payload);
}
export function openAiImageSize(value:string):"auto"|"1024x1024"|"1536x1024"|"1024x1536"{
 if(["1024x1024","1536x1024","1024x1536"].includes(value))
  return value as "1024x1024"|"1536x1024"|"1024x1536";
 if(value==="1:1")return "1024x1024";
 if(["3:2","16:9","4:3"].includes(value))return "1536x1024";
 if(["2:3","9:16","3:4"].includes(value))return "1024x1536";
 return "auto";
}
