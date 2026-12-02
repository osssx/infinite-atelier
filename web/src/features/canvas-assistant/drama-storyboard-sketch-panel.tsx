import {useEffect,useState} from "react";
import {canvasApi} from "@/features/backend-sync/canvas-api";
import {canvasCasUrl} from "@/features/backend-sync/canvas-cas";
import type {BackendJobView,DramaSketchFormat,DramaSketchSource} from "@/types/backend-contracts";
import type {CanvasNodeData} from "@/types/canvas";
import {DRAMA_SKETCH_FORMAT_LABELS,DRAMA_SKETCH_MANNEQUIN_RULE,DRAMA_SKETCH_PLACEHOLDER_RULE,fingerprintDramaSketch,latestDramaSketch} from "./drama-storyboard-sketch";

type SketchJob=Pick<BackendJobView,"id"|"status"> & {format?:DramaSketchFormat};

export function DramaStoryboardSketchPanel({projectId,source,prompt:defaultPrompt,customPrompt,onPromptChange,onFormatChange,images,disabled,onGenerate}:{
 projectId:string;
 source:Omit<DramaSketchSource,"inputFingerprint">;
 prompt?:string;
 customPrompt?:string;
 onPromptChange?:(prompt:string|undefined)=>void;
 onFormatChange?:(format:DramaSketchFormat)=>void;
 images:CanvasNodeData[];
 disabled:boolean;
 onGenerate:(source:DramaSketchSource,prompt:string)=>Promise<SketchJob>;
}){
 const [job,setJob]=useState<SketchJob|null>();
 const [submitting,setSubmitting]=useState(false);
 const [error,setError]=useState("");
 const [statusError,setStatusError]=useState(false);
 const [input,setInput]=useState<{prompt:string;fingerprint:string}>();
 const {storyboardNodeId,episodeId,shotId,format="grid"}=source;
 const path=`/api/v1/projects/${encodeURIComponent(projectId)}/drama-sketch-job?${new URLSearchParams({storyboardNodeId,episodeId,shotId})}`;
 const label=`${DRAMA_SKETCH_FORMAT_LABELS[format]} 草图`;
 const editablePrompt=(customPrompt??defaultPrompt)?.trim();
 const prompt=editablePrompt?`${DRAMA_SKETCH_MANNEQUIN_RULE}\n\n${DRAMA_SKETCH_PLACEHOLDER_RULE}\n\n${editablePrompt}`:undefined;
 const image=latestDramaSketch(images,source);
 const url=canvasCasUrl(image?.metadata?.storageKey??"");
 const fingerprint=input?.prompt===prompt?input?.fingerprint:undefined;
 const stale=Boolean(image&&(!prompt||fingerprint&&image.metadata?.dramaSketch?.inputFingerprint!==fingerprint));
 const active=job&&["queued","preparing","submitting","running","collecting"].includes(job.status);

 useEffect(()=>{
  if(!prompt)return;
  let current=true;
  void fingerprintDramaSketch(prompt).then(fingerprint=>{
   if(current)setInput({prompt,fingerprint});
  }).catch(()=>{if(current)setError("无法校验草图输入")});
  return ()=>{current=false};
 },[prompt]);

 useEffect(()=>{
  if(submitting)return;
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>;
  async function refresh(){
   try{
    const result=await canvasApi<{job:SketchJob|null}>(path,"GET",undefined,controller.signal);
    if(!controller.signal.aborted){setJob(result.job);setStatusError(false)}
   }catch{if(!controller.signal.aborted)setStatusError(true)}
   if(!controller.signal.aborted)timer=setTimeout(refresh,3000);
  }
  void refresh();
  return ()=>{controller.abort();clearTimeout(timer)};
 },[path,submitting]);

 async function generate(){
  if(!prompt||!fingerprint||submitting)return;
  setSubmitting(true);
  setError("");
  try{setJob({...await onGenerate({...source,inputFingerprint:fingerprint},prompt),format})}
  catch(error){setError(error instanceof Error?error.message:"草图提交失败，请重试")}
  finally{setSubmitting(false)}
 }

 const blocked=job?.status==="submission_unknown"||job?.status==="blocked_credential";
 const jobFormat=job?.format??"grid";
 return <section aria-label="动作草图" className="grid min-w-0 gap-2 rounded-lg border p-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h3 className="text-sm font-semibold">动作草图</h3>
   {onFormatChange&&<label className="flex items-center gap-2 text-xs">网格规格
    <select value={format} disabled={disabled||submitting}
     onChange={event=>onFormatChange(event.target.value as DramaSketchFormat)}
     className="rounded-md border bg-transparent px-2 py-1">
     <option value="single">1×1</option>
     <option value="quad">2×2</option>
     <option value="grid">3×2</option>
    </select>
   </label>}
   <button type="button" className="rounded-md border px-2 py-1 text-xs disabled:opacity-50"
    disabled={disabled||!defaultPrompt||!fingerprint||job===undefined||statusError||submitting||Boolean(active)||blocked}
    onClick={()=>void generate()}>{url?"重新生成草图":"生成草图"}</button>
  </div>
  {onPromptChange&&<div className="grid min-w-0 gap-2">
   <p className="text-xs">{DRAMA_SKETCH_MANNEQUIN_RULE}</p>
   <p className="text-xs">{DRAMA_SKETCH_PLACEHOLDER_RULE}</p>
   <label className="grid min-w-0 gap-1 text-xs">生图提示词
    <textarea rows={6} value={customPrompt??defaultPrompt??""} disabled={disabled||!defaultPrompt}
     onChange={event=>onPromptChange(event.target.value)}
     className="w-full resize-y rounded-md border bg-transparent p-2 text-xs leading-relaxed"/>
   </label>
   {customPrompt!==undefined&&<button type="button" disabled={disabled}
    className="w-fit rounded-md border px-2 py-1 text-xs" onClick={()=>onPromptChange(undefined)}>恢复默认提示词</button>}
  </div>}
  {!defaultPrompt&&<p className="text-xs">请填写并保存镜头动作或画面描述。</p>}
  {defaultPrompt&&!prompt&&<p className="text-xs">请填写生图提示词或恢复默认提示词。</p>}
  {(submitting||active)&&<p role="status" className="text-xs">正在生成 {DRAMA_SKETCH_FORMAT_LABELS[submitting?format:jobFormat]} 草图…</p>}
  {job?.status==="succeeded"&&jobFormat===format&&job.id!==(image?.metadata?.modelArtifact?.jobId??image?.metadata?.comfyArtifact?.runId)&&
   <p role="status" className="text-xs">生成已完成，正在同步草图。可在任务历史查看产物。</p>}
  {stale&&<p role="status" className="text-xs">此草图来自修改前的镜头内容。</p>}
  {blocked&&<p role="alert" className="text-xs">任务等待确认或凭据，请在任务历史处理后重试。</p>}
  {!submitting&&jobFormat===format&&(job?.status==="failed"||job?.status==="cancelled")&&
   <p role="alert" className="text-xs">上次草图生成未完成，可重新生成。</p>}
  {statusError&&<p role="alert" className="text-xs">暂时无法读取草图任务状态，正在重试。</p>}
  {error&&<p role="alert" className="text-xs">{error}</p>}
  {url&&<a href={url} target="_blank" rel="noopener noreferrer" className="w-fit rounded-md">
   <img src={url} alt={`打开大图：${label}`} className="max-h-80 max-w-full rounded-md object-contain"/>
  </a>}
 </section>;
}
