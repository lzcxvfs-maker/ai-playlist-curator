import type {Message, PlanStep, Job} from './api';

export type Receipt = Pick<PlanStep, 'receipt'|'job_id'|'saved_id'|'applied_preset'>;

// Read the actual browser receipt, including after a job replaces the reply text.
export function presetReuse(steps:PlanStep[]) {
  const edits = ['adjust_axes','update_criteria','set_references','reset_axes','calibrate_axes','set_cutoff'];
  let adjusted = false;
  for (const step of [...steps].reverse()) {
    if (step.status !== 'completed') continue;
    if (edits.includes(step.action_type)) adjusted = true;
    const preset = step.applied_preset;
    if (!preset || typeof preset.name !== 'string' || !preset.name.trim() ||
        (preset.summary !== undefined && typeof preset.summary !== 'string')) continue;
    if ((step.action_type === 'load_standard' && preset.kind === 'recipe') ||
        (step.action_type === 'control_ui' && preset.kind === 'theme')) {
      return {...preset, adjusted};
    }
  }
  return undefined;
}

// Steps survive reloads. Only the component that performed an operation can
// turn a pending instruction into a receipt. Never replay the model's prediction.
export function withReceipts(message:Message, steps:PlanStep[]):Message {
  const failed=steps.find(s=>s.status==='failed');
  const waiting=steps.some(s=>s.status==='awaiting_confirmation');
  const submitted=steps.find(s=>s.status==='running'&&s.job_id);
  const results=steps.filter(s=>s.status==='completed'&&s.receipt&&s.receipt!=='已完成');
  const clauses:string[]=[];
  if(failed){
    if(results.length)clauses.push(results.at(-1)!.receipt!);
    clauses.push(failed.receipt||`「${failed.label}」未完成`);
  }else if(steps.some(s=>s.status==='paused'))clauses.push('已暂停，之前完成的调整仍保留');
  else if(steps.some(s=>s.status==='cancelled'))clauses.push('已停止剩余步骤，之前完成的调整仍保留');
  else if(steps.some(s=>s.status==='pending'||(s.status==='running'&&!s.job_id)))clauses.push('正在处理…');
  else {
    const analysis=results.find(s=>s.action_type==='start_analysis');
    const last=results.at(-1);
    if(analysis&&analysis!==last)clauses.push(analysis.receipt!);
    if(last&&(!submitted||last.saved_id))clauses.push(last.receipt!);
    if(waiting&&message.confirmation_card?.kind==='publish_playlist')clauses.push('请核对并授权，尚未发布到网易云');
    if(!last&&!submitted&&!waiting)clauses.push('已完成');
  }
  if(submitted)clauses.push('分析任务已提交，正在等待结果');
  const body=clauses.map(s=>s.replace(/[。]+$/,'')).join('。');
  const content=body ? body+(/[。？！…]$/.test(body)?'':'。') : message.content;
  return {...message,plan_steps:steps,content};
}

export function stepReceipt(message:Message,index:number,status:PlanStep['status'],info:Receipt={}):Message {
  const steps=message.plan_steps?.map((s,i)=>i===index?{...s,status,receipt:undefined,...info}:s);
  return steps?withReceipts(message,steps):message;
}

export function finishAnalysis(message:Message,job:Job,included?:number):Message {
  const steps=message.plan_steps;
  const index=steps?.findIndex(s=>s.action_type==='start_analysis'&&s.job_id===job.id&&s.status==='running')??-1;
  if(index<0)return message;
  const errors=job.errors?.length||0;
  if(job.status==='completed'){
    const receipt=included===undefined?'分析已结束，最新结果还未读取':
      `分析完成，入选 ${included} 首`+(errors?`，${errors} 首未能分析`:'');
    return stepReceipt(message,index,'completed',{receipt});
  }
  if(!['failed','cancelled','interrupted','outdated'].includes(job.status))return message;
  return stepReceipt(message,index,'failed',{receipt:job.status==='cancelled'?'已停止本次分析':'本次分析未完成，之前的结果已保留'});
}

export function restoreSteps(message:Message,activeJobId?:string):Message {
  const steps=message.plan_steps;
  if(!steps)return message;
  const abandoned=(s:PlanStep)=>['pending','running','paused'].includes(s.status)&&!(s.job_id&&s.job_id===activeJobId);
  if(!steps.some(abandoned))return message;
  return withReceipts(message,steps.map(s=>abandoned(s)?{...s,status:'cancelled'}:s));
}
