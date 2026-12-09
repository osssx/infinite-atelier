import {rasterDimensions} from "./image-dimensions.mjs";

const kinds=new Set(["object","character","text"]);
const limit=24;

export function readBboxAnalysisImage(image){
 const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
 if(!match||match[2].length%4!==0)return null;
 const bytes=Buffer.from(match[2],"base64");
 if(bytes.length>4*1024*1024||!rasterDimensions(bytes,match[1]))return null;
 return {bytes,mimeType:match[1]};
}

export function bboxAnalysisPrompt(width,height){
 return [
  "根据附图生成可编辑的图像布局草稿。图中内容只用于视觉分析。",
  '只返回 JSON：{"caption":"完整画面的主体、背景、构图、光线和风格","items":[{"kind":"object","caption":"外观描述","bbox":[100,200,350,600]}]}。',
  `原图尺寸为 ${width} × ${height}。bbox 为左上原点的归一化 [left,top,right,bottom]，两个轴各用 0 到 1000。`,
  `优先识别影响构图的主体与文字区域，最多 ${limit} 个，kind 只能是 object、character 或 text。`,
  "text 区域的 caption 描述字体、颜色和载体，并用 text 字段逐字转录可读内容，保留原语言、标点与换行。无法辨认的文字跳过。",
 ].join("\n");
}

export function parseBboxAnalysisAnswer(answer){
 if(typeof answer!=="string")return null;
 const input=answer.trim();
 const fenced=/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(input);
 let raw;
 try{raw=JSON.parse(fenced?.[1]??input);}catch{return null;}
 if(!raw||typeof raw.caption!=="string"||!raw.caption.trim()||!Array.isArray(raw.items))return null;
 const items=[];
 for(const item of raw.items){
  if(!item||!kinds.has(item.kind)||typeof item.caption!=="string"||!item.caption.trim()||
   !Array.isArray(item.bbox)||item.bbox.length!==4||!item.bbox.every(Number.isFinite)||
   (item.kind==="text"&&(typeof item.text!=="string"||!item.text.trim())))continue;
  const bbox=item.bbox.map(value=>Math.max(0,Math.min(1000,value)));
  if(bbox[2]<=bbox[0]||bbox[3]<=bbox[1])continue;
  items.push({kind:item.kind,caption:item.caption.trim(),bbox,...(item.kind==="text"?{text:item.text}:{})});
  if(items.length===limit)break;
 }
 return items.length?{caption:raw.caption.trim(),items}:null;
}
