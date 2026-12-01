import { useState, useEffect, useRef } from 'react';
import {
  useListLeads,
  useTriggerOutreachFind,
  useTriggerOutreachSend,
  useGetOutreachRun,
  useUpdateLeadStatus,
} from '@workspace/api-client-react';
import {
  Users,
  Search,
  Send,
  Loader2,
  CheckCircle2,
  AlertCircle,
  XCircle,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

const STATUS_CONFIG: Record<string, { label: string; classes: string }> = {
  found: { label: 'Found', classes: 'bg-primary/10 text-primary' },
  emailed: { label: 'Emailed', classes: 'bg-emerald-500/10 text-emerald-500' },
  rejected: { label: 'Rejected', classes: 'bg-muted text-muted-foreground' },
};

const VERTICAL_LABELS: Record<string, string> = {
  business_lending: 'Business Lending',
  commercial_insurance: 'Commercial Insurance',
  b2b_saas: 'B2B SaaS',
  legal_services: 'Legal Services',
  accounting: 'Accounting',
  compliance_regtech: 'Compliance / Regtech',
  hr_recruitment_training: 'HR / Recruitment / Training',
  commercial_real_estate: 'Commercial Real Estate',
  logistics_supply_chain: 'Logistics / Supply Chain',
};

export default function Leads() {
  const { toast } = useToast();
  const { data: leads, isLoading, refetch: refetchLeads } = useListLeads();
  const updateLeadStatus = useUpdateLeadStatus();

  const triggerFind = useTriggerOutreachFind();
  const triggerSend = useTriggerOutreachSend();

  const [runId, setRunId] = useState<string | null>(null);
  const [findCount, setFindCount] = useState('10');
  const [withEmails, setWithEmails] = useState(false);
  const [findVertical, setFindVertical] = useState('');
  const [sendCap, setSendCap] = useState('');
  const [sendVertical, setSendVertical] = useState('');

  const { data: run } = useGetOutreachRun(runId ?? '', {
    query: {
      enabled: !!runId,
      refetchInterval: (q: any) => (q?.state?.data?.status === 'running' ? 4000 : false),
    },
  });

  // When the run finishes, pull the leads list so new/updated rows show up.
  const prevStatus = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prevStatus.current === 'running' && run?.status && run.status !== 'running') {
      refetchLeads();
    }
    prevStatus.current = run?.status;
  }, [run?.status, refetchLeads]);

  const handleFind = () => {
    const count = parseInt(findCount, 10);
    if (!count || count < 1) return;

    if (withEmails) {
      const ok = window.confirm(
        `This will use up to ${count} BetterContact credit${count === 1 ? '' : 's'} (one per lead with a verified work email). Continue?`,
      );
      if (!ok) return;
    }

    triggerFind.mutate(
      { data: { count, with_emails: withEmails, vertical: (findVertical || undefined) as any, confirm: withEmails } },
      {
        onSuccess: (res) => {
          setRunId(res.run_id);
          toast({ title: 'Finding leads', description: 'This can take a few minutes — status updates below.' });
        },
        onError: (err: any) => {
          toast({ title: 'Could not start find', description: err.message, variant: 'destructive' });
        },
      },
    );
  };

  const handleSend = () => {
    const ok = window.confirm('This will send real email from your configured mailbox. Continue?');
    if (!ok) return;

    const cap = sendCap ? parseInt(sendCap, 10) : undefined;
    triggerSend.mutate(
      { data: { cap, confirm: true, vertical: (sendVertical || undefined) as any } },
      {
        onSuccess: (res) => {
          setRunId(res.run_id);
          toast({ title: 'Sending outreach', description: 'This can take a while — status updates below.' });
        },
        onError: (err: any) => {
          toast({ title: 'Could not start send', description: err.message, variant: 'destructive' });
        },
      },
    );
  };

  const handleReject = (leadId: string) => {
    updateLeadStatus.mutate(
      { leadId, data: { status: 'rejected' } },
      { onSuccess: () => refetchLeads() },
    );
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Leads</h1>
        <p className="text-muted-foreground mt-1">
          Find B2B leads matching your product/ICP description and reach out from your own mailbox, via OpenOutreach.
        </p>
      </div>

      {/* Find leads */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm p-6 space-y-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Search className="w-4 h-4 text-primary" />
            Find Leads
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Free unless "verified email" is checked — that spends one BetterContact credit per lead.
            Picking an industry constrains discovery to it and tags every lead found this way — no guessing later.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <input
            type="number"
            min={1}
            max={100}
            value={findCount}
            onChange={(e) => setFindCount(e.target.value)}
            className="flex h-10 w-24 rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <select
            value={findVertical}
            onChange={(e) => setFindVertical(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="">Any industry</option>
            {Object.entries(VERTICAL_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={withEmails} onChange={(e) => setWithEmails(e.target.checked)} className="h-4 w-4" />
            Include verified work emails (1 credit/lead)
          </label>
          <button
            onClick={handleFind}
            disabled={triggerFind.isPending}
            className="h-10 px-5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            {triggerFind.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Find
          </button>
        </div>
      </div>

      {/* Send outreach */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm p-6 space-y-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Send className="w-4 h-4 text-primary" />
            Send Outreach
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Sends real email from the mailbox configured in Settings. Always asks for confirmation.
            Picking a vertical adds its cached market-stat blurb to the pitch for this send only.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <input
            type="number"
            min={1}
            value={sendCap}
            onChange={(e) => setSendCap(e.target.value)}
            placeholder="No cap"
            className="flex h-10 w-32 rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <select
            value={sendVertical}
            onChange={(e) => setSendVertical(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <option value="">No vertical stat blurb</option>
            {Object.entries(VERTICAL_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <button
            onClick={handleSend}
            disabled={triggerSend.isPending}
            className="h-10 px-5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            {triggerSend.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Send
          </button>
        </div>

        {run && (
          <div className="mt-1 border-t border-border pt-3">
            {run.status === 'running' ? (
              <div className="flex items-center gap-2 text-sm">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span className="font-medium">{run.kind === 'find' ? 'Finding leads' : 'Sending outreach'}</span>
                <span className="text-muted-foreground">running…</span>
              </div>
            ) : run.status === 'succeeded' ? (
              <div className="flex items-center gap-2 text-sm">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span className="font-medium">
                  {run.kind === 'find' ? `Found ${run.leads_found} lead${run.leads_found === 1 ? '' : 's'}` : 'Send finished'}
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-2 text-sm text-destructive">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <span className="font-medium">Run failed</span>
                  {run.log && <pre className="mt-1 text-xs text-muted-foreground whitespace-pre-wrap max-h-32 overflow-auto">{run.log.slice(-1000)}</pre>}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Leads list */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-muted-foreground animate-pulse">Loading leads…</div>
        ) : !leads || leads.length === 0 ? (
          <div className="p-16 text-center text-muted-foreground flex flex-col items-center">
            <Users className="w-12 h-12 mb-4 opacity-20" />
            <h3 className="text-lg font-medium text-foreground mb-1">No Leads Yet</h3>
            <p>Run "Find Leads" above to get started.</p>
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-6 py-4 font-medium border-b border-border">Email</th>
                <th className="px-6 py-4 font-medium border-b border-border">Name</th>
                <th className="px-6 py-4 font-medium border-b border-border">Company</th>
                <th className="px-6 py-4 font-medium border-b border-border">Title</th>
                <th className="px-6 py-4 font-medium border-b border-border">Vertical</th>
                <th className="px-6 py-4 font-medium border-b border-border">Status</th>
                <th className="px-6 py-4 font-medium border-b border-border text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {leads.map((lead) => {
                const sc = STATUS_CONFIG[lead.status] ?? STATUS_CONFIG.found;
                return (
                  <tr key={lead.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-6 py-4 font-medium text-foreground">
                      {lead.email ? (
                        <div className="flex items-center gap-2">
                          <span>{lead.email}</span>
                          {lead.has_verified_email ? (
                            <span title="SMTP-verified" className="text-emerald-500"><CheckCircle2 className="w-3.5 h-3.5" /></span>
                          ) : (
                            <span title="Pattern guess, unverified" className="text-amber-500"><AlertCircle className="w-3.5 h-3.5" /></span>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted-foreground italic">No email found yet</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">{[lead.first_name, lead.last_name].filter(Boolean).join(' ') || lead.full_name || '—'}</td>
                    <td className="px-6 py-4 text-muted-foreground">{lead.company || '—'}</td>
                    <td className="px-6 py-4 text-muted-foreground">{lead.title || '—'}</td>
                    <td className="px-6 py-4 text-muted-foreground text-xs">{lead.vertical ? (VERTICAL_LABELS[lead.vertical] ?? lead.vertical) : '—'}</td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-1 rounded-full font-medium text-xs ${sc.classes}`}>
                        {sc.label}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      {lead.status === 'found' && (
                        <button
                          onClick={() => handleReject(lead.id)}
                          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-destructive transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
