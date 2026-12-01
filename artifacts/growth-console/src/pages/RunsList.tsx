import { useState, useEffect, useRef } from 'react';
import { useListRuns, useRunGarmentIntel, useGetGarmentIntelStatus } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { format, formatDistanceToNow } from 'date-fns';
import {
  Database,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Minus,
  Play,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Activity,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export default function RunsList() {
  const { data: runs, isLoading, refetch } = useListRuns();
  const { toast } = useToast();
  const runIntel = useRunGarmentIntel();
  const [keywordInput, setKeywordInput] = useState('');

  const { data: wf } = useGetGarmentIntelStatus({
    query: {
      refetchInterval: (q: any) => (q?.state?.data?.status === 'running' ? 4000 : 20000),
    },
  });
  // When the workflow finishes, pull the runs list so the new run shows up.
  const prevStatus = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prevStatus.current === 'running' && wf?.status && wf.status !== 'running') {
      refetch();
    }
    prevStatus.current = wf?.status;
  }, [wf?.status, refetch]);

  const parsedKeywords = [
    ...new Set(
      keywordInput
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const keywordError =
    parsedKeywords.length === 0
      ? null
      : parsedKeywords.length > 5
        ? `Max 5 keywords (you have ${parsedKeywords.length})`
        : null;

  const handleRun = () => {
    if (parsedKeywords.length === 0 || keywordError) return;
    runIntel.mutate(
      { data: { keywords: parsedKeywords } },
      {
        onSuccess: () => {
          toast({
            title: 'Market intelligence started',
            description:
              'The workflow is running. The new run appears below once it finishes (a few minutes) — refresh then.',
            className: 'bg-emerald-500 text-white border-none',
          });
          setKeywordInput('');
          setTimeout(() => refetch(), 3000);
        },
        onError: (err: any) => {
          toast({ title: 'Could not start workflow', description: err.message, variant: 'destructive' });
        },
      },
    );
  };

  const getTrendIcon = (direction: string) => {
    if (direction === 'rising') return <TrendingUp className="w-4 h-4 text-emerald-500" />;
    if (direction === 'falling') return <TrendingDown className="w-4 h-4 text-destructive" />;
    return <Minus className="w-4 h-4 text-muted-foreground" />;
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Market Intelligence</h1>
        <p className="text-muted-foreground mt-1">
          Historical runs and keyword analyses. Click any run to view details and create a campaign.
        </p>
      </div>

      {/* Trigger a new market-intelligence run */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm p-6 space-y-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Play className="w-4 h-4 text-primary" />
            Run Market Intelligence
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Enter up to 5 comma-separated keywords. This starts the intelligence workflow — no need to use its own form.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleRun(); }}
            placeholder="merchant banker, sme ipo, business loans"
            className="flex h-10 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <button
            onClick={handleRun}
            disabled={parsedKeywords.length === 0 || !!keywordError || runIntel.isPending}
            className="h-10 px-5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            {runIntel.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            Run
          </button>
        </div>
        {keywordError && <p className="text-xs text-destructive">{keywordError}</p>}
        {!keywordError && parsedKeywords.length > 0 && (
          <p className="text-xs text-muted-foreground">Will run: {parsedKeywords.join(', ')}</p>
        )}

        {/* Live workflow progress (from the n8n API) */}
        {wf && (
          <div className="mt-1 border-t border-border pt-3">
            {!wf.configured ? (
              <p className="text-xs text-muted-foreground">{wf.message}</p>
            ) : !wf.found ? (
              <p className="text-xs text-muted-foreground">{wf.message ?? 'No workflow runs yet'}</p>
            ) : wf.status === 'running' ? (
              <div className="flex items-center gap-2 text-sm">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span className="font-medium">Workflow running</span>
                <span className="text-muted-foreground">
                  · {wf.done_nodes}{wf.total_nodes ? `/${wf.total_nodes}` : ''} nodes
                  {wf.last_node ? ` · last: ${wf.last_node}` : ''}
                  {wf.started_at ? ` · started ${formatDistanceToNow(new Date(wf.started_at), { addSuffix: true })}` : ''}
                </span>
              </div>
            ) : wf.status === 'error' || wf.status === 'crashed' ? (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="w-4 h-4" />
                <span className="font-medium">Last run failed</span>
                <span className="text-muted-foreground">
                  {wf.last_node ? `at "${wf.last_node}"` : ''}{wf.error ? ` — ${wf.error}` : ''}
                  {wf.stopped_at ? ` · ${formatDistanceToNow(new Date(wf.stopped_at), { addSuffix: true })}` : ''}
                </span>
              </div>
            ) : wf.status === 'success' ? (
              <div className="flex items-center gap-2 text-sm">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span className="font-medium">Last run finished</span>
                <span className="text-muted-foreground">
                  {wf.done_nodes ? `· ${wf.done_nodes} nodes ` : ''}
                  {wf.stopped_at ? `· ${formatDistanceToNow(new Date(wf.stopped_at), { addSuffix: true })}` : ''}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Activity className="w-4 h-4" />
                <span>Last run: {wf.status ?? 'unknown'}{wf.last_node ? ` · last node: ${wf.last_node}` : ''}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-muted-foreground animate-pulse">
            Loading runs data…
          </div>
        ) : !runs || runs.length === 0 ? (
          <div className="p-16 text-center text-muted-foreground flex flex-col items-center">
            <Database className="w-12 h-12 mb-4 opacity-20" />
            <h3 className="text-lg font-medium text-foreground mb-1">No Runs Found</h3>
            <p>Market intelligence data from Supabase will appear here.</p>
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-6 py-4 font-medium border-b border-border">Run ID</th>
                <th className="px-6 py-4 font-medium border-b border-border">Date</th>
                <th className="px-6 py-4 font-medium border-b border-border">Keywords</th>
                <th className="px-6 py-4 font-medium border-b border-border">Top Trends</th>
                <th className="px-6 py-4 font-medium border-b border-border text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {runs.map((run) => (
                <tr
                  key={run.id}
                  className="hover:bg-muted/30 transition-colors cursor-pointer"
                  onClick={() => (window.location.href = `/runs/${run.id}`)}
                >
                  <td className="px-6 py-4 font-mono text-foreground">
                    {run.id.split('-')[0]}…
                  </td>
                  <td className="px-6 py-4 text-muted-foreground">
                    {format(new Date(run.created_at), 'MMM d, yyyy HH:mm')}
                  </td>
                  <td className="px-6 py-4">
                    <span className="inline-flex items-center bg-primary/10 text-primary px-2.5 py-1 rounded-full font-medium">
                      {run.keyword_count} keywords
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      {run.keywords.slice(0, 3).map((kw, i) => (
                        <div
                          key={i}
                          className="flex items-center gap-1 bg-background border border-border px-2 py-1 rounded-md text-xs"
                        >
                          <span className="truncate max-w-[80px]" title={kw.keyword}>
                            {kw.keyword}
                          </span>
                          {getTrendIcon(kw.trend_direction)}
                        </div>
                      ))}
                      {run.keywords.length > 3 && (
                        <span className="text-xs text-muted-foreground">
                          +{run.keywords.length - 3}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <Link
                      href={`/runs/${run.id}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="inline-flex items-center justify-center gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer text-xs whitespace-nowrap">
                        View Run <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
