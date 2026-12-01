import { useListCampaigns } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { format } from 'date-fns';
import {
  Megaphone,
  ArrowRight,
  Wand2,
  Eye,
  Play,
  PauseCircle,
  FileText,
  CheckCircle2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { CampaignStatus } from '@workspace/api-client-react';

const STATUS_CONFIG: Record<
  string,
  { label: string; classes: string; icon: React.ReactNode }
> = {
  draft: {
    label: 'Draft',
    classes: 'bg-muted text-muted-foreground',
    icon: <FileText className="w-3.5 h-3.5" />,
  },
  staged: {
    label: 'Staged',
    classes: 'bg-amber-500/10 text-amber-500',
    icon: <PauseCircle className="w-3.5 h-3.5" />,
  },
  live: {
    label: 'Live',
    classes: 'bg-emerald-500/10 text-emerald-500',
    icon: <Play className="w-3.5 h-3.5" />,
  },
  paused: {
    label: 'Paused',
    classes: 'bg-secondary text-secondary-foreground',
    icon: <PauseCircle className="w-3.5 h-3.5" />,
  },
};

export default function CampaignsList() {
  const { data: campaigns, isLoading } = useListCampaigns();

  const grouped = {
    live: campaigns?.filter((c) => c.status === CampaignStatus.live) ?? [],
    staged: campaigns?.filter((c) => c.status === CampaignStatus.staged) ?? [],
    draft: campaigns?.filter((c) => c.status === CampaignStatus.draft) ?? [],
    paused: campaigns?.filter((c) => c.status === CampaignStatus.paused) ?? [],
  };

  const total = campaigns?.length ?? 0;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Campaigns</h1>
          <p className="text-muted-foreground mt-1">
            All advertising campaigns. Click any row to manage it.
          </p>
        </div>
        <Link
          href="/runs"
          className="bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md font-medium text-sm flex items-center gap-2 transition-colors"
        >
          <Megaphone className="w-4 h-4" /> New Campaign
        </Link>
      </div>

      {/* Status summary bar */}
      {!isLoading && total > 0 && (
        <div className="grid grid-cols-4 gap-4">
          {(
            [
              { key: 'live', label: 'Live', color: 'text-emerald-500', bg: 'bg-emerald-500/10' },
              { key: 'staged', label: 'Staged', color: 'text-amber-500', bg: 'bg-amber-500/10' },
              { key: 'draft', label: 'Draft', color: 'text-muted-foreground', bg: 'bg-muted' },
              { key: 'paused', label: 'Paused', color: 'text-blue-400', bg: 'bg-blue-400/10' },
            ] as const
          ).map(({ key, label, color, bg }) => (
            <div
              key={key}
              className="bg-card border border-card-border rounded-xl p-4 flex items-center gap-3 shadow-sm"
            >
              <div className={cn('w-9 h-9 rounded-full flex items-center justify-center shrink-0', bg)}>
                <CheckCircle2 className={cn('w-5 h-5', color)} />
              </div>
              <div>
                <div className="text-xs text-muted-foreground uppercase font-semibold tracking-wider">
                  {label}
                </div>
                <div className={cn('font-mono font-bold text-xl', color)}>
                  {grouped[key].length}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Campaign table */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-12 text-center text-muted-foreground animate-pulse">
            Loading campaigns…
          </div>
        ) : total === 0 ? (
          <div className="p-16 text-center flex flex-col items-center gap-4">
            <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center">
              <Megaphone className="w-8 h-8 text-muted-foreground opacity-40" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-foreground mb-1">No campaigns yet.</h3>
              <p className="text-muted-foreground text-sm">
                Create your first campaign from a market intelligence run.
              </p>
            </div>
            <Link
              href="/runs"
              className="mt-2 bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md font-medium text-sm flex items-center gap-2 transition-colors"
            >
              View Runs <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-6 py-4 font-medium border-b border-border">Campaign Name</th>
                <th className="px-6 py-4 font-medium border-b border-border">Status</th>
                <th className="px-6 py-4 font-medium border-b border-border">Strategy</th>
                <th className="px-6 py-4 font-medium border-b border-border">Run</th>
                <th className="px-6 py-4 font-medium border-b border-border">Created</th>
                <th className="px-6 py-4 font-medium border-b border-border text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {campaigns!.map((campaign) => {
                const sc = STATUS_CONFIG[campaign.status] ?? STATUS_CONFIG.draft;
                return (
                  <tr
                    key={campaign.id}
                    className="hover:bg-muted/30 transition-colors cursor-pointer"
                    onClick={() =>
                      (window.location.href = `/campaigns/${campaign.id}`)
                    }
                  >
                    <td className="px-6 py-4">
                      <div className="font-semibold text-foreground">{campaign.name}</div>
                      <div className="text-xs text-muted-foreground font-mono mt-0.5">
                        {campaign.id.split('-')[0]}…
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold',
                          sc.classes
                        )}
                      >
                        {sc.icon}
                        {sc.label}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">
                      {campaign.bidding_strategy.replace('_', ' ')}
                    </td>
                    <td className="px-6 py-4 font-mono text-xs text-muted-foreground">
                      {campaign.run_id.split('-')[0]}…
                    </td>
                    <td className="px-6 py-4 text-muted-foreground">
                      {format(new Date(campaign.created_at), 'MMM d, yyyy')}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {campaign.status === CampaignStatus.draft && (
                          <Link
                            href={
                              campaign.ad_type === 'SEARCH'
                                ? `/campaigns/${campaign.id}/ads`
                                : `/campaigns/${campaign.id}/stage`
                            }
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="inline-flex items-center gap-1 bg-primary text-primary-foreground hover:bg-primary/90 px-2.5 py-1.5 rounded-md font-medium text-xs transition-colors whitespace-nowrap">
                              {campaign.ad_type === 'SEARCH' ? (
                                <>
                                  <Wand2 className="w-3 h-3" /> Generate Ads
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3 h-3" /> Preview
                                </>
                              )}
                            </span>
                          </Link>
                        )}
                        {(campaign.status === CampaignStatus.staged ||
                          campaign.status === CampaignStatus.live ||
                          campaign.status === CampaignStatus.paused) && (
                          <Link
                            href={`/campaigns/${campaign.id}/stage`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="inline-flex items-center gap-1 bg-secondary text-secondary-foreground hover:bg-secondary/80 px-2.5 py-1.5 rounded-md font-medium text-xs transition-colors whitespace-nowrap">
                              <Eye className="w-3 h-3" /> Preview
                            </span>
                          </Link>
                        )}
                        <Link
                          href={`/campaigns/${campaign.id}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="inline-flex items-center gap-1 bg-secondary text-secondary-foreground hover:bg-secondary/80 px-2.5 py-1.5 rounded-md font-medium text-xs transition-colors">
                            Details <ArrowRight className="w-3 h-3" />
                          </span>
                        </Link>
                      </div>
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
