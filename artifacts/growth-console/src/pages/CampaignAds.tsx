import { useParams, Link, useLocation } from 'wouter';
import {
  useGetCampaign,
  useGetCampaignAllocations,
  useListAdCopy,
  useGenerateAdCopy,
  getListAdCopyQueryKey,
} from '@workspace/api-client-react';
import { ArrowLeft, ArrowRight, Wand2, Loader2, RefreshCw } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import { CampaignStepper } from '@/components/CampaignStepper';
import { CopyCard } from '@/components/CopyCard';

export default function CampaignAds() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: campaign, isLoading: loadingCamp } = useGetCampaign(campaignId!, {
    query: { enabled: !!campaignId },
  });
  const { data: allocData, isLoading: loadingAlloc } = useGetCampaignAllocations(campaignId!, {
    query: { enabled: !!campaignId },
  });
  const runId = campaign?.run_id;
  const { data: copyList, isLoading: loadingCopy } = useListAdCopy(runId!, {
    query: { enabled: !!runId },
  });
  const generateMut = useGenerateAdCopy();

  const isLoading = loadingCamp || loadingAlloc || (!!runId && loadingCopy);

  const handleGenerate = () => {
    if (!runId) return;
    generateMut.mutate(
      { runId },
      {
        onSuccess: () => {
          toast({
            title: 'Ads Generated',
            description: 'Gemini has drafted your ad copy. Review and edit below.',
          });
          queryClient.invalidateQueries({ queryKey: getListAdCopyQueryKey(runId) });
        },
        onError: (err: any) => {
          toast({
            title: 'Generation Failed',
            description: err.message ?? 'Could not generate ad copy. Check Gemini and Supabase credentials in Settings.',
            variant: 'destructive',
          });
        },
      }
    );
  };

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

  const allocations = allocData?.allocations ?? [];
  const copyMap = new Map((copyList ?? []).map((c) => [c.keyword, c]));
  const hasAny = (copyList ?? []).length > 0;

  // Determine if all copies are valid (no validation errors)
  const allValid =
    hasAny &&
    (copyList ?? []).every(
      (c) => !c.validation_warnings || c.validation_warnings.length === 0
    );

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-32 max-w-5xl mx-auto">
      {/* Breadcrumb */}
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link
          href={`/campaigns/${campaignId}`}
          className="hover:text-foreground flex items-center gap-1 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Campaign
        </Link>
        <span>/</span>
        <span>Generate &amp; Review Ads</span>
      </div>

      {/* Progress stepper */}
      <CampaignStepper currentStep={2} />

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Generate &amp; Review Ads</h1>
          <p className="text-muted-foreground mt-1">
            {campaign.name} — use Gemini to draft RSA copy, then edit before previewing.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {hasAny && (
            <button
              onClick={handleGenerate}
              disabled={generateMut.isPending}
              className="bg-secondary text-secondary-foreground hover:bg-secondary/80 px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors disabled:opacity-50 text-sm"
            >
              {generateMut.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              Regenerate All
            </button>
          )}
          <button
            onClick={handleGenerate}
            disabled={generateMut.isPending || hasAny}
            className="bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            {generateMut.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wand2 className="w-4 h-4" />
            )}
            Generate Ads
          </button>
        </div>
      </div>

      {/* Loading state during generation */}
      {generateMut.isPending && (
        <div className="bg-primary/5 border border-primary/20 rounded-xl p-6 flex items-center gap-4 animate-pulse">
          <Loader2 className="w-6 h-6 animate-spin text-primary shrink-0" />
          <div>
            <div className="font-semibold text-primary">Generating with Gemini…</div>
            <div className="text-sm text-muted-foreground mt-0.5">
              Drafting responsive search ad copy for each keyword. This may take a moment.
            </div>
          </div>
        </div>
      )}

      {/* Empty state */}
      {!hasAny && !generateMut.isPending && (
        <div className="bg-card border border-card-border border-dashed rounded-xl p-16 text-center space-y-4">
          <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
            <Wand2 className="w-8 h-8 text-muted-foreground" />
          </div>
          <h3 className="text-xl font-semibold">No Ad Copy Generated Yet</h3>
          <p className="text-muted-foreground max-w-md mx-auto">
            Click "Generate Ads" to use Gemini AI to draft responsive search ads based on your
            market intelligence data. Gemini and Supabase credentials must be configured in
            Settings first.
          </p>
          <button
            onClick={handleGenerate}
            disabled={generateMut.isPending}
            className="bg-primary text-primary-foreground hover:bg-primary/90 px-6 py-2.5 rounded-md font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            <Wand2 className="w-4 h-4" /> Generate Ads
          </button>
        </div>
      )}

      {/* Ad copy cards — organized by ad group / allocation order */}
      {hasAny && !generateMut.isPending && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold">
            Ad Copy by Ad Group{' '}
            <span className="text-sm text-muted-foreground font-normal">
              — edit headlines (30 chars) and descriptions (90 chars)
            </span>
          </h2>

          {allocations.length > 0 ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              {allocations.map((alloc) => {
                const copy = copyMap.get(alloc.keyword);
                if (!copy) {
                  // Keyword has no copy yet — show prompt to regenerate
                  return (
                    <div
                      key={alloc.keyword}
                      className="bg-card border border-card-border border-dashed rounded-xl p-8 flex flex-col items-center justify-center gap-2 text-center"
                    >
                      <Wand2 className="w-6 h-6 text-muted-foreground" />
                      <div className="font-semibold">{alloc.keyword}</div>
                      <div className="text-xs text-muted-foreground">{alloc.ad_group_name}</div>
                      <p className="text-sm text-muted-foreground">No copy for this keyword yet</p>
                      <button
                        onClick={handleGenerate}
                        disabled={generateMut.isPending}
                        className="bg-secondary text-secondary-foreground hover:bg-secondary/80 px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-2 transition-colors"
                      >
                        Regenerate All
                      </button>
                    </div>
                  );
                }
                return (
                  <CopyCard
                    key={copy.id}
                    copy={copy}
                    adGroupName={alloc.ad_group_name}
                  />
                );
              })}
            </div>
          ) : (
            // No allocations — show cards in flat order
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              {(copyList ?? []).map((copy) => (
                <CopyCard key={copy.id} copy={copy} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom navigation */}
      {hasAny && (
        <div className="flex items-center justify-between pt-4 border-t border-border">
          <Link
            href={`/campaigns/${campaignId}`}
            className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Campaign
          </Link>

          <div className="flex items-center gap-3">
            {!allValid && (
              <span className="text-xs text-amber-500 font-medium">
                Some ads have validation warnings — you can still preview.
              </span>
            )}
            <button
              onClick={() => setLocation(`/campaigns/${campaignId}/stage`)}
              className="bg-primary text-primary-foreground hover:bg-primary/90 px-6 py-2.5 rounded-md font-medium flex items-center gap-2 transition-colors shadow-sm"
            >
              Preview Campaign <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
