import { useParams, Link } from 'wouter';
import {
  useGetCampaign,
  useGetCampaignAllocations,
  useListAdCopy,
  CampaignDetailStatus,
} from '@workspace/api-client-react';
import { format } from 'date-fns';
import {
  ArrowLeft,
  Megaphone,
  Settings,
  ListTree,
  DollarSign,
  Play,
  Wand2,
  Eye,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export default function CampaignDetail() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const { data: campaign, isLoading: loadingCamp } = useGetCampaign(campaignId!, {
    query: { enabled: !!campaignId },
  });
  const { data: allocations, isLoading: loadingAlloc } = useGetCampaignAllocations(campaignId!, {
    query: { enabled: !!campaignId },
  });
  const runId = campaign?.run_id;
  const { data: copyList, isLoading: loadingCopy } = useListAdCopy(runId!, {
    query: { enabled: !!runId },
  });

  const isLoading = loadingCamp || loadingAlloc || (!!runId && loadingCopy);

  if (isLoading) {
    return (
      <div className="p-12 text-center text-muted-foreground animate-pulse">
        Loading campaign…
      </div>
    );
  }

  if (!campaign) {
    return <div className="p-12 text-center text-destructive">Campaign not found.</div>;
  }

  const copyMap = new Map((copyList ?? []).map((c) => [c.keyword, c]));
  // Display/Performance Max campaigns enter their creative directly in
  // Campaign Setup — there's no separate Gemini ad-copy-generation step
  // (that page is Search/keyword-specific), so they're always "ready to preview".
  const isSearch = campaign.ad_type === 'SEARCH';
  const hasAds = isSearch ? (copyList ?? []).length > 0 : true;

  const getStatusBadge = (status: CampaignDetailStatus) => {
    const map: Record<string, string> = {
      draft: 'bg-muted text-muted-foreground',
      staged: 'bg-amber-500/10 text-amber-500',
      live: 'bg-emerald-500/10 text-emerald-500',
      paused: 'bg-secondary text-secondary-foreground',
    };
    return (
      <span
        className={cn(
          'px-2.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wider',
          map[status] || map.draft
        )}
      >
        {status}
      </span>
    );
  };

  const allocs = (allocations as any)?.allocations ?? allocations ?? [];

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-32">
      {/* Breadcrumb */}
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link
          href="/campaigns"
          className="hover:text-foreground flex items-center gap-1 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Dashboard
        </Link>
        <span>/</span>
        <span className="font-mono">{campaign.id.split('-')[0]}</span>
      </div>

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
        <div>
          <div className="flex items-center gap-3 mb-2">
            {getStatusBadge(campaign.status)}
            <span className="text-sm text-muted-foreground font-mono">{campaign.id}</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight">{campaign.name}</h1>
          <p className="text-muted-foreground mt-1 flex items-center gap-2">
            Created {format(new Date(campaign.created_at), 'MMMM d, yyyy')}
          </p>
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Generate / Review Ads — Search only, Display/PMax set creative in Setup */}
          {isSearch && (
            <Link
              href={`/campaigns/${campaign.id}/ads`}
              className={cn(
                'px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors shadow-sm text-sm',
                hasAds
                  ? 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                  : 'bg-primary text-primary-foreground hover:bg-primary/90'
              )}
            >
              {hasAds ? (
                <>
                  <Settings className="w-4 h-4" /> Review Ads
                </>
              ) : (
                <>
                  <Wand2 className="w-4 h-4" /> Generate Ads
                </>
              )}
            </Link>
          )}

          {/* Preview Campaign — only show once ads/creative exist */}
          {hasAds && (
            <Link
              href={`/campaigns/${campaign.id}/stage`}
              className={cn(
                'px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors shadow-sm text-sm',
                isSearch
                  ? 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                  : 'bg-primary text-primary-foreground hover:bg-primary/90'
              )}
            >
              <Eye className="w-4 h-4" /> Preview Campaign
            </Link>
          )}

          {/* Go Live — only for staged campaigns */}
          {campaign.status === 'staged' && (
            <Link
              href={`/campaigns/${campaign.id}/live`}
              className="bg-emerald-500 text-white hover:bg-emerald-600 px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors shadow-sm text-sm"
            >
              <Play className="w-4 h-4" /> Go Live
            </Link>
          )}
        </div>
      </div>

      {/* No ads banner — Search only */}
      {isSearch && !hasAds && (
        <div className="bg-amber-500/5 border border-amber-500/20 rounded-xl p-5 flex items-start gap-4">
          <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-amber-600 dark:text-amber-400">
              No ads generated yet
            </div>
            <p className="text-sm text-amber-600/80 dark:text-amber-400/80 mt-0.5">
              Click "Generate Ads" to use Gemini to draft your responsive search ad copy before previewing or publishing.
            </p>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-card border border-card-border rounded-xl p-6 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center text-primary shrink-0">
            <Megaphone className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              Strategy
            </div>
            <div className="font-bold text-lg mt-0.5">
              {campaign.bidding_strategy.replace('_', ' ')}
            </div>
          </div>
        </div>

        <div className="bg-card border border-card-border rounded-xl p-6 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-500 shrink-0">
            <DollarSign className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              Daily Budget
            </div>
            <div className="font-bold text-lg mt-0.5">
              {campaign.budget?.currency} {campaign.budget?.total_budget.toLocaleString()}
            </div>
          </div>
        </div>

        <div className="bg-card border border-card-border rounded-xl p-6 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-blue-500/10 flex items-center justify-center text-blue-500 shrink-0">
            <ListTree className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
              Ad Groups
            </div>
            <div className="font-bold text-lg mt-0.5">
              {Array.isArray(allocs) ? allocs.length : 0} configured
            </div>
          </div>
        </div>
      </div>

      {/* Structure table */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">Structure &amp; Allocation</h2>
          {hasAds && (
            <span className="text-xs text-muted-foreground">
              Ad copy status shown per row
            </span>
          )}
        </div>

        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-6 py-4 font-medium border-b border-border">Ad Group</th>
                <th className="px-6 py-4 font-medium border-b border-border">Target Keyword</th>
                <th className="px-6 py-4 font-medium border-b border-border">Match Type</th>
                <th className="px-6 py-4 font-medium border-b border-border text-center">Ad Copy</th>
                <th className="px-6 py-4 font-medium border-b border-border text-right">
                  Budget Share
                </th>
                <th className="px-6 py-4 font-medium border-b border-border text-right">
                  Daily Limit
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {Array.isArray(allocs) && allocs.map((alloc: any) => {
                const copy = copyMap.get(alloc.keyword);
                const hasWarnings = copy?.validation_warnings && copy.validation_warnings.length > 0;
                return (
                  <tr key={alloc.keyword} className="hover:bg-muted/30 transition-colors">
                    <td className="px-6 py-4 font-medium">{alloc.ad_group_name}</td>
                    <td className="px-6 py-4">
                      <span className="bg-muted px-2.5 py-1 rounded-md font-mono text-xs">
                        {alloc.keyword}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-muted-foreground capitalize">
                      {(alloc.match_type ?? 'broad').toLowerCase()}
                    </td>
                    <td className="px-6 py-4 text-center">
                      {copy ? (
                        hasWarnings ? (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-500 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" /> Warnings
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-500 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                          </span>
                        )
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right font-mono text-muted-foreground">
                      {alloc.pct_of_total.toFixed(1)}%
                    </td>
                    <td className="px-6 py-4 text-right font-mono font-semibold text-primary">
                      ₹{alloc.allocated_amount.toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Budget summary */}
      {campaign.budget && (
        <div className="bg-muted/30 border border-border rounded-xl p-5 space-y-3">
          <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">
            Budget Summary
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
            <div>
              <div className="text-muted-foreground text-xs uppercase font-semibold mb-1">
                Configured Daily Budget
              </div>
              <div className="font-mono font-bold text-lg">
                {campaign.budget.currency} {campaign.budget.total_budget.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs uppercase font-semibold mb-1">
                Est. Monthly Spend
              </div>
              <div className="font-mono font-bold text-lg">
                {campaign.budget.currency}{' '}
                {(campaign.budget.total_budget * 30).toLocaleString()}
              </div>
              <div className="text-[10px] text-muted-foreground mt-0.5">
                Estimate only (daily × 30)
              </div>
            </div>
            <div>
              <div className="text-muted-foreground text-xs uppercase font-semibold mb-1">
                Actual Spend
              </div>
              <div className="text-muted-foreground text-sm italic">
                Not available until campaign is live.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
