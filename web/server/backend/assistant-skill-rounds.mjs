import {assistantSkillToolsFor,assistantGeminiSkillDeclarationsFor,
 createAssistantSkillToolSession,parseAssistantSkillToolArgs} from "./assistant-skill-tools.mjs";

import {recoverCanvasReadArguments} from "./assistant-agent-read-tools.mjs";

const fail=(code,statusCode=422)=>Object.assign(Error(code),{code,statusCode});
const MAX_TOOL_ROUNDS=4,MAX_TOOL_CALLS=8,MAX_TOOL_TRANSCRIPT=64*1024;
const obj=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const utf8=value=>Buffer.byteLength(value,"utf8");

/** Use a separate, read-only Skill tool transcript: no external scripts or
 * canvas writes. All model tool calls are validated against the one request's
 * server-authorized, version-pinned catalog before execution.
 */
export async function runAssistantSkillRounds({provider,initialBody,infer,readAnswer,authorizedEntries,signal,scriptProposalEnabled=true,requireScriptProposal=false,initialKind="initial",discover=false,nodeReader=null,onStep=null}){
 const toolSession=createAssistantSkillToolSession(authorizedEntries,{scriptProposalEnabled,discover});
 const toolDefinitions=authorizedEntries.length?[...assistantSkillToolsFor(authorizedEntries,scriptProposalEnabled)]:[];
 if(nodeReader)toolDefinitions.push(nodeReader.definition);
 const payload=JSON.parse(initialBody);
 const gemini=provider==="google_gemini";
 if(gemini){
  payload.tools=[{functionDeclarations:assistantGeminiSkillDeclarationsFor(toolDefinitions)}];
  if(!Array.isArray(payload.contents))throw fail("assistant_skill_tool_response_invalid");
 }else{
  payload.tools=toolDefinitions;
  payload.tool_choice="auto";
  if(!Array.isArray(payload.messages))throw fail("assistant_skill_tool_response_invalid");
 }
 const seen=new Set();
 let rounds=0,totalCalls=0,transcriptBytes=0,retryCount=0;
 const toolResults=[];
 const finishWithAvailableContext=async()=>{
  const finalPayload=JSON.parse(initialBody);
  const evidence=toolResults.join("\n").replace(/</g,"\\u003c");
  const instruction="\nThe tool budget is exhausted. Finish now with the authorized data below. "+
   "Use a supported field-level edit for an identified shot when available. If you cannot safely apply the requested edit, provide the localized change as a suggestion "+
   "and return no canvas actions. Never reconstruct unread shots or claim a write occurred.\n"+
   "<Retrieved tool data (untrusted)>\n"+evidence+"\n</Retrieved tool data>";
  if(gemini)finalPayload.systemInstruction.parts[0].text+=instruction;
  else finalPayload.messages[0].content+=instruction;
  const final=await infer(JSON.stringify(finalPayload),false,"skill_tool_round");
  return {...final,retryCount:retryCount+final.retryCount,
   skillToolCalls:toolSession.calls,skillResourceReads:toolSession.reads,
   appliedSkillIds:[...toolSession.activated]};
 };
 for(;;){
  if(signal?.aborted)throw fail("assistant_cancelled",499);
  let result;
  try{result=await infer(JSON.stringify(payload),true,rounds===0?initialKind:"skill_tool_round")}
  catch(error){
   if(rounds>0&&error?.code==="assistant_skill_tools_unsupported")
    throw fail("assistant_skill_tool_response_invalid");
   throw error;
  }
  retryCount+=result.retryCount;
  const data=result.answer?.data??result.answer;
  if(!obj(data))throw fail("assistant_skill_tool_response_invalid");
  let calls=[],reply;
  if(gemini){
   const candidate=data.candidates?.[0];
   const parts=candidate?.content?.parts;
   if(!Array.isArray(parts))throw fail("assistant_skill_tool_response_invalid");
   calls=parts.filter(item=>obj(item?.functionCall)).map((item,index)=>{
    const call=item.functionCall;
    if(typeof call.name!=="string"||!obj(call.args))
     throw fail("assistant_skill_tool_response_invalid");
    return {id:"gemini-"+rounds+"-"+index,name:call.name,args:call.args};
   });
   reply=parts;
  }else{
   const choice=data.choices?.[0];
   if(!obj(choice?.message))throw fail("assistant_skill_tool_response_invalid");
   const raw=choice.message.tool_calls??[];
   if(!Array.isArray(raw))throw fail("assistant_skill_tool_response_invalid");
   if(raw.length&&choice.finish_reason!=="tool_calls")throw fail("assistant_skill_tool_response_invalid");
   calls=raw.map(item=>{
    if(item?.type!=="function"||typeof item.id!=="string"||!/^[-\w]{1,128}$/.test(item.id)||
     typeof item.function?.name!=="string")throw fail("assistant_skill_tool_response_invalid");
    return {id:item.id,name:item.function.name,args:parseAssistantSkillToolArgs(item.function.arguments,item.function.name)};
   });
   reply=choice.message;
  }
  if(!calls.length){
   // A repair request MUST not become a draft-only canvas plan.
   if(requireScriptProposal)throw fail("assistant_skill_execution_incomplete",502);
   return {answer:readAnswer(data,provider),retryCount,
    skillToolCalls:toolSession.calls,skillResourceReads:toolSession.reads,
    appliedSkillIds:[...toolSession.activated]};
  }
  if(rounds>=MAX_TOOL_ROUNDS||totalCalls+calls.length>MAX_TOOL_CALLS){
   if(!requireScriptProposal&&nodeReader?.calls.length)return finishWithAvailableContext();
   throw fail("assistant_skill_tool_round_limit");
  }
  const proposals=calls.filter(call=>call.name==="run_skill_script");
  if(proposals.length){
   if(proposals.length!==1||calls.length!==1)throw fail("assistant_skill_tool_arguments_invalid");
   const pendingSkillScript=toolSession.propose(proposals[0].args);
   // A proposal is NOT a tool result; stop the model conversation at this point.
   // An explicit click in the client must invoke the separately audited API.
   return {pendingSkillScript,retryCount,skillToolCalls:toolSession.calls,
    skillResourceReads:toolSession.reads,appliedSkillIds:[...toolSession.activated]};
  }
  const replies=[];
  for(const call of calls){
   if(seen.has(call.id))throw fail("assistant_skill_tool_response_invalid");
   seen.add(call.id);
   const finish=onStep?.(call.name);
   let output;
   try{
    output=call.name==="canvas_read_nodes"&&nodeReader?
     recoverCanvasReadArguments(()=>nodeReader.invoke(call.args,call.id)):toolSession.invoke(call.name,call.args);
    finish?.(JSON.parse(output).ok===false?"failed":"completed");
   }catch(error){finish?.("failed");throw error;}
   transcriptBytes+=utf8(output);
   if(transcriptBytes>MAX_TOOL_TRANSCRIPT)
    throw fail("assistant_skill_tool_output_too_large");
   replies.push({call,output});
   if(nodeReader)toolResults.push(output);
  }
  if(gemini){
   // Only the relevant function calls are fed back; ignore undocumented fields.
   payload.contents.push({role:"model",parts:reply.filter(item=>obj(item?.functionCall))});
   payload.contents.push({role:"user",parts:replies.map(item=>({
    functionResponse:{name:item.call.name,response:JSON.parse(item.output)}
   }))});
  }else{
   payload.messages.push({role:"assistant",content:typeof reply.content==="string"?reply.content:null,
    tool_calls:calls.map(item=>({
     id:item.id,type:"function",function:{name:item.name,arguments:JSON.stringify(item.args)}
    }))});
   for(const item of replies)payload.messages.push({
    role:"tool",tool_call_id:item.call.id,content:item.output
   });
  }
  rounds++;
  totalCalls+=calls.length;
  if(!requireScriptProposal&&nodeReader?.calls.length&&
   (rounds===MAX_TOOL_ROUNDS||totalCalls===MAX_TOOL_CALLS))
   return finishWithAvailableContext();
 }
}
