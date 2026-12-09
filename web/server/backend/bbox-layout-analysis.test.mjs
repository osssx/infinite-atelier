import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {initializeSchema} from "./schema.mjs";
import {buildApp} from "./app.mjs";
import {createAssistantChatService} from "./assistant-chat.mjs";

test("layout analysis sends image bytes through each text provider and validates the draft",async t=>{
 const db=new DatabaseSync(":memory:");
 initializeSchema(db);
 const sent=[];
 const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
 let result="\n```json\n"+JSON.stringify({caption:"海报",items:[
  {kind:"text",caption:"白色标题",text:"春日\nSALE",bbox:[-10,240,700,1010]},
  {kind:"text",caption:"模糊文字",bbox:[40,40,70,70]},
  {kind:"object",caption:"无效框",bbox:[100,100,50,50]},
 ]})+"\n```";
 const upstream=async(url,options)=>{
  sent.push(JSON.parse(options.body));
  return Response.json(url.includes("generateContent")
   ?{candidates:[{content:{parts:[{text:result}]}}]}
   :{choices:[{message:{content:result}}]});
 };
 const vault={get:provider=>({provider,keyVersion:"v1",hasKey:true}),
  withSecretVersion:(_version,callback)=>callback(Buffer.from("test-key"))};
 const assistantChat=createAssistantChatService({vault,upstreamCall:upstream,compatibleUpstreamCall:upstream});
 const app=buildApp({db,assistantChat,authorize:()=>true});
 t.after(async()=>{await app.close();db.close();});
 assert.equal((await app.inject({method:"POST",url:"/api/v1/projects",
  payload:{id:"p1",document:{nodes:[],connections:[]}}})).statusCode,201);
 const analyze=(provider,patch={},project="p1")=>app.inject({method:"POST",url:`/api/v1/projects/${project}/bbox-layout/analyze`,
  payload:{channelId:provider,provider,baseUrl:"http://localhost:8188/v1",model:"demo",width:1,height:1,image,...patch}});
 for(const provider of ["openai","openai_compatible","google_gemini"]){
  const response=await analyze(provider);
  assert.equal(response.statusCode,200,response.body);
  assert.deepEqual(response.json(),{caption:"海报",items:[
   {kind:"text",caption:"白色标题",text:"春日\nSALE",bbox:[0,240,700,1000]},
  ]});
 }
 assert.equal(sent[0].messages.at(-1).content[1].image_url.url,image);
 assert.equal(sent[1].messages.at(-1).content[1].image_url.url,image);
 assert.equal(sent[2].contents.at(-1).parts[1].inlineData.data,image.split(",")[1]);
 assert.equal((await analyze("openai",{image:"data:image/png;base64,AAAA"})).statusCode,422);
 assert.equal((await analyze("openai",{},"missing")).statusCode,404);
 assert.equal(sent.length,3);
 result="{}";
 const invalid=await analyze("openai");
 assert.equal(invalid.statusCode,502);
 assert.equal(invalid.json().code,"bbox_model_result_invalid");
 assert.equal(sent.length,4);
});
