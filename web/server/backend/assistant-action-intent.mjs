/**
 * A narrow, local intent guard, not a substitute for an LLM-generated action plan.
 * Only an unambiguous whole-canvas dependency layout can be resolved without a model plan.
 */
export function latestCanvasUserRequest(content){
 if(typeof content!=="string")return "";
 const marker="\n用户问题：\n";
 const markerAt=content.lastIndexOf(marker);
 return (markerAt<0?content:content.slice(markerAt+marker.length)).trim();
}
/** A user may mention “修改/生成/执行” solely to forbid those effects.
 * Explicit response-only constraints take precedence over action keywords.
 * Do not treat "不要修改画布" or "只输出文字方案" as a positive command.
 */
export function isAssistantTextOnlyRequest(content){
 const request=latestCanvasUserRequest(content);
 if(!request)return false;
 return isImagePromptAnalysis(request)||/(?:只|仅)(?:输出|回复|回答|返回|提供|给出|给我|展示|用|以)(?:[^\n。！？;；]{0,16})(?:文字|文本|方案|建议|分析|大纲)/.test(request)||
  /(?:不要|别|请勿|禁止|无需|不需要|不允许)(?:再|去|对|在|直接|进行|任何|自动|实际|擅自|修改|更改|操作|编辑){0,5}(?:修改|更改|操作|编辑|写入|执行)(?:任何|当前|现有|原有|整个|此|该)?画布(?:[\s，。、；;！!]|$)/.test(request)||
  /(?:不要|别|请勿|禁止|无需|不需要|不允许)(?:在|对)?画布(?:上|中)?(?:进行)?(?:修改|编辑|操作|更新|创建|添加|执行)(?:[^\n，。;；!?]{0,12})?(?:[\s，。、；;！!]|$)/.test(request);
}
export function isCanvasEditInstruction(content){
 const request=latestCanvasUserRequest(content);
 if(!request||request.length>12000)return false;
 if(isAssistantTextOnlyRequest(request))return false;
 // Connection/layout nouns in an inspection request are not edit permission.
 // Inspect each instruction separately: nouns inside a read clause are not
 // edits, while a later affirmative connection/layout instruction remains one.
 const clauses=request.split(/[，,。；;\n]|(?:然后|之后|接着|随后|并且|同时|再|并(?=把|将|给|为|对|创建|新建|添加|删除|修改|更新|连接|连线|布局|排版|排列|执行|运行|生成|设置|配置))/).map(part=>part.trim()).filter(Boolean);
 const inspection=/^(?:请|麻烦|帮我|你能|先|\s)*(?:查看|查找|检索|搜索|查询|读取|列出|检查|定位|梳理)/;
 const edit=/(?:布局|排版|排列|整理(?:画布|节点|工作流)|创建|新建|添加|插入|连接|连线|删除|移除|修改|更新|替换|解散|分组|设置|配置|切换|执行|运行|生成|调整.*位置)/;
 if(clauses.some(part=>inspection.test(part))&&
  !clauses.some(part=>!inspection.test(part)&&edit.test(part)||
   /(?:提取|复制|写入)(?:到|至|进)?(?:新建|新创建)(?:的)?(?:文本|图片|生图)?节点$/.test(part)))return false;
 // A question, negative instruction or hypothetical must never trigger a canvas write.
 if(/^(?:(?:请|麻烦|帮我|你能)?(?:解释|介绍|分析|说明|讨论|比较|总结|评价)|如何|怎么|为什么|什么是|能否|能不能|可以吗|是否|要不要|如果|假设|假如|只需|只要|仅|先不)/.test(request))return false;
 if(/^(?:不要|别|请勿|禁止|先不要)|(?:不要执行|别执行|无需执行|不用操作|不需要执行|仅讨论|只回复|只分析|只要建议|只给建议|预览|假设|如果|建议如何|应该如何|怎么做|怎么办|是什么|会怎样|能否|可以吗|能不能|是否应该|模拟|演示|示例|给我.*建议)/.test(request))return false;
  return /(?:布局|排版|排列|整理(?:画布|节点|工作流)|创建|新建|添加|插入|连接|连线|删除|移除|修改|更新|替换|解散|分组|设置|配置|切换(?:[^\n]{0,24})?(?:模型|参数)|(?:执行|运行|生成)(?:节点|工作流|模型|图片|图像|视频|音频|文本|选中|当前)?|调整.*位置)/.test(request);}
export function exactWholeCanvasGraphLayout(content){
 const request=latestCanvasUserRequest(content);
 if(!isCanvasEditInstruction(request))return null;
 if(!/(?:整个画布|全画布|画布(?:上|中)?(?:的)?所有节点|全部节点|所有节点|整个工作流|完整工作流|全工作流)/.test(request))return null;
 if(!/(?:连线|依赖|拓扑|工作流(?:的)?(?:执行)?顺序|流程关系)/.test(request))return null;
 if(!/(?:布局|排版|排列|整理)/.test(request))return null;
 // Not a single bounded layout request if the user also asks to edit graph contents.
 if(/(?:并(?:且)?|同时|然后|再|顺便|之后|先).*(?:创建|新建|添加|删除|移除|修改|更新|替换|连接|断开|分组|解散|执行|生成)/.test(request)||
  /^(?:创建|新建|添加|删除|移除|修改|更新|替换|连接|断开|解散|生成)/.test(request))
  return null; const vertical=/(?:从上到下|自上而下|由上至下|纵向|竖向)/.test(request);
 const horizontal=/(?:从左到右|自左向右|由左至右|横向)/.test(request);
 if(vertical&&horizontal)return null;
 return {type:"layout_graph",nodeIds:[],direction:vertical?"vertical":"horizontal",gap:48,layerGap:140};
}

export function isImagePromptAnalysis(request){
 return /^请仔细观察引用图片的真实视觉内容，反推适合图像生成模型的提示词。请分别给出：画面主体与动作、场景与构图、镜头、光影色彩、材质与风格；完整英文正向提示词、中文版、可选负面提示词，以及无法从图像确定的信息。不要把猜测当成原始 Prompt、Seed 或 LoRA。(?:\s*【参考图片：[^】]+】)*$/.test(request.trim());
}
