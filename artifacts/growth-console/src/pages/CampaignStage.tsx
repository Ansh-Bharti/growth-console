import { useParams, Link, useLocation } from 'wouter';
import {
  useGetCampaignPreview,
  useStageCampaign,
  useListCredentials,
} from '@workspace/api-client-react';
import {
  ArrowLeft,
  ArrowRight,
  Server,
  Loader2,
  CheckCircle2,
  Eye,
  Type,
  AlertTriangle,
  Info,
  Building2,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { CampaignStepper } from '@/components/CampaignStepper';
import { cn } from '@/lib/utils';

const GOOGLE_ADS_CRED_TYPES = [
  'google_ads_client_id',
  'google_ads_client_secret',
  'google_ads_refresh_token',
  'google_ads_developer_token',
  'google_ads_customer_id',
] as const;

export default function CampaignStage() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const { data: preview, isLoading } = useGetCampaignPreview(campaignId!, {
    query: { enabled: !!campaignId },
  });
  const { data: credentials } = useListCredentials();
  const stageMut = useStageCampaign();

  // Check if all Google Ads credentials are configured
  const credMap = new Map((credentials ?? []).map((c) => [c.type, c]));
  const missingGoogleAdsCreds = GOOGLE_ADS_CRED_TYPES.filter(
    (t) => !credMap.get(t)?.is_set
  );
  const googleAdsReady = missingGoogleAdsCreds.length === 0;

  const handleStage = () => {
    stageMut.mutate(
      { campaignId: campaignId! },
      {
        onSuccess: (res) => {
          toast({
            title: 'Campaign Staged',
            description: `Created ${res.ad_groups_created} ad groups in Google Ads. Status: PAUSED — nothing is spending yet.`,
            className: 'bg-emerald-500 text-white border-none',
          });
          setLocation(`/campaigns/${campaignId}/live`);
        },
        onError: (err: any) => {
          toast({
            title: 'Staging Failed',
            description: err.message,
            variant: 'destructive',
          });
        },
      }
    );
  };

  if (isLoading) {
    return (
      <div className="p-12 text-center text-muted-foreground animate-pulse">
        Loading campaign preview…
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="p-12 text-center text-destructive">Preview generation failed.</div>
    );
  }

  const totalBudget = preview.budget.total_budget;
  const estMonthly = totalBudget * 30;
  const isCreative = preview.campaign.ad_type !== 'SEARCH';
  const backHref = isCreative ? `/campaigns/${campaignId}` : `/campaigns/${campaignId}/ads`;
  const backLabel = isCreative ? 'Back to Campaign' : 'Back to Edit Ads';

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-32 max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link
          href={backHref}
          className="hover:text-foreground flex items-center gap-1 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> {backLabel}
        </Link>
        <span>/</span>
        <span>Preview Campaign</span>
      </div>

      {/* Progress stepper */}
      <CampaignStepper currentStep={3} />

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            Preview: {preview.campaign.name}
          </h1>
          <p className="text-muted-foreground mt-1 flex items-center gap-2">
            <Eye className="w-4 h-4" /> Review the full campaign structure before publishing to
            Google Ads.
          </p>
        </div>
      </div>

      {/* Google Ads credentials warning */}
      {!googleAdsReady && (
        <div className="bg-amber-500/5 border border-amber-500/20 rounded-xl p-5 flex items-start gap-4">
          <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-amber-600 dark:text-amber-400">
              Google Ads credentials not configured
            </div>
            <p className="text-sm text-amber-600/80 dark:text-amber-400/80 mt-1">
              You can review the full campaign here, but publishing to Google Ads requires all
              credentials to be set in{' '}
              <Link href="/settings" className="underline font-medium">
                Settings
              </Link>
              . Missing:{' '}
              <span className="font-mono text-xs">
                {missingGoogleAdsCreds.join(', ')}
              </span>
            </p>
          </div>
        </div>
      )}

      {/* CAMPAIGN OVERVIEW */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold uppercase tracking-wider text-muted-foreground text-sm">
          Campaign Overview
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-muted/30 border border-border rounded-lg p-4">
            <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
              Campaign Name
            </div>
            <div className="font-bold truncate">{preview.campaign.name}</div>
          </div>
          <div className="bg-muted/30 border border-border rounded-lg p-4">
            <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
              Status
            </div>
            <div className="font-bold capitalize">{preview.campaign.status}</div>
          </div>
          <div className="bg-muted/30 border border-border rounded-lg p-4">
            <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
              {isCreative ? 'Ad Type' : 'Ad Groups'}
            </div>
            <div className="font-mono font-bold text-xl">
              {isCreative ? preview.campaign.ad_type.replace('_', ' ') : preview.ad_groups.length}
            </div>
          </div>
          <div className="bg-muted/30 border border-border rounded-lg p-4">
            <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
              Bidding Strategy
            </div>
            <div className="font-bold">{preview.campaign.bidding_strategy.replace('_', ' ')}</div>
          </div>
        </div>
      </section>

      {/* BUDGET / COST BREAKDOWN */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold uppercase tracking-wider text-muted-foreground text-sm">
          Budget &amp; Cost Breakdown
        </h2>
        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">
            <div className="p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
                Configured Daily Budget
              </div>
              <div className="font-mono font-bold text-2xl">
                {preview.budget.currency} {totalBudget.toLocaleString()}
              </div>
            </div>
            <div className="p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
                Est. Monthly Spend
              </div>
              <div className="font-mono font-bold text-2xl">
                {preview.budget.currency} {estMonthly.toLocaleString()}
              </div>
              <div className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1">
                <Info className="w-3 h-3" /> Estimate only (daily × 30). Actual may vary.
              </div>
            </div>
            <div className="p-5">
              <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">
                Actual Spend
              </div>
              <div className="text-muted-foreground italic text-sm mt-1">
                Not available until campaign is live.
              </div>
            </div>
          </div>

          {/* Per ad-group budget breakdown — Search only */}
          {!isCreative && (
            <div className="border-t border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 text-left font-medium">Ad Group</th>
                    <th className="px-5 py-3 text-left font-medium">Keyword</th>
                    <th className="px-5 py-3 text-right font-medium">% of Budget</th>
                    <th className="px-5 py-3 text-right font-medium">Daily Allocation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {preview.ad_groups.map((ag) => {
                    const pct = totalBudget > 0 ? (ag.allocated_budget / totalBudget) * 100 : 0;
                    return (
                      <tr key={ag.name}>
                        <td className="px-5 py-3 font-medium">{ag.name}</td>
                        <td className="px-5 py-3">
                          <span className="font-mono text-xs bg-muted px-2 py-0.5 rounded">
                            {ag.keyword}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right text-muted-foreground font-mono">
                          {pct.toFixed(1)}%
                        </td>
                        <td className="px-5 py-3 text-right font-mono font-semibold text-primary">
                          {preview.budget.currency} {ag.allocated_budget.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* CAMPAIGN STRUCTURE */}
      {isCreative ? (
        <section className="space-y-4">
          <h2 className="text-lg font-bold uppercase tracking-wider text-muted-foreground text-sm">
            Creative Preview
          </h2>
          <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
            {preview.assets && preview.assets.length > 0 && (
              <div className="p-6 grid grid-cols-2 md:grid-cols-4 gap-4 border-b border-border">
                {preview.assets.map((asset) => (
                  <div key={asset.id} className="space-y-1.5">
                    <div className="rounded-md overflow-hidden border border-border aspect-square bg-muted">
                      <img src={asset.data_url} alt={asset.asset_type} className="w-full h-full object-cover" />
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground text-center font-semibold">
                      {asset.asset_type.replace(/_/g, ' ')}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  <Building2 className="w-4 h-4" /> Business Name
                </div>
                <div className="text-sm font-medium">{preview.creative?.business_name || '—'}</div>

                <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2 pt-2">
                  <Type className="w-4 h-4" /> Headlines ({preview.creative?.headlines.length ?? 0})
                </h4>
                <ul className="space-y-2">
                  {(preview.creative?.headlines ?? []).map((h, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span className="text-sm font-medium">{h}</span>
                    </li>
                  ))}
                </ul>

                {(preview.creative?.long_headlines?.length ?? 0) > 0 && (
                  <>
                    <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2 pt-2">
                      <Type className="w-4 h-4" /> Long Headline{(preview.creative?.long_headlines.length ?? 0) > 1 ? 's' : ''}
                    </h4>
                    <ul className="space-y-2">
                      {(preview.creative?.long_headlines ?? []).map((h, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          <span className="text-sm font-medium">{h}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
              <div>
                <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                  <Type className="w-4 h-4" /> Descriptions ({preview.creative?.descriptions.length ?? 0})
                </h4>
                <ul className="space-y-2">
                  {(preview.creative?.descriptions ?? []).map((d, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span className="text-sm text-muted-foreground leading-relaxed">{d}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 text-xs text-muted-foreground">
                  Final URL: <span className="font-mono">{preview.creative?.final_url}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          <h2 className="text-lg font-bold uppercase tracking-wider text-muted-foreground text-sm">
            Campaign Structure
          </h2>

          {preview.ad_groups.map((ag) => (
            <div
              key={ag.name}
              className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden"
            >
              <div className="p-4 bg-muted/20 border-b border-border flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-lg">{ag.name}</h3>
                  <div className="text-sm text-muted-foreground mt-0.5">
                    Target keyword:{' '}
                    <span className="font-mono text-foreground bg-muted px-1.5 rounded">
                      {ag.keyword}
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-semibold text-muted-foreground uppercase">
                    Daily Budget
                  </div>
                  <div className="font-mono font-bold text-primary">
                    {preview.budget.currency} {ag.allocated_budget.toFixed(2)}
                  </div>
                </div>
              </div>

              {ag.headlines.length === 0 && ag.descriptions.length === 0 ? (
                <div className="p-6 text-center text-muted-foreground text-sm">
                  No ad copy generated for this keyword.{' '}
                  <Link
                    href={`/campaigns/${campaignId}/ads`}
                    className="text-primary underline"
                  >
                    Generate ads
                  </Link>
                </div>
              ) : (
                <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div>
                    <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                      <Type className="w-4 h-4" /> Headlines ({ag.headlines.length})
                    </h4>
                    <ul className="space-y-2">
                      {ag.headlines.map((h, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          <span className="text-sm font-medium">{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                      <Type className="w-4 h-4" /> Descriptions ({ag.descriptions.length})
                    </h4>
                    <ul className="space-y-2">
                      {ag.descriptions.map((d, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          <span className="text-sm text-muted-foreground leading-relaxed">{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Bottom action bar */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pt-6 border-t border-border">
        <Link
          href={backHref}
          className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> {backLabel}
        </Link>

        <div className="flex flex-col items-end gap-3">
          {!googleAdsReady ? (
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">
                Google Ads credentials required to publish.{' '}
                <Link href="/settings" className="underline text-primary">
                  Go to Settings
                </Link>
              </span>
              <button
                disabled
                className="bg-muted text-muted-foreground px-6 py-3 rounded-md font-bold flex items-center gap-2 cursor-not-allowed opacity-60"
              >
                <Server className="w-5 h-5" /> Continue to Publish
              </button>
            </div>
          ) : (
            <div className="space-y-2 text-right">
              <p className="text-xs text-muted-foreground max-w-sm">
                Staging creates the campaign, ad groups, and ads in Google Ads in{' '}
                <strong>PAUSED</strong> state — nothing will spend until you explicitly go live.
              </p>
              <button
                onClick={handleStage}
                disabled={stageMut.isPending}
                className={cn(
                  'bg-primary text-primary-foreground hover:bg-primary/90 px-6 py-3 rounded-md font-bold flex items-center gap-2 transition-colors disabled:opacity-50 shadow-md ml-auto'
                )}
              >
                {stageMut.isPending ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <>
                    <Server className="w-5 h-5" />
                    Continue to Publish <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
