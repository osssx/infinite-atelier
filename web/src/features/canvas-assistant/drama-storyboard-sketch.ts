import type {CanvasNodeData} from "@/types/canvas";
import type {DramaSketchFormat,DramaSketchSource} from "@/types/backend-contracts";
import type {DramaAsset,DramaShot} from "./canvas-drama-pipeline";
import type {ComfyWorkflowTemplate} from "@/features/comfy-workflow/template-schema";
import {parseComfyAspect,resolveComfyAspectPorts} from "@/features/comfy-workflow/comfy-media-aspect";

const characterColors=["red","blue","green","orange","purple","teal","magenta","yellow"];
export const DRAMA_SKETCH_MANNEQUIN_RULE="Use only rigid wooden artist's posing mannequins as the cast. The foreground subject and all other required figures have the same construction: an unmarked egg-shaped solid head with one continuous smooth contour, a block-like torso, simple limbs, and visible round joints. Each mannequin is one flat color from head to toe. Transfer only the poses, placement, orientation and prop interactions from the scene notes. Omit all human likeness and decorative details, including eyes, ears, hair, clothing and accessories. Include only the figures required by the shot.";
export const DRAMA_SKETCH_PLACEHOLDER_RULE="Keep the entire set, background, and every prop strictly monochrome: a white ground, black outlines, and neutral gray fills only. This includes furniture, surfaces, handheld objects, shadows, and reflections. Reserve color exclusively for the mannequins; their colors never spill onto nearby objects. Ignore any set or prop colors specified in the scene notes. Use only the few planes, openings, simple silhouettes and contact points needed to read the staging and action. Leave unused space blank and omit textures, markings and decoration.";

function omitInlineHairDescriptions(text:string){
 return text.replace(/(?<![\p{L}\p{N}_])(?:short|long|curly|straight|wavy|blond|black|brown|red|gray|grey|white)[ -]haired\s*/giu,"")
  .replace(/(?:一头|留着|有着|顶着)?(?:(?:乌黑|金色|棕色|银色|花白|黑色|白色|利落的|齐肩的)\s*)?(?:齐肩发|披肩发|长卷发|短卷发|长直发|短直发|长头发|短头发|长发|短发|卷发|直发|金发|黑发|白发)(?:的(?=[\p{Script=Han}]))?/gu,"");
}

export const DRAMA_SKETCH_FORMAT_LABELS:Record<DramaSketchFormat,string>={single:"1×1",quad:"2×2",grid:"3×2"};

export function dramaSketchComfyOverrides(template:ComfyWorkflowTemplate):Record<string,string|number>{
 const ports=resolveComfyAspectPorts(template);
 if("widthPortId" in ports)return {[ports.widthPortId]:1024,[ports.heightPortId]:1536};
 if(!("ratioPortId" in ports))return {};
 const port=template.ports.find(port=>port.id===ports.ratioPortId&&port.direction==="target"&&port.valueKind==="STRING");
 if(!port)return {};
 const portrait=port.choices?.find(choice=>parseComfyAspect(choice.value)===parseComfyAspect("2:3"))?.value;
 return typeof portrait==="string"?{[port.id]:portrait}:port.choices?.length?{}:{[port.id]:"2:3"};
}

function characterColor(id:string){
 let hash=0;
 for(const character of id)hash=(Math.imul(hash,31)+character.codePointAt(0)!)>>>0;
 return characterColors[hash%characterColors.length];
}

export function buildDramaSketchPrompt(shot:DramaShot,assets:DramaAsset[],format:DramaSketchFormat="grid"):string|undefined{
 const action=omitInlineHairDescriptions(shot.action??"").trim(),description=omitInlineHairDescriptions(shot.description).trim();
 if(!action&&!description)return undefined;
 const context=[description&&`画面描述：${description}`,action&&(format==="single"?
  `后续动作（只用于推断起始姿势，画面停在动作开始之前）：${action}`:`动作：${action}`),
  shot.shotSize?.trim()&&`景别：${shot.shotSize.trim()}`,shot.camera?.trim()&&`机位与运镜：${shot.camera.trim()}`];
 for(const asset of assets){
  if(asset.kind==="character"){
   if(shot.characterVariantIds.includes(asset.id)||asset.variants?.some(variant=>shot.characterVariantIds.includes(variant.id))){
    context.push(`人偶：${asset.name}，通体 ${characterColor(asset.id)} 的无脸关节人偶。`);
   }
  }
  if(asset.kind==="scene"&&asset.id===shot.sceneId){
   context.push(`场景类别参考：${asset.name}。`);
  }
  if(asset.kind==="prop"&&(shot.propIds.includes(asset.id)||shot.keyPropIds.includes(asset.id))){
   context.push(`道具占位参考：${asset.name}。`);
  }
 }
 const composition=format==="single"?[
  "Draw one uninterrupted full-canvas portrait 2:3 line drawing of the opening frame of this shot, as if tracing one still photograph. One camera view and one instance of each subject.",
  "Show the starting positions, poses and props just before the described action begins. Use the opening camera framing and angle.",
 ]:[
  format==="quad"
   ?"Draw one portrait 2:3 action storyboard image with exactly 2 rows × 2 columns (4 equal panels). Fill the canvas edge to edge with a regular grid and no outer margins."
   :"Draw one portrait 2:3 action storyboard image with exactly 3 rows × 2 columns (6 equal square panels). Fill the canvas edge to edge with a regular grid and no outer margins.",
  "Keep every panel corner free of writing or numbering. Read the pictures left to right, then top to bottom.",
  format==="quad"
   ?"All four panels depict ONE continuous shot. The upper left shows the starting positions. The upper right and lower left advance the same action in order. The lower right shows the final position."
   :"All six panels depict ONE continuous shot. The upper left shows the starting positions. The upper right, middle left, middle right and lower left advance the same action in order, each from where the preceding panel left off. The lower right shows the final position.",
  "Each person and prop appears only once per panel. When a prop is moved, its previous position is empty. Preserve the same props through the final panel. Respect the given framing and camera movement with consistent screen direction.",
 ];
 return [
  ...composition,
  "Use rough line art and keep mannequin placement and spatial relationships clear.",
  "No letters, labels, numbers, captions, dialogue balloons or watermarks in the image.",
  ...context.filter(Boolean),
 ].join("\n");
}

export async function fingerprintDramaSketch(prompt:string){
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(prompt));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export function latestDramaSketch(images:CanvasNodeData[],source:Omit<DramaSketchSource,"inputFingerprint">){
 return images.reduce<CanvasNodeData|undefined>((latest,image)=>{
  const sketch=image.metadata?.dramaSketch;
  if(!sketch||sketch.storyboardNodeId!==source.storyboardNodeId||sketch.episodeId!==source.episodeId||
     sketch.shotId!==source.shotId||(sketch.format??"grid")!==(source.format??"grid")||!image.metadata?.storageKey)return latest;
  const previous=latest?.metadata?.dramaSketch;
  return !previous||sketch.submittedAt>previous.submittedAt||
   sketch.submittedAt===previous.submittedAt&&sketch.submissionOrder>previous.submissionOrder?image:latest;
 },undefined);
}
