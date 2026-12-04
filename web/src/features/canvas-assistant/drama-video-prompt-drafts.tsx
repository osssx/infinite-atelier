import {useRef,useState} from "react";
import {Button} from "antd";
import {canvasApi} from "@/features/backend-sync/canvas-api";
import {ensureSqliteModelChannelForExecution,modelChannelProvider} from "@/features/backend-sync/model-channel-autoroute";
import {modelOptionName,resolveModelChannel,useEffectiveConfig} from "@/stores/use-config-store";
import type {CanvasTheme} from "@/lib/canvas-theme";
import type {DramaShotProduction,DramaVideoInput} from "./drama-pipeline-media";
import {applyDramaPromptMode} from "./drama-pipeline-media";
import {dramaVideoPromptSource} from "./drama-video-production-resolver";
import {dramaNodeControl} from "./drama-node-style";

type Row={id:string;input:DramaVideoInput;setting:DramaShotProduction};
type Candidate={shotId:string;prompt:string};
type DraftResult={candidates:Candidate[];provenance:{label:string;version:string|null}[]};
type Source={id:string;label:string;version:string|null};
type Preview={token:string;sources:Source[];targets:{shotId:string;episode:string;order:number}[]};

export function DramaVideoPromptDrafts({projectId,nodeId,rows,theme,style,disabled,beforeRequest,onAdopt}:{
 projectId:string;nodeId:string;rows:Row[];theme:CanvasTheme;style?:string;disabled:boolean;
 beforeRequest?:()=>Promise<unknown>;onAdopt:(path:string,command:Record<string,unknown>)=>Promise<void>;
}){
 const config=useEffectiveConfig();
 const [review,setReview]=useState<{preview:Preview;rows:Row[];key:string}|null>(null);
 const [sourceIds,setSourceIds]=useState<string[]>([]);
 const [selected,setSelected]=useState<string[]>([]);
 const [draft,setDraft]=useState<{requestId:string;candidates:Candidate[];provenance:{label:string;version:string|null}[]}|null>(null);
 const submission=useRef<{key:string;requestId:string}|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const running=useRef(false);
 const key=JSON.stringify([rows,style]);
 const latest=useRef(key);latest.current=key;
 const control=dramaNodeControl(theme);
 const path="/api/v1/projects/"+encodeURIComponent(projectId)+"/drama-pipeline/video-prompt";
 const toggle=(ids:string[],id:string)=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id];
 async function run(operation:()=>Promise<void>){
  if(running.current||disabled)return;
  running.current=true;setBusy(true);setError("");
  try{await operation();}catch(cause){setError(cause instanceof Error?cause.message:String(cause));}
  finally{running.current=false;setBusy(false);}
 }
 const scope=(items:Row[])=>({nodeId,shotIds:items.map(row=>row.id)});
 const stale=Boolean(review&&review.key!==key);
 const promptSource=(row:Row)=>dramaVideoPromptSource(applyDramaPromptMode(row.input,row.setting),style);
 return <section className="grid gap-2 rounded-lg border p-2 text-xs" style={{background:theme.node.panel,borderColor:theme.node.stroke}}>
  <div><Button size="small" style={control} disabled={disabled||busy||!rows.length||rows.length>15} onClick={()=>void run(async()=>{
   await beforeRequest?.();
   const preview=await canvasApi<Preview>(path+"/preview","POST",scope(rows));
   setReview({preview,rows,key});setSourceIds(preview.sources.map(source=>source.id));setSelected([]);setDraft(null);
  })}>生成 AI 提示词草稿</Button></div>
  {rows.length>15?<p>每次最多选择 15 个镜头。</p>:null}
  {review?<div className="grid gap-2">
   <p>目标镜头：{review.preview.targets.map(target=>target.episode+" · 镜头 "+target.order).join("、")}</p>
   {!draft?<fieldset disabled={busy||disabled||stale}>
    <legend>本轮发送的可选资料</legend>
    {review.preview.sources.map(source=><label key={source.id} className="flex items-center gap-2">
     <input type="checkbox" checked={sourceIds.includes(source.id)} onChange={()=>setSourceIds(toggle(sourceIds,source.id))}/>{source.label}
    </label>)}
    <Button size="small" style={control} disabled={busy||disabled||stale} onClick={()=>void run(async()=>{
     await beforeRequest?.();
     const channel=resolveModelChannel(config,config.textModel);
     const provider=modelChannelProvider(channel,"text");
     if(!channel||!provider||provider==="volcengine_ark")throw Error("请配置可用的文本模型。");
     await ensureSqliteModelChannelForExecution(channel,provider);
     const requestKey=JSON.stringify([review.preview.token,sourceIds,channel.id,config.textModel]);
     const requestId=submission.current?.key===requestKey?submission.current.requestId:crypto.randomUUID();
     submission.current={key:requestKey,requestId};
     const result=await canvasApi<DraftResult>(path,"POST",{...scope(review.rows),
      token:review.preview.token,sourceIds,requestId,channelId:channel.id,provider,baseUrl:channel.baseUrl,
      model:modelOptionName(config.textModel)});
     setDraft({requestId,...result});
    })}>确认资料并生成</Button>
   </fieldset>:<>
    <details><summary>执行过程 · 已生成草稿</summary>
     <ul>{draft.provenance.map(({label,version},index)=><li key={index}>{label} · {version??"版本未标注"}</li>)}</ul>
    </details>
    {draft.candidates.map(candidate=>{
     const row=review.rows.find(item=>item.id===candidate.shotId)!;
     return <details key={candidate.shotId} className="rounded border p-2" style={{borderColor:theme.node.stroke}}>
      <summary>镜头 {row.input.shot.order} · 对比提示词</summary>
      <p className="whitespace-pre-wrap">当前提示词：{row.setting.promptOverride?.text??promptSource(row).automaticPrompt}</p>
      <p className="whitespace-pre-wrap">AI 草稿：{candidate.prompt}</p>
      <label className="flex gap-2"><input type="checkbox" checked={selected.includes(candidate.shotId)}
       onChange={()=>setSelected(toggle(selected,candidate.shotId))}/>采用此镜头的提示词</label>
     </details>;
    })}
    <Button size="small" style={control} disabled={busy||disabled||stale||!selected.length} onClick={()=>void run(async()=>{
     await beforeRequest?.();
     if(latest.current!==review.key)throw Error("镜头或设置已变化，请重新审核。");
     await onAdopt(path+"/adopt",{...scope(review.rows),requestId:draft.requestId,selected,
      settings:review.rows.filter(row=>selected.includes(row.id)).map(row=>({shotId:row.id,
       mode:row.setting.mode,sourceFingerprint:promptSource(row).promptSourceFingerprint}))});
     setReview(null);setDraft(null);
    })}>确认采用所选提示词</Button>
   </>}
   {stale?<p role="status">镜头或设置已变化，请重新准备草稿。</p>:null}
  </div>:null}
  {busy?<p role="status">正在处理视频提示词…</p>:null}
  {error?<p role="alert">{error}</p>:null}
 </section>;
}
