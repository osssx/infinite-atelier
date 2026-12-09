import type {AiConfig} from "@/stores/use-config-store";
import {resolveModelChannel,modelOptionName,resolveModelScript} from "@/stores/use-config-store";
import {ensureSqliteModelChannelForExecution,modelChannelProvider} from "./model-channel-autoroute";
import {canvasApi} from "./canvas-api";

export type BBoxAnalysisSource={dataUrl:string;width:number;height:number};
export type BBoxAnalysisResult={caption:string;items:{kind:"object"|"character"|"text";caption:string;text?:string;bbox:[number,number,number,number]}[]};

export async function prepareBboxAnalysisImage(source: string | File): Promise<BBoxAnalysisSource> {
 const objectUrl=typeof source==="string"?undefined:URL.createObjectURL(source);
 try {
  const image=new Image();
  image.src=typeof source==="string"?source:objectUrl!;
  await image.decode();
  const {naturalWidth:width,naturalHeight:height}=image;
  if(!width||!height)throw Error("bbox_image_invalid");
  const scale=Math.min(1,1600/Math.max(width,height));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  const ctx=canvas.getContext("2d");
  if(!ctx)throw Error("bbox_image_invalid");
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return {dataUrl:canvas.toDataURL("image/jpeg",0.9),width,height};
 }finally {
  if(objectUrl)URL.revokeObjectURL(objectUrl);
 }
}
export async function analyzeImageForBbox(config:AiConfig,projectId:string,image:BBoxAnalysisSource,signal:AbortSignal){
 const selected=config.textModel,channel=resolveModelChannel(config,selected),provider=modelChannelProvider(channel,"text");
 if(!channel||!provider||provider==="volcengine_ark")throw Error("请先配置支持视觉输入的画布文本模型");
 if(resolveModelScript(config,selected))throw Error("当前文本脚本不支持图片输入，请选择文本模型渠道");
 const model=channel.models.find(item=>item.name===modelOptionName(selected));
 if(model?.inputModalities&&!model.inputModalities.includes("image"))throw Error("当前文本模型不支持图片输入，请切换视觉模型");
 await ensureSqliteModelChannelForExecution(channel,provider);
 return canvasApi<BBoxAnalysisResult>(`/api/v1/projects/${encodeURIComponent(projectId)}/bbox-layout/analyze`,"POST",{channelId:channel.id,provider,baseUrl:channel.baseUrl,model:modelOptionName(selected),image:image.dataUrl,width:image.width,height:image.height},signal);
}
