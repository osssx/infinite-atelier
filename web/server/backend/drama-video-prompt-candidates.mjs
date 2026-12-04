import {createHash} from "node:crypto";
import {readStoryboardDraft} from "../canvas-text-content.mjs";
import {gatherDramaRunSources} from "./drama-runs.mjs";
import {stableJson} from "./repository.mjs";

const fail=(code,statusCode=409)=>Object.assign(Error(code),{code,statusCode});
const digest=value=>createHash("sha256").update(stableJson(value)).digest("hex");

export function inspectVideoPromptSources(project,{nodeId,shotIds}){
 const node=project.document.nodes.find(item=>item.id===nodeId&&item.type==="drama:storyboard");
 const version=node?.metadata?.dramaConfirmedVersionId;
 const board=readStoryboardDraft(node?.metadata?.dramaConfirmed??"");
 const shots=shotIds.map(id=>board?.shots.find(shot=>shot.id===id));
 if(!version||shots.some(shot=>!shot)||new Set(shotIds).size!==shotIds.length)
  throw fail("drama_prompt_scope_changed");
 const materials=new Map();
 const targets=[];
 for(const shot of shots){
  const {input,revisions}=gatherDramaRunSources(project.document,nodeId,shot.episodeId);
  const setting=node.metadata.dramaShotProduction?.[shot.id];
  targets.push({shotId:shot.id,episode:input.episode.title,order:shot.order,version,
   description:shot.description,action:shot.action??"",camera:shot.camera??"",dialogue:shot.dialogue??"",
   shotSize:shot.shotSize??"",currentPrompt:setting?.promptOverride?.text??null});
  for(const asset of input.assets){
   const variants=(asset.variants??[]).filter(item=>shot.characterVariantIds.includes(item.id)||item.id===shot.sceneVariantId);
   if(!variants.length&&asset.id!==shot.sceneId&&!shot.propIds.includes(asset.id))continue;
   const id="asset:"+asset.id;
   const previous=materials.get(id);
   const descriptions=new Map([...(previous?.variants??[]),...variants.map(item=>[item.id,item.description])]);
   materials.set(id,{id,label:asset.name,version:revisions[0].revisionId,
    text:asset.description,variants:[...descriptions]});
  }
  const styleSource=project.document.nodes.find(item=>item.id===revisions[2].nodeId);
  const confirmedStyle=styleSource?.metadata?.dramaConfirmedVisual?.visualStyle;
  if(confirmedStyle&&revisions[2].revisionId){
   const id="style:"+revisions[2].nodeId;
   materials.set(id,{id,label:"影片风格",version:revisions[2].revisionId,text:confirmedStyle});
  }
 }
 const sources=[...materials.values()];
 return {targets,sources,token:digest({nodeId,targets,sources,settings:shotIds.map(id=>node.metadata.dramaShotProduction?.[id]??null)})};
}

export function parseVideoPromptCandidates(answer,shotIds){
 let value;
 try{value=JSON.parse(String(answer).trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,"$1"));}catch{throw fail("drama_prompt_candidate_invalid",422);}
 const candidates=value?.candidates;
 if(!Array.isArray(candidates)||candidates.length!==shotIds.length||
  new Set(candidates.map(item=>item?.shotId)).size!==shotIds.length||
  candidates.some(item=>!shotIds.includes(item?.shotId)||typeof item.prompt!=="string"||
   !item.prompt.trim()||item.prompt.length>24000||item.prompt.includes("@[node:")))
  throw fail("drama_prompt_candidate_invalid",422);
 return candidates.map(({shotId,prompt})=>({shotId,prompt:prompt.trim()}));
}
