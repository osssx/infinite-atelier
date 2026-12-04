import {useState} from "react";
import {canvasApi} from "@/features/backend-sync/canvas-api";

type Impact={episodeIds?:string[];shotIds?:string[];mediaShotIds?:string[];configIds?:string[];
 visualConfigIds?:string[];needsReview?:string[];pending?:Omit<Impact,"pending">};
export type DramaImpactTarget="episode"|"shot"|"config";
export function CanvasAssistantDramaImpact({projectId,nodeId,title,openTarget,preflight}:{
 projectId:string;nodeId:string;title:string;openTarget?:(kind:DramaImpactTarget,id:string)=>Promise<void>;
 preflight?:(id:string)=>Promise<string>;
}){
 const [impact,setImpact]=useState<Impact|null>(null);
 const [message,setMessage]=useState("");
 const [reports,setReports]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false);
 async function run(operation:()=>Promise<void>){
  if(busy)return;setBusy(true);setMessage("");
  try{await operation();}catch(error){setMessage(error instanceof Error?error.message:String(error));}
  finally{setBusy(false);}
 }
 const groups:{kind:DramaImpactTarget;title:string;ids:string[]}[]=[
  {kind:"episode",title:"剧集",ids:[...new Set([...(impact?.episodeIds??[]),...(impact?.pending?.episodeIds??[])])]},
  {kind:"shot",title:"镜头",ids:[...new Set([...(impact?.shotIds??[]),...(impact?.mediaShotIds??[]),...(impact?.pending?.shotIds??[])])]},
  {kind:"config",title:"视频配置",ids:[...new Set([...(impact?.configIds??[]),...(impact?.pending?.configIds??[]),...(impact?.pending?.visualConfigIds??[])])]},
 ];
 return <details className="canvas-assistant-process">
  <summary className="canvas-assistant-process-toggle">查看「{title}」的上游影响</summary>
  <div className="canvas-assistant-process-steps">
   <button type="button" className="canvas-assistant-link" disabled={busy} onClick={()=>void run(async()=>{
    const result=await canvasApi<{impact:Impact}>("/api/v1/projects/"+encodeURIComponent(projectId)+
     "/drama-pipeline/dependencies?nodeId="+encodeURIComponent(nodeId),"GET");
    setImpact(result.impact);setReports({});
   })}>{impact?"重新检查":"检查影响"}</button>
   {impact&&groups.map(group=>group.ids.length?<section className="mt-2" key={group.kind}>
    <strong>{group.title}</strong>
    <ul>{group.ids.map(id=><li key={id}>
     <span className="break-all">{id}{reports[id]?<span className="block">{reports[id]}</span>:null}</span>
     <span className="flex gap-2">
      {openTarget?<button type="button" className="canvas-assistant-link" disabled={busy}
       onClick={()=>void run(()=>openTarget(group.kind,id))}>定位</button>:null}
      {group.kind==="config"&&preflight?<button type="button" className="canvas-assistant-link" disabled={busy}
       onClick={()=>void run(async()=>{const report=await preflight(id);setReports(old=>({...old,[id]:report}));})}>视频预检</button>:null}
     </span>
    </li>)}</ul>
   </section>:null)}
   {impact&&(impact.needsReview?.length||impact.pending?.needsReview?.length)?
    <p>部分关系需人工核对：{[...new Set([...(impact.needsReview??[]),...(impact.pending?.needsReview??[])])].join("、")}</p>:
    impact&&!groups.some(group=>group.ids.length)?<p>当前没有报告到受影响的项目。</p>:null}
   {message?<p role="alert">{message}</p>:null}
  </div>
 </details>;
}
