'use client';
import { useRef, useState } from 'react';
import { DownloadIcon, UploadIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { nairaFormat } from '@/lib/money-format';
import type { ItemUploadPreview, UploadItem } from '@/lib/procurement-upload';

type Preview = ItemUploadPreview & { rows: number };
interface PriceListUploadProps {
  /** The Procurement Director's items are approved at once; Data Entry's wait for approval. */
  approves: boolean;
  /** Reloads the price list after items are added. */
  onAdded: () => Promise<unknown>;
}

const endpoint = '/api/procurement/upload';
const count = new Intl.NumberFormat('en-NG');
const shown = 300;
const plural = (n: number, one: string, many = `${one}s`) => `${count.format(n)} ${n === 1 ? one : many}`;
const itemCells = (item: UploadItem) => [item.name, item.maker || '—', item.modelYear ?? '—', item.description, nairaFormat.format(item.unitPrice)];

/**
 * UBEC278: "Download template" and "Upload items" for the Procurement price list. The file is checked on the server and
 * shown here before anything is saved: the items to add, and the rows left out with the reason.
 */
export function PriceListUpload({ approves, onAdded }: PriceListUploadProps) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false), [adding, setAdding] = useState(false), [preview, setPreview] = useState<Preview | null>(null);

  async function read(file: File) {
    setReading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch(endpoint, { method: 'POST', body: form });
      const result = await response.json().catch(() => ({})) as Partial<Preview> & { error?: string };
      if (!response.ok || !result.toAdd) throw new Error(result.error || 'The price list could not be read');
      setPreview(result as Preview);
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'The price list could not be read'); }
    finally { setReading(false); if (input.current) input.current.value = ''; }
  }
  async function confirm() {
    if (!preview?.toAdd.length || adding) return;
    setAdding(true);
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', items: preview.toAdd.map(entry => entry.item) }) });
      const result = await response.json().catch(() => ({})) as { added?: number; skipped?: number; approved?: boolean; error?: string };
      if (!response.ok) throw new Error(result.error || 'The items could not be added');
      const added = result.added ?? 0;
      toast.success(result.approved ? `${plural(added, 'item')} added to the price list` : `${plural(added, 'item')} added. They wait for the Procurement Director’s approval`);
      if (result.skipped) toast.info(`${plural(result.skipped, 'item')} already on the price list ${result.skipped === 1 ? 'was' : 'were'} left out`);
      setPreview(null);
      await onAdded();
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'The items could not be added'); }
    finally { setAdding(false); }
  }

  return <>
    <Button asChild variant="outline" className="rounded-full"><a href={endpoint} download title="An Excel template with the columns Item, Maker, Year, Description and Amount"><DownloadIcon data-icon="inline-start" />Download template</a></Button>
    <Button type="button" variant="outline" className="rounded-full" disabled={reading} onClick={() => input.current?.click()}>{reading ? <Spinner data-icon="inline-start" /> : <UploadIcon data-icon="inline-start" />}Upload items</Button>
    <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" tabIndex={-1} aria-label="Upload the filled price list template" onChange={e => { const file = e.target.files?.[0]; if (file) void read(file); }} />
    <Dialog open={!!preview} onOpenChange={open => { if (!open && !adding) setPreview(null); }}>
      <DialogContent className="sm:max-w-4xl" showCloseButton={!adding}>
        <DialogHeader>
          <DialogTitle>Check the uploaded items</DialogTitle>
          <DialogDescription>{preview ? `${plural(preview.rows, 'row')} read. ${approves ? 'The items you add are approved at once' : 'The items you add wait for the Procurement Director’s approval'}` : ''}</DialogDescription>
        </DialogHeader>
        {preview && <UploadPreview preview={preview} />}
        <DialogFooter>
          <Button variant="ghost" disabled={adding} onClick={() => setPreview(null)}>Cancel</Button>
          <Button disabled={adding || !preview?.toAdd.length} onClick={() => void confirm()}>{adding && <Spinner data-icon="inline-start" />}{preview?.toAdd.length ? `Add ${plural(preview.toAdd.length, 'item')}` : 'Nothing to add'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

function UploadPreview({ preview }: { preview: Preview }) {
  const left = preview.invalid.length + preview.listed.length + preview.duplicates.length;
  return <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
    <div className="flex flex-wrap gap-2">
      <Badge>{plural(preview.toAdd.length, 'item')} to add</Badge>
      {preview.invalid.length > 0 && <Badge variant="warning">{count.format(preview.invalid.length)} to correct</Badge>}
      {preview.listed.length > 0 && <Badge variant="secondary">{count.format(preview.listed.length)} already on the price list</Badge>}
      {preview.duplicates.length > 0 && <Badge variant="outline">{count.format(preview.duplicates.length)} repeated</Badge>}
    </div>
    {left > 0 && <Alert variant="warning"><AlertTitle>{plural(left, 'row')} will not be added</AlertTitle><AlertDescription>Correct the rows below in the file and upload it again. The other items can be added now</AlertDescription></Alert>}
    {preview.invalid.length > 0 && <Section title="To correct" head={['Row', 'Item', 'Reason']} rows={preview.invalid.map(r => [r.row, r.name || '—', r.reason])} />}
    {preview.listed.length > 0 && <Section title="Already on the price list (same item, maker and year)" head={['Row', 'Item', 'Maker', 'Year', 'Description', 'Amount']} rows={preview.listed.map(r => [r.row, ...itemCells(r.item)])} />}
    {preview.duplicates.length > 0 && <Section title="Repeated in the file" head={['Row', 'Item', 'Maker', 'Year', 'First on row']} rows={preview.duplicates.map(r => [r.row, r.item.name, r.item.maker || '—', r.item.modelYear ?? '—', r.firstRow])} />}
    {preview.toAdd.length > 0 && <Section title="To add" head={['Row', 'Item', 'Maker', 'Year', 'Description', 'Amount']} rows={preview.toAdd.map(r => [r.row, ...itemCells(r.item)])} />}
  </div>;
}

function Section({ title, head, rows }: { title: string; head: string[]; rows: (string | number)[][] }) {
  return <section className="flex flex-col gap-1">
    <h3 className="text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">· {count.format(rows.length)}</span></h3>
    <Table><TableHeader><TableRow>{head.map(h => <TableHead key={h} className={h === 'Amount' ? 'text-right' : undefined}>{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{rows.slice(0, shown).map(row => <TableRow key={`${row[0]}`}>{row.map((cell, index) => <TableCell key={index} className={index === 0 ? 'tabular-nums text-muted-foreground' : head[index] === 'Amount' ? 'text-right tabular-nums' : head[index] === 'Description' || head[index] === 'Reason' ? 'min-w-48 max-w-sm whitespace-normal' : undefined}>{cell}</TableCell>)}</TableRow>)}</TableBody></Table>
    {rows.length > shown && <p className="text-xs text-muted-foreground">And {count.format(rows.length - shown)} more</p>}
  </section>;
}
