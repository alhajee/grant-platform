'use client';
import { useRef, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { CommentCellArt } from '@/components/empty-art/comment-cell-art';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { CheckCheck } from 'lucide-react';
import type { PlanCommentThread } from '@/lib/plan-comments';
import { CommentThread, ScopeBadge, relativeTime } from './comment-thread';
import type { SheetComments } from './comments-context';
import type { WorkbookSheet } from './types';

/** Toolbar "Comments" toggle and the side panel listing this sheet's threads. */
export function CommentsPanel({ sheet, comments, onNavigate }: { sheet: WorkbookSheet; comments: SheetComments; onNavigate: (thread: PlanCommentThread) => void }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'open' | 'resolved'>('open');
  const [source, setSource] = useState<'all' | 'state' | 'ubec'>('all');
  const [expanded, setExpanded] = useState<number | null>(null);
  const pending = useRef<PlanCommentThread | null>(null);
  const viewer = comments.controller.scope;
  // The SUBEB workbook can mix its own threads with the ones UBEC shared; let reviewers pick either.
  const mixed = viewer === 'state' && comments.threads.some(t => t.scope !== 'state');
  // UBEC observations asked for before sending (row 156) count as UBEC comments here.
  const fromScope = (t: PlanCommentThread) => t.scope === 'observation' ? 'ubec' : t.scope;
  const inSource = comments.threads.filter(t => !mixed || source === 'all' || fromScope(t) === source);
  const openThreads = inSource.filter(t => !t.resolvedAt), resolved = inSource.filter(t => t.resolvedAt);
  const allOpen = comments.threads.filter(t => !t.resolvedAt).length;
  const shown = filter === 'open' ? openThreads : resolved;
  const count = (scope: 'state' | 'ubec') => comments.threads.filter(t => fromScope(t) === scope && (filter === 'open' ? !t.resolvedAt : t.resolvedAt)).length;
  const choose = (thread: PlanCommentThread) => {
    if (thread.orphaned) { setExpanded(expanded === thread.id ? null : thread.id); return; }
    pending.current = thread; setOpen(false);
  };
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger asChild><Button variant="outline" className="rounded-full wb-comments-toggle" aria-pressed={open} aria-label={`Comments, ${allOpen} open`}><MessageSquare data-icon="inline-start" />Comments{allOpen > 0 && <Badge className="wb-comments-count" aria-hidden="true">{allOpen}</Badge>}</Button></SheetTrigger>
    <SheetContent side="right" className="wb-comments-panel" onCloseAutoFocus={event => {
      const thread = pending.current; pending.current = null;
      if (thread) { event.preventDefault(); onNavigate(thread); }
    }}>
      <SheetHeader><SheetTitle>Comments</SheetTitle><SheetDescription>{sheet.label} sheet</SheetDescription></SheetHeader>
      <div className="wb-comments-filter">
        <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={value => { if (value) setFilter(value as 'open' | 'resolved'); }} aria-label="Show comments">
          <ToggleGroupItem value="open">Open · {openThreads.length}</ToggleGroupItem>
          <ToggleGroupItem value="resolved">Resolved · {resolved.length}</ToggleGroupItem>
        </ToggleGroup>
        {mixed && <ToggleGroup type="single" variant="outline" size="sm" className="wb-comments-sources" value={source} onValueChange={value => { if (value) setSource(value as typeof source); }} aria-label="Show comments from">
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="state">SUBEB · {count('state')}</ToggleGroupItem>
          <ToggleGroupItem value="ubec">UBEC · {count('ubec')}</ToggleGroupItem>
        </ToggleGroup>}
      </div>
      {filter === 'open' && <ResolveAll sheet={sheet} comments={comments} />}
      {!shown.length ? <EmptyComments resolved={filter === 'resolved'} source={mixed ? source : 'all'} canStart={filter === 'open' && comments.can.start} /> :
        <ul className="wb-comments-list">{shown.map(thread => <li key={thread.id} data-thread-id={thread.id}>
          <button type="button" className="wb-comments-item" data-ubec={(viewer === 'state' && thread.scope !== 'state') || undefined} aria-expanded={thread.orphaned ? expanded === thread.id : undefined} onClick={() => choose(thread)}>
            <span className="wb-comments-target"><ScopeBadge thread={thread} viewer={viewer} />{thread.targetLabel}{thread.orphaned && <Badge variant="outline">No longer in the plan</Badge>}</span>
            <span className="wb-comments-body">{thread.body}</span>
            <span className="wb-comments-meta">{thread.authorName} · {relativeTime(thread.createdAt)}{thread.replies.length > 0 && ` · ${thread.replies.length} ${thread.replies.length === 1 ? 'reply' : 'replies'}`}</span>
          </button>
          {thread.orphaned && expanded === thread.id && <div className="wb-comments-inline"><CommentThread controller={comments.controller} thread={thread} target={{ sheet: thread.sheet, rowRef: thread.rowRef, columnId: thread.columnId, threadId: thread.id }} label={thread.targetLabel} autoFocus={false} /></div>}
        </li>)}</ul>}
    </SheetContent>
  </Sheet>;
}

/** No threads for the chosen filter: a cell with an empty speech bubble, and how to start one when the viewer can. */
function EmptyComments({ resolved, source, canStart }: { resolved: boolean; source: 'all' | 'state' | 'ubec'; canStart: boolean }) {
  const from = source === 'ubec' ? 'UBEC ' : source === 'state' ? 'SUBEB ' : '';
  const caption = resolved ? `No resolved ${from}comments yet` : `No open ${from}comments`;
  return <div className="wb-comments-empty">
    <CommentCellArt label={caption} resolved={resolved} />
    <p>{caption}</p>
    {canStart && <p>Right-click a cell and choose Comment</p>}
  </div>;
}

/**
 * Client, 4 December 2026 (Katsina: about 400 comments to close one by one): resolve every open comment the viewer may
 * resolve (their own; an Oversight Director also their department's) on this sheet or the whole plan, after a confirmation.
 */
function ResolveAll({ sheet, comments }: { sheet: WorkbookSheet; comments: SheetComments }) {
  const [busy, setBusy] = useState(false);
  const { controller } = comments;
  const mine = (t: PlanCommentThread) => !t.resolvedAt && !!t.canResolve;
  const onSheet = comments.threads.filter(mine).length, onPlan = controller.threads.filter(mine).length;
  if (controller.scope !== 'ubec' || controller.readOnly || !onPlan) return null;
  const run = async (scope?: WorkbookSheet['key']) => { setBusy(true); await controller.resolveAll(scope as Parameters<typeof controller.resolveAll>[0]); setBusy(false); };
  return <AlertDialog>
    <AlertDialogTrigger asChild><Button variant="outline" size="sm" className="rounded-full wb-comments-resolve-all" disabled={busy}><CheckCheck data-icon="inline-start" />Resolve all your comments · {onPlan}</Button></AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Resolve your open comments?</AlertDialogTitle>
        <AlertDialogDescription>This closes the open comments you can resolve: {onSheet} on the {sheet.label} sheet, {onPlan} on the whole plan. You can reopen any of them later</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        {onSheet > 0 && onSheet < onPlan && <AlertDialogAction variant="outline" onClick={() => void run(sheet.key)}>This sheet · {onSheet}</AlertDialogAction>}
        <AlertDialogAction onClick={() => void run()}>Whole plan · {onPlan}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
