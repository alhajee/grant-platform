'use client';
import './budget-split-dialog.css';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Slider } from '@/components/ui/slider';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { CurrencyInput } from '@/components/currency-input';
import { componentPalette } from '@/components/dashboard/component-budgets';
import { fromMinor, isSplitMode, toMinor, type EnvelopePlan } from '@/lib/funding-policy';
import { budgetPairs, sideNames, type BudgetPair } from '@/lib/budget-pairs';
import { nairaFormat } from '@/lib/money-format';
import { MINOR_PER_KOBO, MONEY_SCALE, minorToNaira } from '@/lib/money';

/** The amounts the BEAP Chair gives the stored sides (ICT, TLM) when creating a plan; the partner keeps the rest. */
export type SplitDraft = { ict: string; tlm: string };
const valid = (value: string) => /^\d{1,13}(\.\d{1,2})?$/.test(value);
// A side's share to one decimal, rounded half up (UBEC290: integer division alone cut 39.99…% down to 39.9%).
const pct = (part: bigint, whole: bigint) => whole > BigInt(0) ? Number((part * BigInt(2000) + whole) / (BigInt(2) * whole)) / 10 : 0;

/** An even split of each shared budget, as a starting point. */
export function evenSplits(plan: EnvelopePlan): SplitDraft {
  const half = (pair: BudgetPair) => { const shared = budgetPairs[pair].envelope(plan); return shared == null ? '' : fromMinor(toMinor(shared) / (MONEY_SCALE * BigInt(2)) * MONEY_SCALE); };
  return { ict: half('teachers-ict'), tlm: half('infrastructure-tlm') };
}

/**
 * The plan's budget splits, set by the BEAP Chair in the create-plan dialog (client, 26 October 2026): Teacher Development
 * & ICT always, Infrastructure & TLM in split mode. A slider, an amount and a percentage for each side (UBEC156); the
 * server re-checks every rule.
 */
export function PlanSplitsField({ plan, value, onChange, error, disabled }: { plan: EnvelopePlan; value: SplitDraft; onChange: (next: SplitDraft) => void; error?: string; disabled?: boolean }) {
  const pairs: BudgetPair[] = isSplitMode(plan) ? ['infrastructure-tlm', 'teachers-ict'] : ['teachers-ict'];
  return <div className="flex flex-col gap-3">
    {pairs.map(id => {
      const pair = budgetPairs[id], side = pair.stored as 'ict' | 'tlm', shared = pair.envelope(plan);
      const sharedK = shared == null ? BigInt(0) : toMinor(shared), amount = valid(value[side]) ? toMinor(value[side]) : BigInt(0);
      const keeperK = sharedK > amount ? sharedK - amount : BigInt(0);
      const step = Math.max(1, Math.floor(Math.min(100000, minorToNaira(sharedK) * 0.005)));
      // A typed percentage of the shared budget, to the kobo (splits are stored to the kobo): the keeper's share or the stored side's.
      const setPercent = (which: 'keeper' | 'stored', typed: string) => { const p = Math.min(100, Math.max(0, Number(typed))); if (!Number.isFinite(p)) return; const part = BigInt(Math.round(Number(sharedK / MINOR_PER_KOBO) * p / 100)) * MINOR_PER_KOBO; onChange({ ...value, [side]: fromMinor(which === 'stored' ? part : sharedK - part) }); };
      return <Field key={id} className="gap-2 rounded-lg border p-3">
        <FieldLabel htmlFor={`split-${side}`}>{pair.label}</FieldLabel>
        {shared == null || sharedK === BigInt(0) ? <FieldDescription>Enter the state counterpart fund first</FieldDescription> : <>
          <FieldDescription>Shared budget {nairaFormat.format(Number(shared))}. {sideNames[pair.keeper]} keeps what {sideNames[side]} does not use</FieldDescription>
          <div className="budget-split-bar" aria-hidden="true" style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden' }}>
            <span style={{ flex: `${Number(keeperK)} 0 0`, background: componentPalette[pair.keeper].fill }} />
            <span style={{ flex: `${Number(amount)} 0 0`, background: componentPalette[side].fill }} />
          </div>
          {/* The thumb sits on the boundary: left of it is the keeper's part, right of it the stored side's. */}
          <Slider aria-label={`${sideNames[pair.keeper]} amount`} min={0} max={minorToNaira(sharedK)} step={step} value={[minorToNaira(keeperK)]} disabled={disabled}
            onValueChange={([naira]) => { const keep = BigInt(Math.round(naira * 100)) * MINOR_PER_KOBO; onChange({ ...value, [side]: fromMinor(sharedK > keep ? sharedK - keep : BigInt(0)) }); }} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">{sideNames[pair.keeper]}</span><strong>{nairaFormat.format(minorToNaira(keeperK))}</strong>
              <SplitPercentInput id={`split-${pair.keeper}-pct`} name={sideNames[pair.keeper]} value={pct(keeperK, sharedK)} disabled={disabled} onCommit={typed => setPercent('keeper', typed)} /></div>
            <div className="flex flex-col gap-1"><CurrencyInput id={`split-${side}`} aria-label={`${sideNames[side]} amount (₦)`} value={value[side]} maxIntegerDigits={13} disabled={disabled} onValueChange={next => onChange({ ...value, [side]: next })} />
              <span className="text-xs text-muted-foreground">{sideNames[side]}</span>
              <SplitPercentInput id={`split-${side}-pct`} name={sideNames[side]} value={Math.round((100 - pct(keeperK, sharedK)) * 10) / 10} disabled={disabled} onCommit={typed => setPercent('stored', typed)} /></div>
          </div>
          {/* UBEC239: either side may take the whole shared budget; the other is then left out of the plan. */}
          <div className="flex flex-wrap items-center gap-2" aria-label={`Quick ${pair.label} splits`}>
            {([[pair.keeper, BigInt(0)], [side, sharedK]] as const).map(([to, stored]) => <Button key={to} type="button" size="sm" variant="outline" className="rounded-full" disabled={disabled || amount === stored} onClick={() => onChange({ ...value, [side]: fromMinor(stored) })}>All to {sideNames[to]}</Button>)}
          </div>
          {(amount === BigInt(0) || keeperK === BigInt(0)) && <FieldDescription>{sideNames[amount === BigInt(0) ? side : pair.keeper]} gets nothing, so it is left out of the plan: no items, no review and nothing to send</FieldDescription>}
        </>}
      </Field>;
    })}
    {error && <FieldError>{error}</FieldError>}
  </div>;
}

/** A side's share as a typed percentage; applied on Enter or when the box is left, so typing is not interrupted. */
function SplitPercentInput({ id, name, value, disabled, onCommit }: { id: string; name: string; value: number; disabled?: boolean; onCommit: (typed: string) => void }) {
  return <InputGroup className="h-8 w-28">
    <InputGroupInput key={value} id={id} aria-label={`${name} share (%)`} inputMode="decimal" defaultValue={String(value)} disabled={disabled}
      onBlur={e => { if (e.target.value !== String(value)) onCommit(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onCommit(e.currentTarget.value); } }} />
    <InputGroupAddon align="inline-end">%</InputGroupAddon>
  </InputGroup>;
}
