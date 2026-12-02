// @vitest-environment happy-dom
import {describe,expect,it,vi} from "vitest";
import type {CanvasNodeData,CanvasConnection} from "@/types/canvas";
import {createComfyTemplate,type ComfyWorkflowTemplate} from "@/features/comfy-workflow/template-schema";
import {minimaxH3Ref2VBundledTemplate} from "@/features/comfy-workflow/minimax-h3-ref2v-preset";
import {prepareBackendComfyWorkflowRun,startBackendComfyWorkflowRun} from "./backend-comfy-run";
import {defaultConfig} from "@/stores/use-config-store";
import {setAssistantWorkflowParameter} from "@/features/canvas-assistant/canvas-assistant-workflow-params";
import {applyAssistantCanvasActions} from "@/features/canvas-assistant/canvas-assistant-actions";
import {fingerprintBackendSource,canonicalBackendGraph} from "./backend-source-fingerprint";
import {fingerprintSource} from "../../../server/backend/repository.mjs";
import {registerCanvasPortResolver} from "@/lib/canvas/canvas-ports";
import type {BackendJobView,BlobUploadResponse} from "@/types/backend-contracts";
import {dramaSketchComfyOverrides,fingerprintDramaSketch} from "@/features/canvas-assistant/drama-storyboard-sketch";

const workflow:CanvasNodeData={
 id:"wf-1",type:"comfy:workflow",title:"Demo",width:410,height:290,position:{x:10,y:20},
 metadata:{comfyWorkflow:{templateId:"demo",templateRevision:"rev1",bindingState:"bound",inputOverrides:{}},
  comfyPorts:[{id:"image",label:"Image",direction:"source",valueKind:"IMAGE"}]}
};
const template={
 id:"demo",revision:"rev1",name:"Demo",
 apiGraph:{"1":{class_type:"SolidImage",inputs:{}}},
 requirements:{classTypes:["SolidImage"]},
 ports:[{id:"image",label:"Image",direction:"source",valueKind:"IMAGE",outputBinding:{nodeId:"1",outputIndex:0},
  capture:{kind:"image",adapterId:"SaveImage"}}]
} as ComfyWorkflowTemplate;
const expectedJob:BackendJobView={id:"new-job",projectId:"p1",executionMode:"poll",
 status:"queued",createdAt:1,updatedAt:1,upstreamTaskId:null,
 attemptId:null,submitMarker:null,submissionStartedAt:null};
const copy=<T,>(v:T):T=>JSON.parse(JSON.stringify(v)) as T;
describe("backend save fence + frozen Comfy submission",()=>{
 it("freezes a storyboard sketch as one portrait image with shot provenance",async()=>{
  const target:CanvasNodeData={...workflow,type:"drama:storyboard",metadata:{}};
  const portrait="2:3 (Portrait Photo)";
  const imageTemplate:ComfyWorkflowTemplate={...template,ports:[...template.ports,
   {id:"aspect",label:"Aspect",direction:"target",valueKind:"STRING",
    inputBinding:{mode:"literal",targets:[{nodeId:"19",inputName:"aspect_ratio"}]},
    choices:[{label:portrait,value:portrait}]}],
   mediaUseCase:{channel:"image",primaryOutputKind:"image",primaryOutputPortId:"image",promptPortId:"prompt",slots:[]}};
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:1,sourceNodeFingerprint:"v2:source"})),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected upload")}),
   submitFrozenJob:vi.fn(async(_payload:Record<string,unknown>)=>expectedJob)};
  const prompt="One continuous action in six panels";
  const dramaSketch={storyboardNodeId:target.id,episodeId:"episode",shotId:"shot",inputFingerprint:await fingerprintDramaSketch(prompt)};
  await startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:target,nodes:[target],connections:[],
   template:imageTemplate,instanceId:"comfy-local",outputPortIds:["image"],prompt,dramaSketch,
   mediaBinding:{templateId:template.id,templateRevision:template.revision,overrides:dramaSketchComfyOverrides(imageTemplate),slots:{}}});
  expect(bridge.assertNoActiveJob).not.toHaveBeenCalled();
  expect(bridge.submitFrozenJob).toHaveBeenCalledWith(expect.objectContaining({targetNodeId:target.id,
   snapshot:expect.objectContaining({adapterKind:"comfy",dramaSketch,comfyRequest:expect.objectContaining({
    rootOutputs:[{nodeId:target.id,portId:"image"}],
    nodes:[{id:target.id,templateId:template.id,templateRevision:template.revision,inputOverrides:{prompt,aspect:portrait}}],
    edges:[],externalInputs:[]
   })})}));
 });
 it("freezes explicit H3 keyframe modes for standalone and media-preset nodes without changing the prompt",async()=>{
  const t=await createComfyTemplate("h3-test",minimaxH3Ref2VBundledTemplate());
  const prompt="User's prompt: <Picture 1> turns into <Picture 2>.";
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{throw Error("unexpected save")}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected upload")}),
   submitFrozenJob:vi.fn(async()=>{throw Error("unexpected submit")})};
  const sources=["a","b"].map(id=>({id,type:"image",title:id,position:{x:0,y:0},width:100,height:100,metadata:{storageKey:id,mimeType:"image/png",content:"blob:"+id}})) as CanvasNodeData[];
  registerCanvasPortResolver("comfy:workflow",node=>node.metadata?.comfyPorts??[]);
  try{
   for(const mode of ["first_frame","last_frame","first_last_frame"] as const){
    const count=mode==="first_last_frame"?2:1;
    for(const media of [false,true]){
     const binding={templateId:t.id,templateRevision:t.revision,mediaMode:mode,overrides:{},slots:{}};
     const target={...workflow,type:media?"video":"comfy:workflow",metadata:media?{comfyMediaPreset:binding}:{comfyWorkflow:{templateId:t.id,templateRevision:t.revision,bindingState:"bound",mediaMode:mode,inputOverrides:{prompt}},comfyPorts:t.ports}} as CanvasNodeData;
     const connections=sources.slice(0,count).map((source,i)=>({id:"edge-"+i,fromNodeId:source.id,fromPortId:"image",toNodeId:target.id,...(media?{}:{toPortId:"reference_image_"+i})}));
     const args={bridge,projectId:"p1",workflowNode:target,nodes:[target,...sources],connections,template:t,instanceId:"comfy-local",outputPortIds:["video"],prompt,readBlob:async()=>new Blob(["data"],{type:"image/png"})};
     const result=await prepareBackendComfyWorkflowRun(args,{readOnly:true});
     expect(result.comfyRequest.runOptions.mediaMode).toBe(mode);
     expect(result.comfyRequest.nodes[0].inputOverrides.prompt).toBe(prompt);
     expect(result.comfyRequest.edges.map(edge=>edge.toPortId)).toEqual(Array.from({length:count},(_,i)=>"reference_image_"+i));
     await expect(prepareBackendComfyWorkflowRun({...args,connections:connections.slice(0,count-1)},{readOnly:true})).rejects.toThrow(/缺少必填/);
    }
   }
  }finally{registerCanvasPortResolver("comfy:workflow")}
 });
 it("freezes the explicit H3 reference model keyframe mode for both video presets and regular workflows",async()=>{
  const h3={...minimaxH3Ref2VBundledTemplate(),id:"h3",revision:"h3-v2"};
  const first=h3.mediaUseCase!.modeBindings!.first_last_frame!.rolePorts!.first_frame![0];
  const last=h3.mediaUseCase!.modeBindings!.first_last_frame!.rolePorts!.last_frame![0];
  const image=(id:string):CanvasNodeData=>({id,type:"image",title:id,width:64,height:64,
   position:{x:0,y:0},metadata:{storageKey:id,mimeType:"image/png",content:"data:image/png;base64,AAAA"}});
  const start=image("start"),end=image("end");
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{throw Error("read only")}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("read only")}),
   submitFrozenJob:vi.fn(async()=>{throw Error("read only")})};
  const regular:CanvasNodeData={...workflow,metadata:{mediaMode:"first_last_frame",
   comfyWorkflow:{templateId:h3.id,templateRevision:h3.revision,bindingState:"bound",inputOverrides:{prompt:"Scene transition"}},
   comfyPorts:h3.ports.map(({id,label,direction,valueKind})=>({id,label,direction,valueKind}))}};
  const preset:CanvasNodeData={...regular,type:"video",metadata:{comfyMediaPreset:{
   templateId:h3.id,templateRevision:h3.revision,mediaMode:"first_last_frame",overrides:{},slots:{}}}};
  const edges:CanvasConnection[]=[{id:"first",fromNodeId:start.id,fromPortId:"image",toNodeId:regular.id,toPortId:first},
   {id:"last",fromNodeId:end.id,fromPortId:"image",toNodeId:regular.id,toPortId:last}];
  registerCanvasPortResolver("comfy:workflow",node=>node.metadata?.comfyPorts??[]);
  try{
   for(const target of [regular,preset]){
    const args={bridge,projectId:"p1",workflowNode:target,nodes:[start,end,target],connections:edges,
     template:h3,instanceId:"local",outputPortIds:["video"],prompt:"Scene transition",
     readBlob:async(key:string)=>new Blob([key],{type:"image/png"})};
    const result=await prepareBackendComfyWorkflowRun(args,{readOnly:true});
    expect(result.comfyRequest.runOptions).toEqual({mediaMode:"first_last_frame"});
    expect(result.comfyRequest.nodes[0].inputOverrides.prompt).toBe("Scene transition");
    expect(result.comfyRequest.edges.map(edge=>edge.toPortId)).toEqual([first,last]);
    expect(result.comfyRequest.externalInputs).toHaveLength(2);
    await expect(prepareBackendComfyWorkflowRun({...args,connections:[edges[0]]},{readOnly:true})).rejects.toThrow(/必填/);
   }
   expect(bridge.uploadFrozenBlob).not.toHaveBeenCalled();
  }finally{registerCanvasPortResolver("comfy:workflow")}
 });
 it("selects an inferred first-frame mode for a video shot with only text connected",async()=>{
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{throw Error("read-only check saved the canvas")}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("read-only check uploaded an asset")}),
   submitFrozenJob:vi.fn(async()=>{throw Error("read-only check submitted a job")})};
  const binding={templateId:"video",templateRevision:"r1",overrides:{},slots:{}};
  const video={...workflow,id:"video",type:"video",metadata:{comfyMediaPreset:binding}} as CanvasNodeData;
  const text={...workflow,id:"prompt-text",type:"text",metadata:{content:"next shot"}} as CanvasNodeData;
  const videoTemplate={...template,id:"video",revision:"r1",ports:[
   {id:"opening",label:"首帧",direction:"target",valueKind:"IMAGE"},
   {id:"video",label:"Video",direction:"source",valueKind:"VIDEO",capture:{kind:"video",adapterId:"SaveVideo"}}
  ],mediaUseCase:{channel:"video",primaryOutputKind:"video",promptPortId:"prompt",primaryOutputPortId:"video",
   slots:[{id:"opening",label:"首帧",valueKind:"IMAGE"}],
   mediaCapabilities:{schemaVersion:1,kind:"video",defaultMode:"text_to_video",modes:[
    {id:"text_to_video",enabled:true,inputs:[],parameters:[]},
    {id:"first_frame",enabled:true,inputs:[{role:"first_frame",kind:"image",minItems:1,maxItems:1}],parameters:[]}
   ]},modeBindings:{text_to_video:{rolePorts:{},parameterPorts:{}},first_frame:{rolePorts:{first_frame:["opening"]},parameterPorts:{}}}
  }} as ComfyWorkflowTemplate;
  const prepared=await prepareBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:video,nodes:[video,text],
   connections:[{id:"text-input",fromNodeId:text.id,toNodeId:video.id}],template:videoTemplate,instanceId:"comfy-local",
   outputPortIds:["video"],mediaBinding:binding,workflowMode:"video",prompt:"next shot"},
   {readOnly:true,continuitySourceId:"pending-tail"});
  expect(prepared.comfyRequest.runOptions.mediaMode).toBe("first_frame");
  expect(prepared.comfyRequest.edges).toEqual([{fromNodeId:"pending-tail",fromPortId:"image",toNodeId:video.id,toPortId:"opening"}]);
  expect(prepared.graph.nodes.map(node=>node.id)).toEqual([video.id,text.id]);
  expect(bridge.submitFrozenJob).not.toHaveBeenCalled();
 });
 it("browser source fingerprint matches SQLite server across transitive ancestors",async()=>{
  const nodes=[{id:"scalar",type:"text",title:"txt",width:300,height:220,position:{x:0,y:0},metadata:{content:"seed"}},
   {id:"ref",type:"image",title:"reference",width:300,height:220,position:{x:350,y:0},metadata:{content:"abc"}},workflow];
  const connections=[
   {id:"one",fromNodeId:"scalar",toNodeId:"ref"},
   {id:"two",fromNodeId:"ref",fromPortId:"image",toNodeId:"wf-1",toPortId:"in"}
  ];
  const graph={nodes,connections} as {nodes:CanvasNodeData[];connections:CanvasConnection[]};
  const hash=await fingerprintBackendSource(graph,"wf-1");
  expect(hash).toBe(fingerprintSource(copy(graph),"wf-1"));
  const versioned={...graph,nodes:graph.nodes.map(n=>n.id==="ref"?{...n,metadata:{...n.metadata,textVersions:[{id:"v",createdAt:"now",content:"old body",source:"manual" as const}]}}:n)};
  expect(await fingerprintBackendSource(versioned,"wf-1")).toBe(hash);
  expect(fingerprintSource(copy(versioned),"wf-1")).toBe(fingerprintSource(copy(graph),"wf-1"));
  const editedBody={...graph,nodes:graph.nodes.map(n=>n.id==="ref"?{...n,metadata:{...n.metadata,content:"updated image"}}:n)};
  expect(await fingerprintBackendSource(editedBody,"wf-1")).not.toBe(hash);
  expect(fingerprintSource(copy(editedBody),"wf-1")).not.toBe(fingerprintSource(copy(graph),"wf-1"));
  expect(hash).toBe(await fingerprintBackendSource({nodes:[...graph.nodes].reverse(),connections:[...connections].reverse()},"wf-1"));
  expect(hash).toBe(await fingerprintBackendSource({...graph,nodes:graph.nodes.map(n=>n.id==="scalar"?{...n,title:"new"}:n)},"wf-1"));
   // The saved "ref" image is a frozen input: editing its *old* text provenance
   // does not affect a new workflow run unless the saved image itself changes.
   expect(hash).toBe(await fingerprintBackendSource({...graph,nodes:graph.nodes.map(n=>n.id==="scalar"?{...n,metadata:{...n.metadata,content:"new input"}}:n)},"wf-1"));
   expect(hash).not.toBe(await fingerprintBackendSource({...graph,nodes:graph.nodes.map(n=>n.id==="ref"?{...n,metadata:{...n.metadata,content:"new image"}}:n)},"wf-1"));
   // With no materialized source outputs, a genuinely recursive graph must fail.
   const unfinished={...graph,nodes:graph.nodes.map(n=>["scalar","ref"].includes(n.id)?{...n,metadata:{...n.metadata,content:""}}:n)};
   await expect(fingerprintBackendSource({...unfinished,connections:[...connections,{id:"three",fromNodeId:"wf-1",toNodeId:"scalar"}]},"wf-1"))
    .rejects.toThrow("cyclic_generation_source"); });
 it("text-only workflow freezes graph and saves project before POST; no legacy gateway",async()=>{
  const calls:string[]=[];
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{calls.push("save");return {projectId:"p1",revision:4,
    sourceNodeFingerprint:"fence-4"}}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected asset")}),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{
    calls.push("submit");
    expect(payload.expectedProjectRevision).toBe(4);
    expect(payload.sourceNodeFingerprint).toBe("fence-4");
    expect(payload.snapshot).toMatchObject({generationOrigin:"assistant"});
    expect((payload.snapshot as any).comfyRequest.externalInputs).toEqual([]);
    expect(bridge.assertNoActiveJob).toHaveBeenCalledWith("wf-1");
    return expectedJob;
   })
  };
  const result=await startBackendComfyWorkflowRun({
   bridge,projectId:"p1",workflowNode:workflow,
   nodes:[workflow],connections:[],template,instanceId:"comfy-local",
   outputPortIds:["image"],newKey:()=> "immutable-click",assistantInitiated:true
  });
  expect(result.id).toBe("new-job");
  expect(calls).toEqual(["save","submit"]);

  expect(bridge.submitFrozenJob).toHaveBeenCalledTimes(1);
 });
 it("P2c freezes complete Comfy request, but submits exclusively through Task callback",async()=>{
  const events:string[]=[];
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{events.push("save");return {projectId:"p1",
    revision:9,sourceNodeFingerprint:"pinned-source"};}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected asset")}),
   submitFrozenJob:vi.fn(async()=>{throw Error("unsafe legacy Job POST");})
  };
  const callback=vi.fn(async(payload:Record<string,unknown>)=>{
   events.push("task");
   expect(payload).toMatchObject({
    projectId:"p1",targetNodeId:"wf-1",expectedProjectRevision:9,
    sourceNodeFingerprint:"pinned-source",executionMode:"poll",
    snapshot:{adapterKind:"comfy",instanceId:"comfy-local",
     comfyTemplate:{id:template.id,revision:template.revision},
     comfyRequest:{schemaVersion:2,idempotencyKey:"browser-stage-only",
      nodes:[{id:"wf-1",templateId:template.id,templateRevision:template.revision}],
      rootOutputs:[{nodeId:"wf-1",portId:"image"}]}}});
   return expectedJob;
  });
  const response=await startBackendComfyWorkflowRun({
   bridge,projectId:"p1",workflowNode:workflow,nodes:[workflow],connections:[],
   template,instanceId:"comfy-local",outputPortIds:["image"],
   newKey:()=>"browser-stage-only",submitFrozenJob:callback
  });
  expect(response.id).toBe("new-job");
  expect(events).toEqual(["save","task"]);
  expect(bridge.submitFrozenJob).not.toHaveBeenCalled();
 });
 it("P2.6 AI workflow input override and typed canvas link reach the actual frozen Comfy request",async()=>{
  registerCanvasPortResolver("comfy:workflow",node=>node.metadata?.comfyPorts??[]);
  try{
   const configured:ComfyWorkflowTemplate={...template,
    apiGraph:{"1":{class_type:"Sampler",inputs:{steps:15,ref:null}}},
    ports:[
     {id:"steps",label:"Steps",direction:"target",valueKind:"INT",
      inputBinding:{mode:"literal",targets:[{nodeId:"1",inputName:"steps"}]}},
     {id:"ref",label:"Reference image",direction:"target",valueKind:"IMAGE",required:true,
      inputBinding:{mode:"socket",replaceInternalLink:true,targets:[{nodeId:"1",inputName:"ref"}]}},
     ...template.ports
    ]
   };
   const target:CanvasNodeData={...workflow,metadata:{...workflow.metadata,
    comfyWorkflow:{...workflow.metadata!.comfyWorkflow!,inputOverrides:{steps:15}},
    comfyPorts:configured.ports.map(({id,label,direction,valueKind,required})=>({id,label,direction,valueKind,required}))
   }};
   const image:CanvasNodeData={id:"photo-ai",type:"image",title:"Reference",position:{x:0,y:0},
    width:240,height:260,metadata:{content:"blob:img",storageKey:"image-123",mimeType:"image/png"}};
   const refs=new Map([[target.id,configured]]);
   const actions=[
    {type:"connect_workflow_port",fromNodeId:"photo-ai",fromPortId:"image",toNodeId:"wf-1",toPortId:"ref"},
    {type:"set_workflow_param",nodeId:"wf-1",portId:"steps",value:42},
    {type:"run_workflow",nodeId:"wf-1"}
   ];
   const safe=applyAssistantCanvasActions({nodes:[target,image],connections:[]},actions,"safe",
    {x:0,y:0},new Map(),defaultConfig,refs);
   expect(safe.connections).toMatchObject([{fromNodeId:"photo-ai",toNodeId:"wf-1",toPortId:"ref"}]);
   const confirmed=applyAssistantCanvasActions({nodes:safe.nodes,connections:safe.connections},
    actions,"dangerous",{x:0,y:0},safe.refs,defaultConfig,refs);
   expect(confirmed.nodes.find(n=>n.id==="wf-1")?.metadata?.comfyWorkflow?.inputOverrides).toEqual({steps:42});
   let payload:any;
   const uploaded:BlobUploadResponse={blobId:"b".repeat(64),sha256:"b".repeat(64),
    byteSize:4,mimeType:"image/png",existing:false};
   const bridge={state:{status:"connected"},assertComfyReady:vi.fn(async()=>{}),
    assertNoActiveJob:vi.fn(async()=>{}),
    saveProjectNow:vi.fn(async(graph:{nodes:CanvasNodeData[];connections:CanvasConnection[]})=>{
     expect(graph.nodes.find(n=>n.id==="wf-1")?.metadata?.comfyWorkflow?.inputOverrides.steps).toBe(42);
     expect(graph.connections).toHaveLength(1);
     return {projectId:"p1",revision:3,sourceNodeFingerprint:"ai-fence"};
    }),
    uploadFrozenBlob:vi.fn(async()=>uploaded),
    submitFrozenJob:vi.fn(async(data:unknown)=>{payload=data;return expectedJob})};
   const work=confirmed.nodes.find(n=>n.id==="wf-1")!;
   await expect(startBackendComfyWorkflowRun({
    bridge,projectId:"p1",workflowNode:work,nodes:confirmed.nodes,connections:confirmed.connections,
    template:configured,instanceId:"comfy-local",outputPortIds:["image"],
    readBlob:async()=>new Blob(["DATA"],{type:"image/png"})
   })).resolves.toEqual(expectedJob);
   const request=payload.snapshot.comfyRequest;
   expect(request.nodes[0].inputOverrides).toEqual({steps:42});
   expect(request.edges).toMatchObject([{fromNodeId:"photo-ai",fromPortId:"image",toNodeId:"wf-1",toPortId:"ref"}]);
   expect(request.externalInputs).toMatchObject([{kind:"asset",sourceNodeId:"photo-ai",valueKind:"IMAGE",
    sha256:"b".repeat(64)}]);
   expect(image.metadata?.content).toBe("blob:img");
  }finally{registerCanvasPortResolver("comfy:workflow");}
 });
  it("media preset freezes selected slot assets as request-only edges and independent Comfy overrides",async()=>{  const mediaNode:CanvasNodeData={id:"media-target",type:"image",title:"Image",width:360,height:280,position:{x:0,y:0},
   metadata:{comfyMediaPreset:{templateId:"media-demo",templateRevision:"rev-media",overrides:{steps:0,enabled:false},
    slots:{reference:{nodeId:"reference",imageId:"still-1"}}}}};
  const reference:CanvasNodeData={id:"reference",type:"image",title:"Reference",width:360,height:280,position:{x:400,y:0},
   metadata:{content:"blob:reference-image",storageKey:"reference-blob",mimeType:"image/png",images:[{id:"still-1",status:"success",content:"blob:reference-image",storageKey:"reference-blob",naturalWidth:1,naturalHeight:1,bytes:5,mimeType:"image/png"}]}};
  const mediaTemplate:ComfyWorkflowTemplate={...template,id:"media-demo",revision:"rev-media",
   apiGraph:{"1":{class_type:"LoadImage",inputs:{image:"example.png"}},"2":{class_type:"Prompt",inputs:{text:""}},"3":{class_type:"Output",inputs:{}}},
   requirements:{classTypes:["LoadImage","Output","Prompt"]},
   ports:[{id:"reference",label:"Reference",direction:"target",valueKind:"IMAGE",inputBinding:{mode:"media-file",mediaKind:"IMAGE",targets:[{nodeId:"1",inputName:"image"}]}},
    {id:"prompt",label:"Prompt",direction:"target",valueKind:"STRING",inputBinding:{mode:"literal",targets:[{nodeId:"2",inputName:"text"}]}},
    {id:"image",label:"Image",direction:"source",valueKind:"IMAGE",outputBinding:{nodeId:"3",outputIndex:0},capture:{kind:"image",adapterId:"SaveImage"}}],
   mediaUseCase:{channel:"image",primaryOutputKind:"image",promptPortId:"prompt",slots:[{id:"reference",label:"Reference",valueKind:"IMAGE"}],primaryOutputPortId:"image"}};
  const context:CanvasNodeData={id:"context-text",type:"text",title:"Context",width:300,height:220,position:{x:-400,y:0},metadata:{content:"visual only"}};
  const graph={nodes:[reference,mediaNode,context],connections:[{id:"legacy-context",fromNodeId:context.id,toNodeId:mediaNode.id},{id:"reference-edge",fromNodeId:reference.id,toNodeId:mediaNode.id}]};let frozen:any;
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:9,sourceNodeFingerprint:"media-fence"})),
   uploadFrozenBlob:vi.fn(async(blob:Blob)=>({blobId:"a".repeat(64),sha256:"a".repeat(64),byteSize:blob.size} as BlobUploadResponse)),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{frozen=payload;return expectedJob})};
  const result=await startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:mediaNode,...graph,template:mediaTemplate,
   instanceId:"comfy-local",outputPortIds:["image"],mediaSlots:{reference:{nodeId:"stale-selection"}},prompt:"frozen prompt",
   readBlob:async()=>new Blob(["image"],{type:"image/png"}),beforeSubmit:vi.fn()});
  expect(result).toEqual(expectedJob);
  const request=(frozen.snapshot as any).comfyRequest;
  expect(request.nodes[0].inputOverrides).toEqual({steps:0,enabled:false,prompt:"frozen prompt"});
  expect(request.edges).toEqual([{fromNodeId:"reference",fromPortId:"image",toNodeId:"media-target",toPortId:"reference"}]);
  expect(request.externalInputs).toMatchObject([{kind:"asset",sourceNodeId:"reference",sourcePortId:"image",valueKind:"IMAGE",sha256:"a".repeat(64)}]);
  expect(graph.connections).toHaveLength(2);
 });
 it("AI workflow port override reaches frozen Comfy submission and does not overwrite source media",async()=>{
  const mediaTemplate:ComfyWorkflowTemplate={...template,id:"assistant-media",revision:"r-ai",
   apiGraph:{"1":{class_type:"Sampler",inputs:{steps:20,prompt:""}},"2":{class_type:"Output",inputs:{}}},
   requirements:{classTypes:["Sampler","Output"]},
   ports:[
    {id:"steps",label:"Steps",direction:"target",valueKind:"INT",inputBinding:{mode:"literal",targets:[{nodeId:"1",inputName:"steps"}]}},
    {id:"prompt",label:"Prompt",direction:"target",valueKind:"STRING",inputBinding:{mode:"literal",targets:[{nodeId:"1",inputName:"prompt"}]}},
    {id:"image",label:"Image",direction:"source",valueKind:"IMAGE",outputBinding:{nodeId:"2",outputIndex:0},capture:{kind:"image",adapterId:"SaveImage"}}],
   mediaUseCase:{channel:"image",primaryOutputKind:"image",promptPortId:"prompt",slots:[],primaryOutputPortId:"image"}};
  const mediaNode:CanvasNodeData={id:"img-1",type:"image",title:"Image",width:400,height:300,position:{x:0,y:0},
   metadata:{content:"/api/v1/blobs/existing",prompt:"dragon",
    comfyMediaPreset:{templateId:"assistant-media",templateRevision:"r-ai",overrides:{steps:18},slots:{}}}};
  const edited=setAssistantWorkflowParameter(mediaNode,"steps",42,defaultConfig,mediaTemplate);
  expect(mediaNode.metadata?.comfyMediaPreset?.overrides).toEqual({steps:18});
  expect(edited.metadata?.comfyMediaPreset?.overrides).toEqual({steps:42});
  let frozen:any;
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:13,sourceNodeFingerprint:"preset-fence"})),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected upload")}),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{frozen=payload;return expectedJob})};
  await expect(startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:edited,nodes:[edited],
   connections:[],template:mediaTemplate,instanceId:"comfy-local",outputPortIds:["image"],
   mediaBinding:edited.metadata!.comfyMediaPreset!,prompt:"dragon reimagined"})).resolves.toEqual(expectedJob);
  expect(frozen.snapshot.comfyRequest.nodes[0].inputOverrides).toEqual({steps:42,prompt:"dragon reimagined"});
  expect(edited.metadata?.content).toBe("/api/v1/blobs/existing");
 });
 it("config producer submits through the frozen Comfy workflow route with a binding fingerprint",async()=>{  const binding={templateId:"config-flow",templateRevision:"config-rev",overrides:{steps:3},slots:{}};
  const configNode:CanvasNodeData={id:"config-target",type:"config",title:"Config",width:360,height:280,
   position:{x:0,y:0},metadata:{comfyWorkflowSelections:{image:binding}}};
  const mediaTemplate:ComfyWorkflowTemplate={...template,id:"config-flow",revision:"config-rev",
   apiGraph:{"1":{class_type:"Prompt",inputs:{text:""}},"2":{class_type:"Output",inputs:{}}},
   requirements:{classTypes:["Prompt","Output"]},
   ports:[{id:"prompt",label:"Prompt",direction:"target",valueKind:"STRING",inputBinding:{mode:"literal",targets:[{nodeId:"1",inputName:"text"}]}},
    {id:"image",label:"Image",direction:"source",valueKind:"IMAGE",outputBinding:{nodeId:"2",outputIndex:0},capture:{kind:"image",adapterId:"SaveImage"}}],
   mediaUseCase:{channel:"image",primaryOutputKind:"image",promptPortId:"prompt",slots:[],primaryOutputPortId:"image"}};
  let frozen:any;
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:11,sourceNodeFingerprint:"graph-fence"})),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected upload")}),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{frozen=payload;return expectedJob})};
  await expect(startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:configNode,nodes:[configNode],connections:[],
   template:mediaTemplate,instanceId:"comfy-local",outputPortIds:["image"],mediaBinding:binding,workflowMode:"image",prompt:"upstream prompt"}))
   .resolves.toEqual(expectedJob);
  expect(frozen.snapshot.comfyTargetBinding).toEqual({mode:"image",binding});
  expect(frozen.sourceNodeFingerprint).toMatch(/^v2c:/);
  expect(bridge.submitFrozenJob).toHaveBeenCalledOnce();
 });
 it("does not require media slot picker data when a regular workflow node runs a template that advertises media use",async()=>{
  const workflowWithUseCase:ComfyWorkflowTemplate={...template,ports:[
   {id:"first_frame",label:"First frame",direction:"target",required:true,valueKind:"IMAGE",
    inputBinding:{mode:"media-file",mediaKind:"IMAGE",targets:[{nodeId:"2",inputName:"image"}]}},...template.ports],
   mediaUseCase:{channel:"image",primaryOutputKind:"image",promptPortId:"prompt",slots:[{id:"first_frame",label:"First",valueKind:"IMAGE",required:true}],primaryOutputPortId:"image"}};
  const graph={nodes:[workflow,{id:"ref-node",type:"image",title:"Reference",width:320,height:320,position:{x:0,y:0},
   metadata:{content:"blob:ref",storageKey:"reference",mimeType:"image/png"}} as CanvasNodeData],
   connections:[{id:"typed-input",fromNodeId:"ref-node",fromPortId:"image",toNodeId:"wf-1",toPortId:"first_frame"}]};
  const bridge={state:{status:"connected"},assertNoActiveJob:vi.fn(async()=>{}),assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:10,sourceNodeFingerprint:"workflow-fence"})),
   uploadFrozenBlob:vi.fn(async()=>({blobId:"b".repeat(64),sha256:"b".repeat(64),byteSize:4} as BlobUploadResponse)),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{const request=(payload.snapshot as any).comfyRequest;
    expect(request.edges).toEqual([{fromNodeId:"ref-node",fromPortId:"image",toNodeId:"wf-1",toPortId:"first_frame"}]);return expectedJob;})};
  await expect(startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:workflow,...graph,template:workflowWithUseCase,
   instanceId:"comfy-local",outputPortIds:["image"],readBlob:async()=>new Blob(["test"],{type:"image/png"}),
   getBlob:async()=>new Blob(["test"],{type:"image/png"})})).resolves.toEqual(expectedJob);
 });
 it("lets optional first frame be absent and submits the frozen prompt-only workflow",async()=>{
  const templateWithOptionalMedia:ComfyWorkflowTemplate={...template,ports:[
   {id:"first_frame",label:"首帧图片",direction:"target",required:false,valueKind:"IMAGE",
    inputBinding:{mode:"media-file",mediaKind:"IMAGE",targets:[{nodeId:"2",inputName:"image"}]},
    absentPolicy:{mode:"auto-prune"}},
   ...template.ports
  ]};
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:8,sourceNodeFingerprint:"fence"})),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("no media should be uploaded")}),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{
    const snapshot=(payload.snapshot as {comfyRequest:{
     externalInputs:unknown[];edges:unknown[];nodes:Array<{inputOverrides:unknown}>
    }})?.comfyRequest;
    expect(snapshot.externalInputs).toEqual([]);
    expect(snapshot.edges).toEqual([]);
    return expectedJob;
   })
  };
  await expect(startBackendComfyWorkflowRun({
   bridge,projectId:"p1",workflowNode:workflow,nodes:[workflow],connections:[],
   template:templateWithOptionalMedia,instanceId:"comfy-local",outputPortIds:["image"]
  })).resolves.toEqual(expectedJob);
  expect(bridge.saveProjectNow).toHaveBeenCalledOnce();
  expect(bridge.submitFrozenJob).toHaveBeenCalledOnce();
 });
 it("blocks only an explicitly required media port before saving the graph",async()=>{
  const required:ComfyWorkflowTemplate={...template,ports:[
   {id:"first_frame",label:"首帧图片",direction:"target",required:true,valueKind:"IMAGE",
    inputBinding:{mode:"media-file",mediaKind:"IMAGE",targets:[{nodeId:"2",inputName:"image"}]}},
   ...template.ports
  ]};
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{throw Error("must not save")}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("must not upload")}),
   submitFrozenJob:vi.fn(async()=>{throw Error("must not submit")})
  };
  await expect(startBackendComfyWorkflowRun({
   bridge,projectId:"p1",workflowNode:workflow,nodes:[workflow],connections:[],
   template:required,instanceId:"comfy-local",outputPortIds:["image"]
  })).rejects.toThrow(/必填媒体输入：首帧图片/);
  expect(bridge.saveProjectNow).not.toHaveBeenCalled();
  expect(bridge.submitFrozenJob).not.toHaveBeenCalled();
 });
 it("stages image bytes before save then uses digest-backed frozen reference",async()=>{
  registerCanvasPortResolver("comfy:workflow",node=>node.metadata?.comfyPorts??[]);
  const photo:CanvasNodeData={id:"photo",type:"image",title:"Photo",width:240,height:240,
   position:{x:0,y:0},metadata:{storageKey:"image-1",mimeType:"image/png",content:"blob:img"}};
  const inputTemplate:ComfyWorkflowTemplate={...template,ports:[
   {id:"source",label:"Reference",direction:"target",valueKind:"IMAGE",
    inputBinding:{mode:"socket",replaceInternalLink:true,targets:[{nodeId:"1",inputName:"image"}]}},
   ...template.ports
  ]};
  const order:string[]=[];
  const uploaded:BlobUploadResponse={blobId:"abcdef",sha256:"abcdef",mimeType:"image/png",byteSize:4,existing:false};
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{order.push("save");return {projectId:"p1",revision:2,sourceNodeFingerprint:"hash"}}),
   uploadFrozenBlob:vi.fn(async()=>{order.push("upload");return uploaded}),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{
    order.push("post");
    expect((payload.snapshot as any).comfyRequest.externalInputs[0]).toMatchObject({
     kind:"asset",assetId:"abcdef",sha256:"abcdef"
    });
    return expectedJob;
   })
  };

  await startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:workflow,
   nodes:[photo,workflow],connections:[{id:"edge",fromNodeId:"photo",fromPortId:"image",toNodeId:"wf-1",toPortId:"source"}],
   template:inputTemplate,instanceId:"comfy-local",outputPortIds:["image"],
   readBlob:async()=>new Blob(["DATA"],{type:"image/png"}),newKey:()=> "immutable-click"
  });
  expect(order).toEqual(["upload","save","post"]);
  expect(bridge.uploadFrozenBlob).toHaveBeenCalledTimes(1);
  registerCanvasPortResolver("comfy:workflow");
 });
 it("freezes typed VIDEO and AUDIO Canvas assets before SQLite /jobs submission",async()=>{
  registerCanvasPortResolver("comfy:workflow",node=>node.metadata?.comfyPorts??[]);
  const clip:CanvasNodeData={id:"clip",type:"video",title:"Clip",width:420,height:260,
   position:{x:0,y:0},metadata:{storageKey:"cas:clip",mimeType:"video/mp4",content:"/api/v1/blobs/clip"}};
  const sound:CanvasNodeData={id:"sound",type:"audio",title:"Sound",width:420,height:160,
   position:{x:0,y:300},metadata:{storageKey:"cas:sound",mimeType:"audio/wav",content:"/api/v1/blobs/sound"}};
  const target={...workflow,metadata:{...workflow.metadata,comfyPorts:[
   {id:"clip_input",label:"Video",direction:"target" as const,valueKind:"VIDEO" as const},
   {id:"sound_input",label:"Audio",direction:"target" as const,valueKind:"AUDIO" as const},
   {id:"image",label:"Image",direction:"source" as const,valueKind:"IMAGE" as const}
  ]}};
  const connected:ComfyWorkflowTemplate={...template,ports:[
   {id:"clip_input",label:"Video",direction:"target",valueKind:"VIDEO",required:true,
    inputBinding:{mode:"media-file",mediaKind:"VIDEO",targets:[{nodeId:"1",inputName:"video"}]}},
   {id:"sound_input",label:"Audio",direction:"target",valueKind:"AUDIO",required:true,
    inputBinding:{mode:"media-file",mediaKind:"AUDIO",targets:[{nodeId:"1",inputName:"audio"}]}},
   ...template.ports
  ]};
  const edges:CanvasConnection[]=[
   {id:"v",fromNodeId:"clip",fromPortId:"video",toNodeId:"wf-1",toPortId:"clip_input"},
   {id:"a",fromNodeId:"sound",fromPortId:"audio",toNodeId:"wf-1",toPortId:"sound_input"}
  ];
  const trace:string[]=[];
  const uploaded=vi.fn(async(_blob:Blob,mime:string)=>{
   trace.push("upload:"+mime);
   const blobId=mime==="video/mp4"?"a".repeat(64):"b".repeat(64);
   return {blobId,sha256:blobId,mimeType:mime,byteSize:17,existing:false};
  });
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{trace.push("save");return {projectId:"p1",revision:5,sourceNodeFingerprint:"fence"}}),
   uploadFrozenBlob:uploaded,
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{
    trace.push("post");
    expect((payload.snapshot as any).comfyRequest.externalInputs).toEqual([
     {kind:"asset",sourceNodeId:"clip",sourcePortId:"video",valueKind:"VIDEO",
      assetId:"a".repeat(64),sha256:"a".repeat(64)},
     {kind:"asset",sourceNodeId:"sound",sourcePortId:"audio",valueKind:"AUDIO",
      assetId:"b".repeat(64),sha256:"b".repeat(64)}
    ]);
    return expectedJob;
   })
  };
  try{
   await startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:target,
    nodes:[target,clip,sound],connections:edges,template:connected,instanceId:"comfy-local",
    outputPortIds:["image"],newKey:()=>"media-frozen",
    readBlob:async key=>key==="cas:clip"?new Blob(["clip"],{type:"video/mp4"}):
     key==="cas:sound"?new Blob(["sound"],{type:"audio/wav"}):null
   });
   expect(trace).toEqual(["upload:video/mp4","upload:audio/wav","save","post"]);
   expect(uploaded).toHaveBeenCalledTimes(2);
   await expect(startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:target,
    nodes:[target,clip,sound],connections:edges,template:connected,instanceId:"comfy-local",
    outputPortIds:["image"],
    readBlob:async()=>new Blob(["bad"],{type:"image/png"})
   })).rejects.toThrow("格式与端口类型不匹配");
  }finally{registerCanvasPortResolver("comfy:workflow")}
 });
 it("reuses an existing video CAS hash after HEAD without loading or reuploading the media",async()=>{
  registerCanvasPortResolver("comfy:workflow",node=>node.metadata?.comfyPorts??[]);
  const sha="c".repeat(64);
  const source:CanvasNodeData={id:"cached-video",type:"video",title:"Cached",
   width:320,height:200,position:{x:0,y:0},
   metadata:{storageKey:"cas:"+sha,mimeType:"video/mp4",content:"/api/v1/blobs/"+sha}};
  const target:CanvasNodeData={...workflow,metadata:{...workflow.metadata,
   comfyPorts:[{id:"video_input",label:"Video",direction:"target",valueKind:"VIDEO"},{
    id:"image",label:"Image",direction:"source",valueKind:"IMAGE"}]}};
  const connected:ComfyWorkflowTemplate={...template,ports:[{
   id:"video_input",label:"Video",direction:"target",valueKind:"VIDEO",required:true,
   inputBinding:{mode:"media-file",mediaKind:"VIDEO",targets:[{nodeId:"1",inputName:"video"}]}
  },...template.ports]};
  const readBlob=vi.fn(async()=>{throw Error("should not read cached video bytes")});
  const head=vi.fn(async(url:string,options:RequestInit)=>{
   expect(url).toBe("/api/v1/blobs/"+sha);
   expect(options.method).toBe("HEAD");
   return new Response(null,{status:200,headers:{
    "content-type":"video/mp4","content-length":"134217728"
   }});
  });
  vi.stubGlobal("fetch",head);
  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:17,sourceNodeFingerprint:"fence"})),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("CAS must not re-upload")}),
   submitFrozenJob:vi.fn(async(payload:Record<string,unknown>)=>{
    expect((payload.snapshot as any).comfyRequest.externalInputs).toMatchObject([
     {kind:"asset",valueKind:"VIDEO",assetId:sha,sha256:sha}
    ]);
    return expectedJob;
   })
  };
  try{
   await startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:target,
    nodes:[target,source],connections:[{
     id:"v",fromNodeId:"cached-video",fromPortId:"video",toNodeId:"wf-1",toPortId:"video_input"
    }],template:connected,instanceId:"comfy-local",outputPortIds:["image"],
    readBlob,newKey:()=>"cas-pinned"
   });
   expect(head).toHaveBeenCalledOnce();
   expect(readBlob).not.toHaveBeenCalled();
   expect(bridge.uploadFrozenBlob).not.toHaveBeenCalled();
   expect(bridge.submitFrozenJob).toHaveBeenCalledOnce();
  }finally{registerCanvasPortResolver("comfy:workflow");vi.unstubAllGlobals()}
 });
 it("lost job reply never persists a browser payload or silently replays",async()=>{
  const guard=vi.fn(async()=>{});
  const submit=vi.fn(async()=>{throw Error("network lost after server acceptance")});
  const bridge={state:{status:"connected"},assertNoActiveJob:guard,
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>({projectId:"p1",revision:1,sourceNodeFingerprint:"fence"})),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected")}),
   submitFrozenJob:submit};
  const storage={getItem:vi.fn(()=>{throw Error("browser storage touched")}),
   setItem:vi.fn(()=>{throw Error("browser storage touched")}),
   removeItem:vi.fn(()=>{throw Error("browser storage touched")})};
  vi.stubGlobal("localStorage",storage);
  try{
   const args={bridge,projectId:"p1",workflowNode:workflow,nodes:[workflow],
    connections:[],template,instanceId:"comfy-local",outputPortIds:["image"],newKey:()=>"stable-click"};
   await expect(startBackendComfyWorkflowRun(args)).rejects.toThrow("network lost");
   expect(submit).toHaveBeenCalledTimes(1);
   expect(guard).toHaveBeenCalledWith("wf-1");
   expect(storage.getItem).not.toHaveBeenCalled();
   expect(storage.setItem).not.toHaveBeenCalled();
   guard.mockRejectedValueOnce(Error("backend_prior_job_not_terminal"));
   await expect(startBackendComfyWorkflowRun(args)).rejects.toThrow("backend_prior_job_not_terminal");
   expect(submit).toHaveBeenCalledTimes(1);
  }finally{vi.unstubAllGlobals()}
 });
 it("requires backend active-job guard before saving or submitting",async()=>{
  const bridge={state:{status:"connected"},assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{throw Error("unexpected save")}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected upload")}),
   submitFrozenJob:vi.fn(async()=>expectedJob)};
  await expect(startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:workflow,
   nodes:[workflow],connections:[],template,instanceId:"comfy-local",
   outputPortIds:["image"]})).rejects.toThrow("backend_sqlite_job_guard_missing");
  expect(bridge.saveProjectNow).not.toHaveBeenCalled();
  expect(bridge.submitFrozenJob).not.toHaveBeenCalled();
 });
 it("save barrier failure never sends GPU job and never records pending request",async()=>{

  const bridge={
   state:{status:"connected"},
   assertNoActiveJob:vi.fn(async()=>{}),
   assertComfyReady:vi.fn(async()=>{}),
   saveProjectNow:vi.fn(async()=>{throw Error("generation_save_barrier_required")}),
   uploadFrozenBlob:vi.fn(async()=>{throw Error("unexpected")}),
   submitFrozenJob:vi.fn(async()=>expectedJob)
  };
  await expect(startBackendComfyWorkflowRun({bridge,projectId:"p1",workflowNode:workflow,
   nodes:[workflow],connections:[],template,instanceId:"comfy-local",
   outputPortIds:["image"]})).rejects.toThrow("generation_save_barrier_required");
  expect(bridge.submitFrozenJob).not.toHaveBeenCalled();

 });
});
