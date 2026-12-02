import { canViewComponent } from '@/lib/subeb-access';
import { notSentYetMessage, readStageVisibility } from '@/lib/stage-visibility';
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { planFields, resolveActionPlan } from "@/lib/plan-workspace";
import type { ActionPlan } from "@/lib/action-plans";
import { mutatePlan } from "@/lib/plan-mutations";
import { readPillarReviews, mayEditPillar } from '@/lib/pillar-review';
import { getPostgres } from "@/lib/postgres";
import { cachedSchoolList } from '@/lib/school-cache';
import { getWorkspaceState, sqlText } from "@/lib/workspace-state";
import { debateNotSet, pheTrainingActivity, sportsAllocationSchema, sportsAllocationSetSchema, sportsBudgetProblem, sportsCapProblem, sportsCatalogError, sportsEnvelopeMinor, sportsLineMinor, sportsLineSchema } from "@/lib/sports";
import { toMinor } from "@/lib/funding-policy";
import { formatMinor } from "@/lib/money-format";
import { componentEnvelope } from "@/lib/funding-policy";
import { resolveLineQuarters } from "@/lib/line-quarters";
import { readPlanQuarterSetup } from "@/lib/line-quarters-db";
import { resolveSavedLineDates } from "@/lib/line-dates-db";
import { clientKeySchema } from "@/lib/save-request";
import { resolveSportsPriceItem } from "@/lib/procurement-db";
import type { SportsAllocationSet } from "@/lib/sports";
import type { Client } from "pg";
import { crossOriginResponse, isSameRequestOrigin } from '@/lib/request-origin';

const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const commandSchema = z.object({ entity: z.enum(["budget", "allocation", "debate"]), action: z.enum(["create", "update", "delete", "set"]), id: z.number().int().positive().optional(), clientKey: clientKeySchema });

export async function GET(request: NextRequest) {
  try {
    const workspace = await getWorkspaceState(request);
    if (!workspace) return error("Sign in to view your sports plan", 401);
    if (!canViewComponent(workspace, 'sports')) return error("This component belongs to another department", 403);
    const plan = await resolveActionPlan(request, workspace.stateCode);
    if (!plan) return error("Action plan not found", 404);
    const state = sqlText(workspace.stateCode);
    const db = getPostgres();
    if (!(await readStageVisibility(db, workspace, plan.id)).includes('sports')) return error(notSentYetMessage, 403);
    // UBEC74: the schools of the PHE officer training (migration 079).
    const trainingSchools = (await db.query(`SELECT s.id, s.name, s.lga, s.level, s.location FROM tlm_distribution d JOIN schools s ON s.id = d.school_id WHERE d.plan_id = $1 AND d.workstream = 'phe' ORDER BY s.name`, [plan.id])).rows;
    // UBEC249: the beneficiary schools list (migration 100) the equipment items are shared across.
    const beneficiarySchools = (await db.query(`SELECT s.id, s.name, s.lga, s.level, s.location, s.school_code AS code, (s.enrolment_male + s.enrolment_female)::int AS enrolment FROM tlm_distribution d JOIN schools s ON s.id = d.school_id WHERE d.plan_id = $1 AND d.workstream = 'sports' AND s.state_code = $2 ORDER BY s.name`, [plan.id, workspace.stateCode])).rows;
    const [lines, allocations, schools] = await Promise.all([
      db.query(`SELECT id, code, section, activity_type AS "activityType", description, target_group AS "targetGroup", strategy, quantity, unit_cost::float8 AS "unitCost", quarters, start_date::text AS "startDate", due_date::text AS "dueDate", client_key AS "clientKey", price_item_id AS "priceItemId"
        FROM sports_budget_lines WHERE state_code = ${state} AND plan_id = ${plan.id} ORDER BY id`),
      db.query(`SELECT a.id, a.line_id AS "lineId", a.school_id AS "schoolId", a.quantity, a.longitude, a.latitude, a.client_key AS "clientKey",
        s.name, s.lga, s.level, s.location FROM sports_allocations a
        JOIN sports_budget_lines b ON b.id = a.line_id JOIN schools s ON s.id = a.school_id
        WHERE b.state_code = ${state} AND b.plan_id = ${plan.id} AND s.state_code = ${state} ORDER BY s.name, a.id`),
      cachedSchoolList(workspace.stateCode, 'sports-v2', async () => (await db.query(`SELECT id, name, lga, level, location, school_code AS code FROM schools WHERE state_code = ${state} ORDER BY name`)).rows),
    ]);
    return NextResponse.json({ plan, envelope: componentEnvelope(plan, "sports"), canEdit: mayEditPillar(workspace.role,workspace.departments ?? workspace.department,'sports',plan.status,await readPillarReviews(db,plan.id)), lines: lines.rows, allocations: allocations.rows, trainingSchools, beneficiarySchools, schools }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    console.error("Unable to load sports plan", cause);
    return error("Your sports plan could not be loaded. Please try again.", 503);
  }
}

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) return crossOriginResponse();
  try {
    const workspace = await getWorkspaceState(request);
    if (!workspace) return error("Sign in to update your sports plan", 401);
    const plan = await resolveActionPlan(request, workspace.stateCode);
    if (!plan) return error("Action plan not found", 404);
    const body = await request.json().catch(() => null);
    const command = commandSchema.safeParse(body);
    if (!command.success) return error("Choose a valid sports plan action");
    const { entity, action, id, clientKey } = command.data;
    // UBEC167: the part of the Sports allocation set aside for Debate (₦0 allowed), asked before any Sports items.
    if (entity === "debate") {
      const amount = z.object({ amount: z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/, "Enter the Debate amount in naira (₦0 if none)") }).safeParse(body);
      if (action !== "update" || !amount.success) return error(amount.success ? "Choose a valid sports plan action" : amount.error.issues[0].message);
      return await mutatePlan(workspace, plan, "sports", async (db) => {
        await db.query(`SELECT pg_advisory_xact_lock(hashtext(${sqlText(`sports:${workspace.stateCode}`)}))`);
        const current = (await db.query<ActionPlan>(`SELECT ${planFields} FROM action_plans WHERE id = $1`, [plan.id])).rows[0];
        const envelope = sportsEnvelopeMinor(current), debate = toMinor(amount.data.amount);
        if (envelope == null) return error("Set the plan's funding before sharing the Sports allocation", 409);
        if (debate > envelope) return error(`The Debate amount can be at most the Sports allocation (${formatMinor(envelope)})`, 400);
        const lines = (await db.query(`SELECT section, activity_type AS "activityType", quantity, unit_cost::text AS unit_cost FROM sports_budget_lines WHERE plan_id = $1`, [plan.id])).rows.map((line) => ({ section: line.section, minor: sportsLineMinor(line), activityType: line.activityType }));
        const debateUsed = lines.filter((line) => line.section === "debate").reduce((sum, line) => sum + line.minor, BigInt(0));
        if (debate < debateUsed) return error(`Debate items already come to ${formatMinor(debateUsed)}. Reduce them first, or set at least that amount`, 409);
        // The other sections share the rest, so a bigger Debate amount must still leave each of them room for its items.
        const problem = sportsCapProblem(lines, envelope, undefined, undefined, debate);
        if (problem) return error(`With ${formatMinor(debate)} for Debate: ${problem}`, 409);
        await db.query("UPDATE action_plans SET debate_allocation = $1 WHERE id = $2", [amount.data.amount, plan.id]);
        return NextResponse.json({ debateAllocation: Number(amount.data.amount).toFixed(2) });
      });
    }
    // UBEC249: several items for several schools in one save (the Items for schools dialog and the per-school form).
    if (action === "set") {
      if (entity !== "allocation") return error("Choose a valid sports plan action");
      const parsed = sportsAllocationSetSchema.safeParse(body);
      if (!parsed.success) return error(parsed.error.issues[0].message);
      return await mutatePlan(workspace, plan, "sports", (db) => setAllocations(db, workspace.stateCode, plan.id, parsed.data.allocations));
    }
    if (action === "create" && id !== undefined) return error("A new line cannot specify an existing ID.");
    if (action !== "create" && !id) return error("Choose the line to update");
    const state = sqlText(workspace.stateCode);

    return await mutatePlan(workspace, plan, "sports", async (db) => {
      // All quantity checks and writes share a state-level lock. Concurrent
      // allocation requests cannot exceed the equipment procurement quantity.
      await db.query(`SELECT pg_advisory_xact_lock(hashtext(${sqlText(`sports:${workspace.stateCode}`)}))`);
      // A create repeated with the same client key (the first reply was lost) returns the row already saved, without
      // inserting again or re-checking the caps against a total that already includes it (migration 058).
      if (action === "create" && clientKey) {
        const replay = entity === "budget"
          ? (await db.query<{ id: number; code: string }>("SELECT id, code FROM sports_budget_lines WHERE plan_id = $1 AND client_key = $2", [plan.id, clientKey])).rows[0]
          : (await db.query<{ id: number }>("SELECT a.id FROM sports_allocations a JOIN sports_budget_lines b ON b.id = a.line_id WHERE b.plan_id = $1 AND a.client_key = $2", [plan.id, clientKey])).rows[0];
        if (replay) return NextResponse.json({ ...replay, replayed: true });
      }
      if (entity === "budget") {
        const existing = id ? (await db.query(`SELECT section, activity_type, quantity, unit_cost::text AS unit_cost FROM sports_budget_lines WHERE id = ${id} AND state_code = ${state} AND plan_id = ${plan.id} FOR UPDATE`)).rows[0] : null;
        if (action !== "create" && !existing) return error("Budget line not found", 404);
        const allocated = id ? Number((await db.query(`SELECT COALESCE(SUM(quantity), 0)::int AS quantity FROM sports_allocations WHERE line_id = ${id}`)).rows[0].quantity) : 0;
        if (action === "delete") {
          if (allocated) return error("Remove this item's school allocations before deleting it.", 409);
          await db.query(`DELETE FROM sports_budget_lines WHERE id = ${id} AND state_code = ${state}`);
          return NextResponse.json({ ok: true });
        }
        const parsed = sportsLineSchema.safeParse(body);
        if (!parsed.success) return error(parsed.error.issues[0].message);
        const line = parsed.data;
        if (allocated && (line.section !== existing?.section || line.activityType !== existing?.activity_type)) return error("Remove this item's school allocations before changing its sport or section.", 409);
        // Catalogue rules (max 3 procurement sports, listed sub-activities). A legacy line
        // keeps its saved sport/sub-activity when it is edited without changing it.
        const unchanged = existing && existing.section === line.section && existing.activity_type === line.activityType;
        const others = (await db.query(`SELECT id, section, activity_type AS "activityType", quantity, unit_cost::text AS unit_cost FROM sports_budget_lines WHERE state_code = ${state} AND plan_id = ${plan.id}`)).rows;
        const rule = sportsCatalogError(line, others, id);
        if (rule && !(unchanged && rule.field === "activityType")) return error(rule.message, rule.field === "activityType" && line.section === "equipment" ? 409 : 400);
        // The sports envelope, each section's share of it and each competition sub-activity's share of its
        // section are caps. A change that raises the cost of its section or sub-activity is refused while it
        // would pass any of them; lowering is always allowed, so plans that are already over can be brought back down.
        // The Debate amount is read under the plan lock, so a change made meanwhile is respected (UBEC167).
        const fresh = (await db.query<ActionPlan>(`SELECT ${planFields} FROM action_plans WHERE id = $1`, [plan.id])).rows[0];
        if (line.section === "debate" && fresh.debateAllocation == null) return error(debateNotSet, 409);
        const cost = sportsLineMinor(line), before = existing && existing.section === line.section && existing.activity_type === line.activityType ? sportsLineMinor(existing) : BigInt(0);
        if (cost > before) {
          const lines = [...others.filter((other) => other.id !== id).map((other) => ({ section: other.section, minor: sportsLineMinor(other), activityType: other.activityType })), { section: line.section, minor: cost, activityType: line.activityType }];
          const problem = sportsBudgetProblem(lines, fresh, line.section, line.activityType);
          if (problem) return error(problem, 409);
        }
        if (line.quantity < allocated) return error(`${allocated} items are already allocated to schools. Reduce those allocations first.`, 409);
        // UBEC244: an item bought may come from the Procurement price list, at its list price (a saved line keeps its price).
        const priced = await resolveSportsPriceItem(db, { stateCode: workspace.stateCode, section: line.section, activityType: line.activityType, priceItemId: line.priceItemId, unitCost: line.unitCost, lineId: action === "create" ? null : id ?? null });
        if ("problem" in priced) return error(priced.problem, priced.status);
        const priceItem = priced.priceItemId ?? "NULL";
        // Timeline: within the plan's quarters, read under the plan lock; none sent = the plan's quarters (migration 050).
        const timeline = resolveLineQuarters(line.quarters, await readPlanQuarterSetup(db, plan.id));
        if (timeline.problem) return error(timeline.problem);
        // Expected start and due dates: inside the timeline in the implementation year (migration 059).
        const dated = await resolveSavedLineDates(db, "sports_budget_lines", plan.id, action === "create" ? null : id ?? null, line, timeline.quarters);
        if (dated.problem) return error(dated.problem);
        const quarters = `ARRAY[${timeline.quarters.map(Number).join(",")}]::smallint[]`;
        const sqlDate = (value: string | null) => (value ? `${sqlText(value)}::date` : "NULL");
        const startDate = sqlDate(dated.dates.startDate), dueDate = sqlDate(dated.dates.dueDate);
        const values = `${sqlText(line.section)}, ${sqlText(line.activityType)}, ${sqlText(line.description)}, ${sqlText(line.targetGroup)}, ${line.quantity}, ${line.unitCost.toFixed(4)}, ${quarters}, ${startDate}, ${dueDate}`;
        // UBEC233 (migration 091): the code (UBEC/SUBEB/SPORT/001/2026) is numbered per plan by the BEFORE INSERT trigger.
        const result = action === "create"
          ? await db.query(`INSERT INTO sports_budget_lines (plan_id, state_code, section, activity_type, description, target_group, quantity, unit_cost, quarters, start_date, due_date, client_key, price_item_id, strategy)
              VALUES (${plan.id}, ${state}, ${values}, ${clientKey ? sqlText(clientKey) : "NULL"}::uuid, ${priceItem}, ${sqlText(line.strategy ?? "")}) RETURNING id, code`)
          : await db.query(`UPDATE sports_budget_lines SET section = ${sqlText(line.section)}, activity_type = ${sqlText(line.activityType)},
              description = ${sqlText(line.description)}, target_group = ${sqlText(line.targetGroup)}, quantity = ${line.quantity}, unit_cost = ${line.unitCost.toFixed(4)}, quarters = ${quarters}, start_date = ${startDate}, due_date = ${dueDate}, price_item_id = ${priceItem},${line.strategy === undefined ? "" : ` strategy = ${sqlText(line.strategy)},`} updated_at = NOW()
              WHERE id = ${id} AND state_code = ${state} RETURNING id, code`);
        return NextResponse.json(result.rows[0], { status: action === "create" ? 201 : 200 });
      }

      if (action !== "create") {
        const existing = await db.query(`SELECT a.id FROM sports_allocations a JOIN sports_budget_lines b ON b.id = a.line_id
          JOIN schools s ON s.id = a.school_id WHERE a.id = ${id} AND b.state_code = ${state} AND b.plan_id = ${plan.id} AND s.state_code = ${state}`);
        if (!existing.rowCount) return error("School allocation not found", 404);
      }
      if (action === "delete") {
        await db.query(`DELETE FROM sports_allocations WHERE id = ${id}`);
        return NextResponse.json({ ok: true });
      }
      const parsed = sportsAllocationSchema.safeParse(body);
      if (!parsed.success) return error(parsed.error.issues[0].message);
      const allocation = parsed.data;
      const equipment = (await db.query(`SELECT b.quantity FROM sports_budget_lines b JOIN schools s ON s.state_code = b.state_code
        WHERE b.id = ${allocation.lineId} AND b.plan_id = ${plan.id} AND b.section = 'equipment' AND lower(b.activity_type) <> lower(${sqlText(pheTrainingActivity)}) AND b.state_code = ${state} AND s.id = ${allocation.schoolId}`)).rows[0];
      if (!equipment) return error("Choose a school and an equipment item from your state plan");
      const duplicate = await db.query(`SELECT id FROM sports_allocations WHERE school_id = ${allocation.schoolId} AND line_id = ${allocation.lineId}${action === "update" ? ` AND id <> ${id}` : ""}`);
      if (duplicate.rowCount) return error("This school already has an allocation for this item. Edit that allocation instead.", 409);
      const allocated = Number((await db.query(`SELECT COALESCE(SUM(quantity), 0)::int AS quantity FROM sports_allocations WHERE line_id = ${allocation.lineId}${action === "update" ? ` AND id <> ${id}` : ""}`)).rows[0].quantity);
      if (allocation.quantity + allocated > equipment.quantity) return error(`Only ${equipment.quantity - allocated} items remain available to allocate`, 409);
      const result = action === "create"
        ? await db.query(`INSERT INTO sports_allocations (line_id, school_id, quantity, longitude, latitude, client_key)
            VALUES (${allocation.lineId}, ${allocation.schoolId}, ${allocation.quantity}, ${sqlText(allocation.longitude)}, ${sqlText(allocation.latitude)}, ${clientKey ? sqlText(clientKey) : "NULL"}::uuid) RETURNING id`)
        : await db.query(`UPDATE sports_allocations SET line_id = ${allocation.lineId}, school_id = ${allocation.schoolId}, quantity = ${allocation.quantity},
            longitude = ${sqlText(allocation.longitude)}, latitude = ${sqlText(allocation.latitude)}, updated_at = NOW() WHERE id = ${id} RETURNING id`);
      await listBeneficiaries(db, plan.id, [allocation.schoolId]);
      return NextResponse.json(result.rows[0], { status: action === "create" ? 201 : 200 });
    });
  } catch (cause) {
    console.error("Unable to update sports plan", cause);
    return error("Could not save that change. Please try again.", 503);
  }
}

/**
 * UBEC249: sets each (item, school) quantity in one transaction, under the same state lock as the single allocation saves.
 * Only the plan's equipment items (not PHE training) and the state's schools; 0 removes the school's item. Each item's
 * allocations, the ones not named here included, may come to at most its quantity. Setting the same figures again changes
 * nothing, so a retried save after a dropped connection is safe without a client key.
 */
async function setAllocations(db: Client, stateCode: string, planId: number, rows: SportsAllocationSet) {
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`sports:${stateCode}`]);
  const lineIds = [...new Set(rows.map((row) => row.lineId))], schoolIds = [...new Set(rows.map((row) => row.schoolId))];
  const lines = (await db.query<{ id: number; quantity: number; description: string }>(`SELECT id, quantity, description FROM sports_budget_lines
    WHERE plan_id = $1 AND state_code = $2 AND section = 'equipment' AND lower(activity_type) <> lower($3) AND id = ANY($4::int[]) FOR UPDATE`, [planId, stateCode, pheTrainingActivity, lineIds])).rows;
  if (lines.length !== lineIds.length) return error("Choose equipment items from your state plan");
  const schools = (await db.query(`SELECT id FROM schools WHERE state_code = $1 AND id = ANY($2::int[])`, [stateCode, schoolIds])).rows;
  if (schools.length !== schoolIds.length) return error("Choose schools from your state's school list");
  const wanted = new Map(rows.map((row) => [`${row.lineId}:${row.schoolId}`, row.quantity]));
  const existing = (await db.query<{ line_id: number; school_id: number; quantity: number }>("SELECT line_id, school_id, quantity FROM sports_allocations WHERE line_id = ANY($1::int[])", [lineIds])).rows;
  for (const line of lines) {
    const kept = existing.filter((row) => row.line_id === line.id && !wanted.has(`${row.line_id}:${row.school_id}`)).reduce((sum, row) => sum + row.quantity, 0);
    const total = kept + rows.filter((row) => row.lineId === line.id).reduce((sum, row) => sum + row.quantity, 0);
    if (total > line.quantity) return error(`“${line.description}” has ${line.quantity.toLocaleString("en-NG")} items, but this would give schools ${total.toLocaleString("en-NG")}. Reduce the quantities`, 409);
  }
  let saved = 0, removed = 0;
  for (const row of rows) {
    if (row.quantity === 0) removed += (await db.query("DELETE FROM sports_allocations WHERE line_id = $1 AND school_id = $2", [row.lineId, row.schoolId])).rowCount ?? 0;
    else {
      await db.query(`INSERT INTO sports_allocations (line_id, school_id, quantity) VALUES ($1, $2, $3)
        ON CONFLICT (school_id, line_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = NOW() WHERE sports_allocations.quantity <> EXCLUDED.quantity`, [row.lineId, row.schoolId, row.quantity]);
      saved += 1;
    }
  }
  await listBeneficiaries(db, planId, rows.filter((row) => row.quantity > 0).map((row) => row.schoolId));
  return NextResponse.json({ ok: true, saved, removed });
}

/** UBEC249: a school given equipment joins the beneficiary schools list (migration 100), if it is not on it already. */
async function listBeneficiaries(db: Client, planId: number, schoolIds: number[]) {
  const ids = [...new Set(schoolIds)];
  if (ids.length) await db.query("INSERT INTO tlm_distribution(plan_id, workstream, school_id) SELECT $1, 'sports', unnest($2::int[]) ON CONFLICT DO NOTHING", [planId, ids]);
}
