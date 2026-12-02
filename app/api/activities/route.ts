import { readPlatformRules } from '@/lib/platform-rules-db';
import { canViewComponent } from '@/lib/subeb-access';
import { resolvePriceItem } from '@/lib/procurement-db';
import { notSentYetMessage, readStageVisibility } from '@/lib/stage-visibility';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getWorkspaceState } from '@/lib/workspace-state';
import { resolveActionPlan } from '@/lib/plan-workspace';
import { getPostgres } from '@/lib/postgres';
import { cachedSchoolList } from '@/lib/school-cache';
import { mutatePlan } from '@/lib/plan-mutations';
import { mayEditPillar, readPillarReviews, statePlanOpen } from '@/lib/pillar-review';
import { setsBudgetSplits } from '@/lib/budget-pairs';
import { activityLineSchema, activityWorkstreams, capActivities, hasDistribution, activityShareCaps, activityShareGroups, isRetiredStrategy } from '@/lib/activity-plans';
import { activityBudgetProblem, isCapped } from '@/lib/activity-budget';
import { hasNoAllocation, noAllocationDetail } from '@/lib/unfunded-components';
import type { SplitSide } from '@/lib/budget-pairs';
import { isSplitMode } from '@/lib/funding-policy';
import { budgetMinor, sbmcBudgetProblem } from '@/lib/sbmc-budget';
import { compulsoryActivities, lineSchoolActivities, maxLineSchools, needsFrequency } from '@/lib/activity-extras';
import { isDistributedLine } from '@/lib/distribution-lists';
import { requiredFirstProblem } from '@/lib/component-readiness';
import { readLineExtras, saveLineSchools } from '@/lib/activity-line-extras';
import { infrastructurePoolProblem } from '@/lib/infrastructure-pool';
import { readPoolState } from '@/lib/infrastructure-pool-db';
import { readComponentDocumentsRequired } from '@/lib/component-documents-setting';
import { resolveLineQuarters } from '@/lib/line-quarters';
import { readPlanQuarterSetup } from '@/lib/line-quarters-db';
import { resolveSavedLineDates } from '@/lib/line-dates-db';
import { clientKeySchema } from '@/lib/save-request';
import { choosesUpFront } from '@/lib/activity-selection';
import { crossOriginResponse, isSameRequestOrigin } from '@/lib/request-origin';
const error=(message:string,status=400)=>NextResponse.json({error:message},{status});
class LineSchoolsError extends Error {}
class AllocationError extends Error {}
export async function GET(req:NextRequest){
 try{
  const user=await getWorkspaceState(req); if(!user)return error('Sign in to continue',401);
  const plan=await resolveActionPlan(req,user.stateCode); if(!plan)return error('Plan not found',404);
  const parsed=z.enum(activityWorkstreams).safeParse(req.nextUrl.searchParams.get('workstream')); if(!parsed.success)return error('Choose a component');
  const db=getPostgres(), workstream=parsed.data;
  if(!canViewComponent(user,workstream))return error('This component belongs to another department',403);
  if(!(await readStageVisibility(db,user,plan.id)).includes(workstream))return error(notSentYetMessage,403);
  const lines=(await db.query('SELECT id,code,workstream,activity,custom_activity AS "customActivity",description,rationale,implementation_approach AS "implementationApproach",quantity,unit_cost::float8 AS "unitCost",strategy,target_group AS "targetGroup",location,equipment,textbook_classes AS "textbookClasses",textbook_subject AS "textbookSubject",equipment_category AS "equipmentCategory",equipment_type AS "equipmentType",subscription_types AS "subscriptionTypes",website_type AS "websiteType",item,census_type AS "censusType",frequency,beneficiary,price_item_id AS "priceItemId",training_provider AS "trainingProvider",target_participants AS "targetParticipants",school_levels AS "schoolLevels",training_days AS "trainingDays",venue_type AS "venueType",quarters,start_date::text AS "startDate",due_date::text AS "dueDate",client_key AS "clientKey" FROM activity_plan_lines WHERE plan_id=$1 AND workstream=$2 ORDER BY activity,id',[plan.id,workstream])).rows;
  // Quality Assurance, ICT and Teacher Development lines carry their chosen schools and documents (migrations 038, 040).
  const extras=await readLineExtras(db,plan.id,workstream);
  // UBEC161/163: on the items bought for schools, the schools are the distribution allocation (`allocations`, by school
  // id), saved on their own (entity 'allocation'), not with the line.
  const withExtras=lines.map(line=>{const schools=extras.schools.get(line.id)??[];const quantities=Object.fromEntries(schools.filter(s=>s.quantity).map(s=>[String(s.id),s.quantity]));
   return isDistributedLine(workstream,line.activity)?{...line,schools,schoolIds:[],schoolQuantities:{},allocations:quantities,documents:extras.documents.get(line.id)??[]}:{...line,schools,schoolIds:schools.map(s=>s.id),schoolQuantities:quantities,documents:extras.documents.get(line.id)??[]};});
  const schoolFields='s.id,s.name,s.lga,s.level,s.location,s.school_code AS code,(s.enrolment_male+s.enrolment_female)::int AS enrolment';
  const listed=hasDistribution(workstream);
  const schools=listed||lineSchoolActivities[workstream]?await cachedSchoolList(user.stateCode,'activities-v2',async()=>(await db.query(`SELECT ${schoolFields} FROM schools s WHERE s.state_code=$1 ORDER BY s.name`,[user.stateCode])).rows):[];
  const distribution=listed?(await db.query(`SELECT ${schoolFields},s.enrolment_by_class AS "enrolmentByClass" FROM tlm_distribution d JOIN schools s ON s.id=d.school_id WHERE d.plan_id=$1 AND d.workstream=$3 AND s.state_code=$2 ORDER BY s.name`,[plan.id,user.stateCode,workstream])).rows:[];
  const documents=workstream==='monitoring'||workstream==='ict'?(await db.query("SELECT id,name,size FROM component_documents WHERE plan_id=$1 AND component=$2 AND removed_at IS NULL ORDER BY created_at,id",[plan.id,workstream])).rows:[];
  // Schools with any Infrastructure package in this plan (New Construction, Whole School, Furniture): listed first and suggested for distribution.
  const renovated=listed?(await db.query<{id:number}>("SELECT DISTINCT p.school_id AS id FROM infrastructure_packages p JOIN schools s ON s.id=p.school_id WHERE p.plan_id=$1 AND s.state_code=$2",[plan.id,user.stateCode])).rows.map(r=>r.id):[];
  // ICT and Teacher Development share one envelope: each editor also sees what the other side's lines propose.
  const sharedPartner=workstream==='ict'?'teachers':workstream==='teachers'?'ict':null;
  // TLM shares the infrastructure pool with Infrastructure's school packages (split or shared, by the platform mode), so its editor sees their total too.
  const partnerProposed=sharedPartner?(await db.query<{total:string}>('SELECT COALESCE(SUM(quantity*unit_cost),0)::text AS total FROM activity_plan_lines WHERE plan_id=$1 AND workstream=$2',[plan.id,sharedPartner])).rows[0].total
   :workstream==='tlm'?(await db.query<{total:string}>('SELECT COALESCE(SUM(total_cost),0)::text AS total FROM infrastructure_packages WHERE plan_id=$1',[plan.id])).rows[0].total:null;
  return NextResponse.json({plan,lines:withExtras,schools,distribution,renovated,documents,partnerProposed,documentsRequired:await readComponentDocumentsRequired(db),rules:await readPlatformRules(db),canEdit:mayEditPillar(user.role,user.departments ?? user.department,workstream,plan.status,await readPillarReviews(db,plan.id)),canSplit:setsBudgetSplits(user)&&statePlanOpen(plan.status)},{headers:{'Cache-Control':'no-store'}});
 }catch(cause){console.error(cause);return error('Unable to load this component',503);}
}
export async function POST(req:NextRequest){
  if (!isSameRequestOrigin(req)) return crossOriginResponse();
 try{
  const user=await getWorkspaceState(req); if(!user)return error('Sign in to continue',401);
  const plan=await resolveActionPlan(req,user.stateCode); if(!plan)return error('Plan not found',404);
  const body=await req.json().catch(()=>null);
  const parsed=z.object({workstream:z.enum(activityWorkstreams),entity:z.enum(['line','school','allocation']),action:z.enum(['create','update','delete']),id:z.number().int().positive().optional(),schoolId:z.number().int().positive().optional(),schoolIds:z.array(z.number().int().positive()).max(10000).optional(),clientKey:clientKeySchema}).safeParse(body);
  if(!parsed.success)return error('Invalid action');
  const {workstream,entity,action,id,clientKey}=parsed.data;
  if(action!=='create'&&!id&&!(entity==='school'&&action==='delete'&&parsed.data.schoolIds?.length))return error('Select an entry');
  return await mutatePlan(user,plan,workstream,async db=>{
   if(entity==='allocation'){
    // UBEC161/163: replace one item's schools and their quantities (only schools on the distribution list; at most its quantity).
    const input=z.object({allocations:z.record(z.string().regex(/^[1-9]\d{0,9}$/),z.number().int().min(1,'Give each school at least 1 item').max(1000000)).refine(a=>Object.keys(a).length<=maxLineSchools,'Too many schools')}).safeParse(body);
    if(!input.success)return error(input.error.issues[0].message);
    if(action!=='update'||!id)return error('Choose the item to allocate');
    const line=(await db.query<{activity:number;quantity:number;description:string}>('SELECT activity,quantity,description FROM activity_plan_lines WHERE id=$1 AND plan_id=$2 AND workstream=$3 FOR UPDATE',[id,plan.id,workstream])).rows[0];
    if(!line)return error('Entry not found',404);
    if(!isDistributedLine(workstream,line.activity))return error('This item is not shared out across the distribution list');
    const ids=Object.keys(input.data.allocations).map(Number), shared=Object.values(input.data.allocations).reduce((sum,q)=>sum+q,0);
    if(shared>line.quantity)return error(`Share at most ${line.quantity.toLocaleString('en-NG')} items: ${shared.toLocaleString('en-NG')} allocated`);
    const listedIds=new Set((await db.query<{school_id:number}>('SELECT school_id FROM tlm_distribution WHERE plan_id=$1 AND workstream=$2 AND school_id=ANY($3::int[])',[plan.id,workstream,ids])).rows.map(r=>r.school_id));
    if(ids.some(sid=>!listedIds.has(sid)))return error('Add the school to the distribution list before giving it items',409);
    await db.query('DELETE FROM activity_line_schools WHERE line_id=$1',[id]);
    if(ids.length)await db.query('INSERT INTO activity_line_schools(line_id,school_id,quantity) SELECT $1,s.id,s.q FROM unnest($2::int[],$3::int[]) AS s(id,q)',[id,ids,ids.map(sid=>input.data.allocations[String(sid)])]);
    return NextResponse.json({ok:true,allocated:shared});
   }
   if(entity==='school'){
    if(!hasDistribution(workstream)||action==='update')return error('Invalid distribution action');
    // Lines send their own schoolIds (Quality Assurance/ICT line schools), so only a nonempty list means a bulk add here.
    const many=parsed.data.schoolIds;
    if(many?.length){
     const ids=[...new Set(many)];
     // UBEC216: several schools taken off the list at once, with the items allocated to them.
     if(action==='delete'){
      const removed=(await db.query('DELETE FROM tlm_distribution WHERE plan_id=$1 AND workstream=$2 AND school_id=ANY($3::int[])',[plan.id,workstream,ids])).rowCount??0;
      await db.query('DELETE FROM activity_line_schools ls USING activity_plan_lines l WHERE l.id=ls.line_id AND l.plan_id=$1 AND l.workstream=$2 AND ls.school_id=ANY($3::int[])',[plan.id,workstream,ids]);
      return NextResponse.json({ok:true,removed});
     }
     if(action!=='create')return error('Invalid distribution action');
     const found=(await db.query('SELECT count(*)::int AS n FROM schools WHERE id=ANY($1::int[]) AND state_code=$2',[ids,user.stateCode])).rows[0].n;
     if(found!==ids.length)return error('One or more schools were not found in your state',404);
     const added=(await db.query('INSERT INTO tlm_distribution(plan_id,workstream,school_id) SELECT $1,$3,unnest($2::int[]) ON CONFLICT DO NOTHING',[plan.id,ids,workstream])).rowCount??0;
     return NextResponse.json({ok:true,added,skipped:ids.length-added});
    }
    const schoolId=action==='delete'?id:parsed.data.schoolId;
    if(!schoolId||!Number.isSafeInteger(schoolId))return error('Select a school');
    if(!(await db.query('SELECT id FROM schools WHERE id=$1 AND state_code=$2',[schoolId,user.stateCode])).rowCount)return error('School not found in your state',404);
    if(action==='delete'){
     await db.query('DELETE FROM tlm_distribution WHERE plan_id=$1 AND workstream=$3 AND school_id=$2',[plan.id,schoolId,workstream]);
     // A school taken off the list loses the items allocated to it (UBEC161/163).
     await db.query('DELETE FROM activity_line_schools ls USING activity_plan_lines l WHERE l.id=ls.line_id AND l.plan_id=$1 AND l.workstream=$2 AND ls.school_id=$3',[plan.id,workstream,schoolId]);
    }
    // Adding a school that is already listed is a no-op (a retried add after a dropped connection must not fail).
    else {const added=(await db.query('INSERT INTO tlm_distribution(plan_id,workstream,school_id) VALUES($1,$3,$2) ON CONFLICT DO NOTHING',[plan.id,schoolId,workstream])).rowCount??0;return NextResponse.json({ok:true,added,skipped:1-added});}
   }else{
    // A create repeated with the same client key (the first reply was lost) returns the line already saved, without
    // inserting again or re-checking the caps against a total that already includes it (migration 058).
    if(action==='create'&&clientKey){
     const prior=(await db.query<{id:number;workstream:string}>('SELECT id,workstream FROM activity_plan_lines WHERE plan_id=$1 AND client_key=$2',[plan.id,clientKey])).rows[0];
     if(prior)return prior.workstream===workstream?NextResponse.json({ok:true,id:prior.id,replayed:true}):error('This request key was already used for another component',409);
    }
    if(action!=='create'&&!(await db.query('SELECT id FROM activity_plan_lines WHERE id=$1 AND plan_id=$2 AND workstream=$3',[id,plan.id,workstream])).rowCount)return error('Entry not found',404);
    if(action==='delete'){await db.query('UPDATE activity_line_documents SET removed_at=COALESCE(removed_at,NOW()) WHERE line_id=$1 AND plan_id=$2',[id,plan.id]);await db.query('DELETE FROM activity_plan_lines WHERE id=$1 AND plan_id=$2',[id,plan.id]);}
    else{
     const line=activityLineSchema.safeParse(body); if(!line.success)return error(line.error.issues[0].message);
     if(line.data.workstream!==workstream)return error('Invalid action');
     // Timeline: within the plan's quarters, read under the plan lock; a client that sends none gets the plan's (migration 050).
     const timeline=resolveLineQuarters(line.data.quarters,await readPlanQuarterSetup(db,plan.id)); if(timeline.problem)return error(timeline.problem);
     // Expected start and due dates: inside the timeline in the implementation year (migration 059).
     const dated=await resolveSavedLineDates(db,'activity_plan_lines',plan.id,action==='update'?id!:null,line.data,timeline.quarters); if(dated.problem)return error(dated.problem);
     // Retired strategies stay on the lines that have them but cannot be chosen again.
     if(isRetiredStrategy(line.data.strategy)&&(action!=='update'||(await db.query('SELECT strategy FROM activity_plan_lines WHERE id=$1 AND plan_id=$2',[id,plan.id])).rows[0]?.strategy!==line.data.strategy))return error('Choose a listed implementation strategy');
     // Procurement price list (migration 074): a picked item sets the price; the setting may require one on items to buy.
     const priced=await resolvePriceItem(db,{stateCode:user.stateCode,workstream,activity:line.data.activity,priceItemId:line.data.priceItemId,unitCost:line.data.unitCost,lineId:action==='update'?id!:null});
     if('problem' in priced)return error(priced.problem,priced.status);
     const v=line.data, values=[v.activity,v.customActivity,v.description,v.quantity,v.unitCost.toFixed(4),v.strategy,v.targetGroup,v.location,v.equipment,v.rationale,v.implementationApproach,v.textbookClasses,v.textbookSubject,v.equipmentType,v.subscriptionTypes,v.websiteType,v.trainingProvider,v.targetParticipants,v.schoolLevels,v.trainingDays,v.venueType,timeline.quarters,dated.dates.startDate,dated.dates.dueDate,v.equipmentCategory,v.item,v.censusType];
     if(workstream==='sbmc') {
      const existing=(await db.query("SELECT COALESCE(SUM(quantity*unit_cost),0)::text AS total FROM activity_plan_lines WHERE plan_id=$1 AND workstream='sbmc' AND ($2::bigint IS NULL OR id<>$2)",[plan.id,action==='update'?id:null])).rows[0].total;
      const problem=sbmcBudgetProblem(budgetMinor(existing)+budgetMinor(v.unitCost.toFixed(4))*BigInt(v.quantity),plan);
      if(problem)return error(problem);
     }
     // UBEC239: a split side given ₦0 takes no items until the BEAP Chair changes the split (plain message, not a cap overrun).
     if(action==='create'&&hasNoAllocation(workstream==='tlm'?(await readPoolState(db,plan.id)).plan:plan,workstream))return error(noAllocationDetail(workstream as SplitSide),409);
     // TLM and Infrastructure share one pool (the plan row is locked by mutatePlan, so funding and the split are re-read here).
     // Split mode: TLM lines stay within TLM's part (action_plans.tlm_allocation) and wait until the split is set.
     // Shared-pool mode: Infrastructure's packages count too. Either way, a change that does not raise the line's cost is always allowed.
     if(workstream==='tlm') {
      const cost=budgetMinor(v.unitCost.toFixed(4))*BigInt(v.quantity);
      const before=action==='update'?budgetMinor((await db.query<{total:string}>('SELECT (quantity*unit_cost)::text AS total FROM activity_plan_lines WHERE id=$1',[id])).rows[0].total):null;
      if(before===null||cost>before){
       const pool=await readPoolState(db,plan.id,action==='update'?{component:'tlm',id:id!}:undefined);
       const problem=isSplitMode(pool.plan)?activityBudgetProblem('tlm',[{activity:v.activity,minor:pool.proposed.tlm+cost}],pool.plan,{pending:true}):infrastructurePoolProblem(pool.plan,{...pool.proposed,tlm:pool.proposed.tlm+cost});
       if(problem)return error(problem,409);
      }
     }
     // Required activities first (ICT, Planning; QA keeps per-activity shares): optional items wait until each compulsory activity has one.
     if(compulsoryActivities[workstream]?.length){
      const siblings=(await db.query<{activity:number}>('SELECT activity FROM activity_plan_lines WHERE plan_id=$1 AND workstream=$2 AND ($3::bigint IS NULL OR id<>$3)',[plan.id,workstream,action==='update'?id:null])).rows;
      const previousActivity=action==='update'?(await db.query<{activity:number}>('SELECT activity FROM activity_plan_lines WHERE id=$1',[id])).rows[0]?.activity:undefined;
      const problem=requiredFirstProblem(workstream,siblings,v.activity,previousActivity,plan);
      if(problem)return error(problem,409);
     }
     // Caps: only the cap of this item's activity (plus the envelope) is checked, and a change that does not raise what
     // that cap covers is always allowed, so a plan already over a share can still be brought back down.
     const before=action==='update'?(await db.query<{activity:number;total:string}>('SELECT activity,(quantity*unit_cost)::text AS total FROM activity_plan_lines WHERE id=$1',[id])).rows[0]:undefined;
     const lowering=!!before&&capActivities(workstream,v.activity).includes(before.activity)&&budgetMinor(v.unitCost.toFixed(4))*BigInt(v.quantity)<=budgetMinor(before.total);
     if((isCapped(workstream)||activityShareCaps[workstream]||activityShareGroups[workstream])&&!lowering) {
      const others=(await db.query<{activity:number;total:string}>('SELECT activity,SUM(quantity*unit_cost)::text AS total FROM activity_plan_lines WHERE plan_id=$1 AND workstream=$2 AND ($3::bigint IS NULL OR id<>$3) GROUP BY activity',[plan.id,workstream,action==='update'?id:null])).rows;
      // Quality Assurance: the activities chosen up front (migration 061), re-read under the plan lock.
      const current=choosesUpFront(workstream)?{...plan,qualityActivities:(await db.query<{q:number[]|null}>('SELECT quality_activities AS q FROM action_plans WHERE id=$1',[plan.id])).rows[0].q}:plan;
      const problem=activityBudgetProblem(workstream,[...others.map(r=>({activity:r.activity,minor:budgetMinor(r.total)})),{activity:v.activity,minor:budgetMinor(v.unitCost.toFixed(4))*BigInt(v.quantity)}],current,{pending:true,only:v.activity});
      if(problem)return error(problem);
     }
     const lineId=action==='create'
      ?(await db.query<{id:number}>('INSERT INTO activity_plan_lines(activity,custom_activity,description,quantity,unit_cost,strategy,target_group,location,equipment,rationale,implementation_approach,textbook_classes,textbook_subject,equipment_type,subscription_types,website_type,training_provider,target_participants,school_levels,training_days,venue_type,quarters,start_date,due_date,equipment_category,item,census_type,plan_id,workstream,client_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30) RETURNING id',[...values,plan.id,workstream,clientKey??null])).rows[0].id
      :(await db.query('UPDATE activity_plan_lines SET activity=$1,custom_activity=$2,description=$3,quantity=$4,unit_cost=$5,strategy=$6,target_group=$7,location=$8,equipment=$9,rationale=$10,implementation_approach=$11,textbook_classes=$12,textbook_subject=$13,equipment_type=$14,subscription_types=$15,website_type=$16,training_provider=$17,target_participants=$18,school_levels=$19,training_days=$20,venue_type=$21,quarters=$22,start_date=$23,due_date=$24,equipment_category=$25,item=$26,census_type=$27,updated_at=NOW() WHERE id=$28 AND plan_id=$29',[...values,id,plan.id]),id!);
     await db.query('UPDATE activity_plan_lines SET price_item_id=$1,frequency=$2,beneficiary=$3 WHERE id=$4',[priced.priceItemId,needsFrequency(workstream,v.activity)?v.frequency??1:null,v.beneficiary||null,lineId]);
     // Items shared out across the distribution list keep their allocation (saved on its own, UBEC161/163); other lines'
     // schools must be in the plan's state, and a failure here rolls back the whole save.
     if(isDistributedLine(workstream,v.activity)){
      const allocated=(await db.query<{n:number}>('SELECT COALESCE(SUM(quantity),0)::int AS n FROM activity_line_schools WHERE line_id=$1',[lineId])).rows[0].n;
      if(allocated>v.quantity)throw new AllocationError(`${allocated.toLocaleString('en-NG')} of this item's items are allocated to schools. Take some back on the Distribution list before lowering the quantity to ${v.quantity.toLocaleString('en-NG')}`);
     }else if(!(await saveLineSchools(db,lineId,v.schoolIds,user.stateCode,v.schoolQuantities)))throw new LineSchoolsError();
     return NextResponse.json({ok:true,id:lineId});
    }
   }
   return NextResponse.json({ok:true});
  });
 }catch(cause){if(cause instanceof AllocationError)return error(cause.message,409);if(cause instanceof LineSchoolsError)return error('One or more schools were not found in your state',404);console.error(cause);return error('Unable to save this change',503);}
}
