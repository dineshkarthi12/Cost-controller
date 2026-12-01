import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, Dialog, Field, Textarea } from '../ui';

export type BulkAction = 'approve' | 'return' | 'reject';
interface BulkResult {
  done: number;
  skipped: number;
  results: Array<{ id: string | null; title: string; ok: boolean; reason?: string }>;
}
const VERB: Record<BulkAction, string> = { approve: 'Approve', return: 'Return for correction', reject: 'Reject' };

/**
 * Approve, return or reject several documents at once. Each one is checked on its own (limits, separation of
 * duties, match check), so the result lists what was done and what was left, with the reason.
 */
export function BulkDecisionDialog({ action, count, payload, onClose }: { action: BulkAction | null; count: number; payload: { ids?: string[]; entities?: Array<{ docType: string; entityId: string }> }; onClose: (changed: boolean) => void }) {
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const [result, setResult] = useState<BulkResult | null>(null);
  const run = useMutation({
    mutationFn: () => api.post<BulkResult>('/approvals/bulk', { action, comment: comment.trim() || undefined, ...payload }),
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      void qc.invalidateQueries({ queryKey: ['p'] });
    },
  });
  const close = () => {
    const changed = !!result?.done;
    setComment('');
    setResult(null);
    run.reset();
    onClose(changed);
  };
  if (!action) return null;
  const needsComment = action !== 'approve';
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={result ? 'Done' : `${VERB[action]}: ${count} selected`}
      description={result ? undefined : 'Each document is checked on its own: approval limits, your own submissions and purchase match checks still apply. Anything that needs its own reason is left for its page.'}
      footer={
        result ? (
          <Button onClick={close}>Close</Button>
        ) : (
          <>
            <Button variant="outline" onClick={close}>Cancel</Button>
            <Button variant={action === 'reject' ? 'danger' : action === 'approve' ? 'success' : 'primary'} loading={run.isPending} disabled={needsComment && !comment.trim()} onClick={() => run.mutate()}>
              {VERB[action]}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3 text-sm">
          <p className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><CheckCircle2 className="h-4 w-4" /><span>Done:</span><b>{result.done}</b></span>
            {result.skipped > 0 && <span className="inline-flex items-center gap-1 font-medium text-amber-800"><XCircle className="h-4 w-4" /><span>Not done:</span><b>{result.skipped}</b></span>}
          </p>
          <ul className="max-h-72 divide-y divide-line overflow-auto rounded-lg border border-line">
            {result.results.map((r, i) => (
              <li key={r.id ?? i} className="flex items-start gap-2 px-3 py-2">
                {r.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />}
                <span className="min-w-0">
                  <span className="block font-medium">{r.title}</span>
                  {r.reason && <span className="block text-xs text-muted">{r.reason}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <Field label={needsComment ? 'Comment (required)' : 'Comment (optional)'}>
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Comment for all selected" placeholder={needsComment ? 'What needs to change' : 'Shown on every document'} />
          </Field>
          {run.error && <p className="mt-2 text-sm text-red-600">{(run.error as Error).message}</p>}
        </>
      )}
    </Dialog>
  );
}
