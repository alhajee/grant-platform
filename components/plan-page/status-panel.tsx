'use client';

import { ArrowRightIcon, LandmarkIcon, MessageSquareIcon } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ReviewPath } from './review-path';
import { reviewEventAnchor, timeAgo } from '@/lib/notifications';
import type { ReviewEvent } from '@/lib/plan-review';
import type { PillarReview } from '@/lib/pillar-review';
import type { PlanHolders } from '@/lib/plan-holders';
import type { ImplementedPillar } from '@/lib/beap-pillars';
import { componentName } from '@/lib/ubec-flow';

type Stage = 'entry' | 'director' | 'beap' | 'chairman' | 'ubec';
const stages: { id: Stage; label: string }[] = [
  { id: 'entry', label: 'With Data Entry' }, { id: 'director', label: 'With Director' }, { id: 'beap', label: 'With BEAP Chair' },
  { id: 'chairman', label: 'With Executive Chairman' }, { id: 'ubec', label: 'With UBEC' },
];
const stageOf = (status: string): Stage => status === 'director_review' ? 'director' : status === 'beap_review' ? 'beap' : status === 'chairman_ready' ? 'chairman' : 'entry';
const names = (list: readonly string[] | undefined) => list?.length ? list.join(', ') : 'Nobody assigned yet';

export type StatusPanelProps = {
  /** The change request the plan is waiting on, if any. */
  feedback?: ReviewEvent;
  events: ReviewEvent[];
  scopeLabel: (scope: string) => string;
  /** Where the plan is at UBEC ("With the UBEC BEAP Chair" …), while it is there */
  ubecStage?: string | null;
  /** UBEC276: each component's stage and who holds it, like UBEC's Review pipeline. */
  reviews?: readonly PillarReview[];
  holders?: PlanHolders;
  /** Components with no allocation (never held up). */
  unfunded?: readonly string[];
};

/**
 * Beside the funding summary: what the plan is waiting on (the latest change request) and, since UBEC276 (bug sheet 24,
 * client transcript 2 December 2026), where each component is now and who holds it: Data Entry, Director, BEAP Chair,
 * Executive Chairman or UBEC, each stage with its count, like UBEC's Review pipeline. The steps taken are in the Review
 * history.
 */
export function StatusPanel({ feedback, events, scopeLabel, ubecStage, reviews = [], holders, unfunded = [] }: StatusPanelProps) {
  const shown = reviews.filter(review => !unfunded.includes(review.pillar));
  const at = (stage: Stage) => shown.filter(review => (ubecStage ? 'ubec' : stageOf(review.status)) === stage);
  const holderOf = (stage: Stage, pillar: ImplementedPillar) => {
    const people = holders?.components[pillar];
    if (stage === 'entry') return names(people?.dataEntry);
    if (stage === 'director') return names(people?.director);
    if (stage === 'beap') return holders?.beapChair ?? 'BEAP Chair';
    if (stage === 'chairman') return holders?.executiveChairman ?? 'Executive Chairman';
    return ubecStage ?? 'UBEC';
  };
  return <Card className="plan-status-panel">
    <CardHeader><CardTitle><h2>Where the plan is</h2></CardTitle></CardHeader>
    <CardContent>
      {ubecStage && <div className="status-ubec"><span className="status-feedback-title"><LandmarkIcon aria-hidden="true" />{ubecStage}</span><small>Sent to UBEC by the Executive Chairman</small></div>}
      {feedback && <a className="status-feedback" href={reviewEventAnchor(feedback.id)}>
        <span className="status-feedback-title"><MessageSquareIcon aria-hidden="true" />Changes requested · {scopeLabel(feedback.scope)}</span>
        {feedback.comment && <span className="status-feedback-note">{feedback.comment}</span>}
        <small>{feedback.actorName} · <time dateTime={feedback.createdAt}>{timeAgo(feedback.createdAt)}</time></small>
      </a>}
      {shown.length > 0 ? <ol className="status-pipeline" aria-label="Where each component is">
        {stages.map(stage => { const here = at(stage.id); return <li key={stage.id} data-active={here.length > 0 || undefined}>
          <div className="status-pipeline-head"><span>{stage.label}</span><b>{here.length}</b></div>
          {here.length > 0 && <ul>{here.map(review => <li key={review.pillar}>
            <span className="status-pipeline-component">{componentName(review.pillar)}{review.status === 'changes_requested' && !ubecStage && <em> · Changes requested</em>}</span>
            <small>{holderOf(stage.id, review.pillar)}</small>
          </li>)}</ul>}
        </li>; })}
      </ol> : !feedback && !ubecStage && <div className="status-empty"><ReviewPath /></div>}
      {events.length > 0 && <a className="status-history-link" href="#review-history">Full review history<ArrowRightIcon aria-hidden="true" /></a>}
    </CardContent>
  </Card>;
}
