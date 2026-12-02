// @vitest-environment happy-dom
import {act,useState} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {CanvasNodeType,type CanvasNodeData} from "@/types/canvas";
import {DramaStoryboardSketchPanel} from "./drama-storyboard-sketch-panel";
import {DRAMA_SKETCH_MANNEQUIN_RULE,DRAMA_SKETCH_PLACEHOLDER_RULE,fingerprintDramaSketch} from "./drama-storyboard-sketch";

const api=vi.hoisted(()=>vi.fn());
vi.mock("@/features/backend-sync/canvas-api",()=>({canvasApi:api}));

it("restores a saved preview, scopes pending jobs to the selected shot, and preserves the preview after failure",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 const container=document.createElement("div");
 const root=createRoot(container);
 const source={storyboardNodeId:"board",episodeId:"episode",shotId:"shot-a"};
 const prompt="One continuous shot in six panels";
 const savedFingerprint=await fingerprintDramaSketch(`${DRAMA_SKETCH_MANNEQUIN_RULE}\n\n${DRAMA_SKETCH_PLACEHOLDER_RULE}\n\n${prompt}`);
 const blobId="a".repeat(64);
 const image:CanvasNodeData={id:"image",type:CanvasNodeType.Image,title:"Sketch",position:{x:0,y:0},width:100,height:150,
  metadata:{storageKey:`cas:${blobId}`,dramaSketch:{...source,submittedAt:1,submissionOrder:1,inputFingerprint:savedFingerprint}}};
 let status:"failed"|"running"="failed";
 api.mockImplementation(async (path:string)=>({job:path.includes("shotId=shot-a")?{id:"job",status}:null}));
 const onGenerate=vi.fn(async()=>{status="running";return {id:"job",status} as const});
 const render=async(shotId:string,text:string)=>{
  await act(async()=>root.render(<DramaStoryboardSketchPanel key={shotId} projectId="project"
   source={{...source,shotId}} prompt={text} images={[image]} disabled={false} onGenerate={onGenerate}/>));
  await vi.waitFor(()=>expect(container.querySelector("button")?.disabled).toBe(shotId==="shot-a"&&status==="running"));
 };
 try{
  await render("shot-a",prompt);
  expect(container.querySelector("a")?.getAttribute("href")).toBe(`/api/v1/blobs/${blobId}`);
  expect(container.textContent).toContain("上次草图生成未完成");
  await render("shot-a","Revised action");
  expect(container.textContent).toContain("此草图来自修改前的镜头内容");
  await act(async()=>container.querySelector("button")?.click());
  expect(onGenerate).toHaveBeenCalledOnce();
  expect(container.querySelector("button")?.disabled).toBe(true);
  await render("shot-b",prompt);
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).not.toContain("正在生成");
  await render("shot-a",prompt);
  expect(container.textContent).toContain("正在生成");
  expect(container.querySelector("img")).not.toBeNull();
 }finally{
  await act(async()=>root.unmount());
  api.mockReset();
  vi.unstubAllGlobals();
 }
});

it("submits the manually selected format and edited prompt, and can restore the default",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 api.mockResolvedValue({job:null});
 const container=document.createElement("div");
 const root=createRoot(container);
 const source={storyboardNodeId:"board",episodeId:"episode",shotId:"shot-a",format:"single"} as const;
 const onGenerate=vi.fn(async()=>({id:"job",status:"queued" as const}));
 const prompt="Default opening frame prompt";
 const edited="Customized opening composition";
 function Editor(){
  const [customPrompt,setPrompt]=useState<string|undefined>();
  const [format,setFormat]=useState<"single"|"quad"|"grid">("single");
  return <DramaStoryboardSketchPanel projectId="project" source={{...source,format}} onFormatChange={setFormat} prompt={prompt} customPrompt={customPrompt}
   onPromptChange={setPrompt} images={[]} disabled={false} onGenerate={onGenerate}/>;
 }
 try{
  await act(async()=>root.render(<Editor/>));
  const select=container.querySelector("select")!;
  expect([...select.options].map(option=>option.textContent)).toEqual(["1×1","2×2","3×2"]);
  await act(async()=>{
   select.value="quad";
   select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  const textarea=container.querySelector("textarea")!;
  expect(textarea.value).toBe(prompt);
  const edit=async()=>{
   await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(textarea,edited);
    textarea.dispatchEvent(new Event("input",{bubbles:true}));
   });
   expect(container.textContent).toContain("恢复默认提示词");
  };
  await edit();
  await act(async()=>[...container.querySelectorAll("button")].find(button=>button.textContent==="恢复默认提示词")!.click());
  expect(textarea.value).toBe(prompt);
  await edit();
  const generate=container.querySelector("button")!;
  await vi.waitFor(()=>expect(generate.disabled).toBe(false));
  await act(async()=>generate.click());
  const submitted=`${DRAMA_SKETCH_MANNEQUIN_RULE}\n\n${DRAMA_SKETCH_PLACEHOLDER_RULE}\n\n${edited}`;
  expect(onGenerate).toHaveBeenCalledWith({...source,format:"quad",inputFingerprint:await fingerprintDramaSketch(submitted)},submitted);
 }finally{
  await act(async()=>root.unmount());
  api.mockReset();
  vi.unstubAllGlobals();
 }
});
