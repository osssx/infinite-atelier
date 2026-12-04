// @vitest-environment happy-dom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {CanvasAssistantDramaImpact} from "./canvas-assistant-drama-impact";

const mock=vi.hoisted(()=>({api:vi.fn()}));
vi.mock("@/features/backend-sync/canvas-api",()=>({canvasApi:mock.api}));

it("loads existing impact, locates configs and refreshes source preflight on demand",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 const element=document.createElement("div");
 document.body.append(element);
 const root=createRoot(element);
 const open=vi.fn(async()=>{});
 const preflight=vi.fn(async()=>"缺少首帧");
 mock.api.mockResolvedValue({impact:{pending:{shotIds:["shot-1"],configIds:["config-1"],needsReview:["legacy-reference"]}}});
 const click=async(label:string,index=0)=>{
  const buttons=[...element.querySelectorAll("button")].filter(item=>item.textContent===label);
  await act(async()=>buttons[index].click());
 };
 try{
  await act(async()=>root.render(<CanvasAssistantDramaImpact projectId="p" nodeId="board"
   title="分镜" openTarget={open} preflight={preflight}/>));
  expect(mock.api).not.toHaveBeenCalled();
  await click("检查影响");
  expect(mock.api).toHaveBeenCalledWith("/api/v1/projects/p/drama-pipeline/dependencies?nodeId=board","GET");
  expect(element.textContent).toContain("legacy-reference");
  await click("定位",1);
  expect(open).toHaveBeenCalledWith("config","config-1");
  await click("视频预检");
  expect(preflight).toHaveBeenCalledWith("config-1");
  expect(element.textContent).toContain("缺少首帧");
  await click("重新检查");
  expect(element.textContent).not.toContain("缺少首帧");
 }finally{
  await act(async()=>root.unmount());
  element.remove();vi.unstubAllGlobals();
 }
});
