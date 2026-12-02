import {describe,expect,it} from "vitest";
import {buildDramaSketchPrompt,dramaSketchComfyOverrides,fingerprintDramaSketch,latestDramaSketch} from "./drama-storyboard-sketch";
import {resolveComfyMediaDimensions} from "@/features/comfy-workflow/comfy-media-dimensions";
import type {ComfyWorkflowTemplate} from "@/features/comfy-workflow/template-schema";
import type {DramaAsset,DramaShot} from "./canvas-drama-pipeline";
import {CanvasNodeType,type CanvasNodeData} from "@/types/canvas";

const shot:DramaShot={id:"shot",episodeId:"episode",order:0,description:"A rehearsal room",
 characterVariantIds:["player-coat"],sceneId:"room",propIds:[],keyPropIds:["bow"]};
const assets:DramaAsset[]=[
 {id:"player",name:"Player",kind:"character",description:"Short hair",sourceRefs:[],
  variants:[{id:"player-coat",name:"Coat",description:"Long sleeves"}]},
 {id:"room",name:"Studio",kind:"scene",description:"Bare walls",sourceRefs:[]},
 {id:"bow",name:"Bow",kind:"prop",description:"Wooden bow",sourceRefs:[]},
 {id:"unused",name:"Unused asset",kind:"prop",description:"Unused",sourceRefs:[]},
];

describe("action storyboard sketches",()=>{
 it("sets a portrait size using the Krea-style width and height ports without aspectSync",()=>{
  const template:ComfyWorkflowTemplate={
   id:"krea",revision:"rev",name:"Krea",
   apiGraph:{"30:5":{class_type:"EmptyLatentImage",inputs:{width:1024,height:1024}}},
   requirements:{classTypes:["EmptyLatentImage"]},
   ports:[
    ...(["width","height"] as const).map((inputName,index)=>({
     id:"latent-"+inputName,label:index?"高度":"宽度",direction:"target" as const,valueKind:"INT" as const,
     inputBinding:{mode:"literal" as const,targets:[{nodeId:"30:5",inputName}]}
    })),
    {id:"image",label:"Image",direction:"source",valueKind:"IMAGE",outputBinding:{nodeId:"30:5",outputIndex:0}},
   ],
   mediaUseCase:{channel:"image",primaryOutputKind:"image",primaryOutputPortId:"image",promptPortId:"prompt",slots:[]},
  };
  const overrides=dramaSketchComfyOverrides(template);
  expect(overrides).toEqual({"latent-width":1024,"latent-height":1536});
  expect(resolveComfyMediaDimensions(template,{templateId:template.id,templateRevision:template.revision,slots:{},overrides}))
   .toEqual({width:1024,height:1536});
 });
 it("uses one opening composition or a four-panel sequence for the chosen grid",()=>{
  const prompt=buildDramaSketchPrompt(shot,assets,"single");
  expect(prompt).toContain("one uninterrupted full-canvas portrait 2:3 line drawing");
  expect(prompt).toContain("before the described action begins");
  expect(prompt).not.toContain("3 rows");
  const quad=buildDramaSketchPrompt(shot,assets,"quad");
  expect(quad).toContain("2 rows × 2 columns (4 equal panels)");
  expect(quad).toContain("The upper right and lower left advance the same action");
  expect(quad).toContain("The lower right shows the final position");
 });
 it("describes one six-panel action sequence from either saved input field",async()=>{
  const prompt=buildDramaSketchPrompt(shot,assets)!;
  expect(prompt).toContain("2:3");
  expect(prompt).toContain("3 rows × 2 columns (6 equal square panels)");
  expect(prompt).toContain("left to right, then top to bottom");
  expect(prompt).toContain("upper left shows the starting positions");
  expect(prompt).toContain("upper right, middle left, middle right and lower left");
  expect(prompt).toContain("lower right shows the final position");
  expect(prompt).toMatch(/人偶：Player，通体 \w+ 的无脸关节人偶/);
  expect(prompt).not.toMatch(/Short hair|Coat|Long sleeves/);
  const inline=buildDramaSketchPrompt({...shot,description:"短发的陶艺师站在桌边",action:"A short-haired player lowers the bow"},assets);
  expect(inline).toContain("陶艺师站在桌边");
  expect(inline).toContain("A player lowers the bow");
  expect(inline).not.toMatch(/短发|short-haired/);
  expect(prompt).toContain("道具占位参考：Bow");
  expect(prompt).toContain("场景类别参考：Studio");
  expect(prompt).not.toMatch(/Wooden bow|Bare walls/);
  expect(prompt).not.toContain("Unused asset");
  const actionOnly=buildDramaSketchPrompt({...shot,description:"",action:"Lower the bow"},assets)!;
  expect(actionOnly).toContain("Lower the bow");
  expect(await fingerprintDramaSketch(actionOnly)).not.toBe(await fingerprintDramaSketch(prompt));
  expect(buildDramaSketchPrompt({...shot,description:"  ",action:"  "},assets)).toBeUndefined();
 });

 it("selects the newest submitted result for the exact storyboard, episode and shot",()=>{
  const source={storyboardNodeId:"board",episodeId:shot.episodeId,shotId:shot.id};
  function image(id:string,submissionOrder:number,scope=source):CanvasNodeData{
   return {id,type:CanvasNodeType.Image,title:"Sketch",position:{x:0,y:0},width:100,height:150,
    metadata:{storageKey:"cas:"+"a".repeat(64),dramaSketch:{...scope,submittedAt:1,submissionOrder,inputFingerprint:"old"}}};
  }
  const newest=image("newest",2);
  const single=image("single",6);
  single.metadata!.dramaSketch!.format="single";
  expect(latestDramaSketch([single,newest,image("old",1),image("other-episode",3,{...source,episodeId:"other"}),
   image("other-board",4,{...source,storyboardNodeId:"other"}),image("other-shot",5,{...source,shotId:"other"})],source))
   .toBe(newest);
  expect(latestDramaSketch([newest,single],{...source,format:"single"})).toBe(single);
 });
});
