import { useState } from 'react';
import { useParams, Link, useLocation } from 'wouter';
import {
  useGetCampaignPreview,
  useEnableCampaign,
  useGetAccountBudget,
} from '@workspace/api-client-react';
import {
  ArrowLeft,
  AlertOctagon,
  Rocket,
  Loader2,
  CheckCircle2,
  DollarSign,
  Wallet,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

export default function CampaignLive() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const [confirmText, setConfirmText] = useState('');
  const { data: preview, isLoading } = useGetCampaignPreview(campaignId!, { query: { enabled: !!campaignId } });
  const { data: accountBudget, isLoading: loadingBudget } = useGetAccountBudget();
  const enableMut = useEnableCampaign();

  const availableToSpend = accountBudget?.available_to_spend;
  const hasNoAvailableBudget =
    !loadingBudget &&
    availableToSpend !== null &&
    availableToSpend !== undefined &&
    preview !== undefined &&
    availableToSpend < preview.budget.total_budget;

  const handleEnable = () => {
    if (confirmText !== 'ENABLE') return;
    
    enableMut.mutate({ 
      campaignId: campaignId!,
      data: { confirmation_phrase: confirmText }
    }, {
      onSuccess: () => {
        toast({ 
          title: 'Campaign Enabled!', 
          description: `Campaign is now live and will start spending.`,
          className: 'bg-emerald-500 text-white border-none'
        });
        setLocation(`/campaigns/${campaignId}`);
      },
      onError: (err: any) => {
        toast({ 
          title: 'Enable Failed', 
          description: err.message, 
          variant: 'destructive' 
        });
      }
    });
  };

  if (isLoading) {
    return <div className="p-12 text-center text-muted-foreground animate-pulse">Loading live config...</div>;
  }

  if (!preview) {
    return <div className="p-12 text-center text-destructive">Config not found.</div>;
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-32 max-w-3xl mx-auto">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link href={`/campaigns/${campaignId}`} className="hover:text-foreground flex items-center gap-1 transition-colors">
          <ArrowLeft className="w-4 h-4" /> Back to Campaign
        </Link>
        <span>/</span>
        <span>Go Live</span>
      </div>

      <div className="bg-card border border-card-border rounded-xl shadow-xl overflow-hidden relative">
        {/* Decor */}
        <div className="absolute top-0 left-0 w-full h-1 bg-destructive" />
        
        <div className="p-8 space-y-8">
          <div className="text-center space-y-4">
            <div className="w-20 h-20 bg-destructive/10 rounded-full flex items-center justify-center mx-auto mb-6">
              <Rocket className="w-10 h-10 text-destructive" />
            </div>
            <h1 className="text-3xl font-bold tracking-tight">Enable Campaign</h1>
            <p className="text-muted-foreground max-w-md mx-auto">
              You are about to transition <span className="font-bold text-foreground">"{preview.campaign.name}"</span> from PAUSED to LIVE.
            </p>
          </div>

          <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-6 flex items-start gap-4">
            <AlertOctagon className="w-6 h-6 text-destructive shrink-0 mt-0.5" />
            <div>
              <h3 className="font-bold text-destructive text-lg">Financial Impact Warning</h3>
              <p className="text-destructive/80 mt-1 leading-relaxed">
                This action will immediately start spending up to <strong className="font-mono bg-destructive/10 px-1 rounded">{preview.budget.currency} {preview.budget.total_budget.toLocaleString()}/day</strong> across {preview.ad_groups.length} ad groups. Ensure your tracking and conversion pixels are active.
              </p>
            </div>
          </div>

          {hasNoAvailableBudget && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-6 flex items-start gap-4">
              <Wallet className="w-6 h-6 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-bold text-amber-700 dark:text-amber-400 text-lg">Insufficient Account Balance</h3>
                <p className="text-amber-700/80 dark:text-amber-400/80 mt-1 leading-relaxed">
                  Your Google Ads account only has <strong className="font-mono bg-amber-500/10 px-1 rounded">{accountBudget?.currency} {availableToSpend?.toLocaleString()}</strong> available to spend, less than this campaign's {preview.budget.currency} {preview.budget.total_budget.toLocaleString()}/day budget.
                  Enabling will still succeed and the campaign will show as live, but Google Ads won't actually serve any ads or spend anything until you add funds — it's silently stuck, not broken.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-border">
            <div>
              <div className="text-sm font-semibold text-muted-foreground uppercase mb-2">Payload Summary</div>
              <ul className="space-y-2">
                <li className="flex items-center gap-2 text-sm"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> {preview.ad_groups.length} Ad Groups</li>
                <li className="flex items-center gap-2 text-sm"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> Responsive Search Ads staged</li>
                <li className="flex items-center gap-2 text-sm"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> {preview.campaign.bidding_strategy.replace('_', ' ')} applied</li>
              </ul>
            </div>
            <div>
               <div className="text-sm font-semibold text-muted-foreground uppercase mb-2">Daily Budget</div>
               <div className="text-4xl font-bold font-mono text-primary flex items-center gap-1">
                 <DollarSign className="w-8 h-8 opacity-50" />
                 {preview.budget.total_budget.toLocaleString()}
               </div>
            </div>
          </div>

          <div className="pt-8 border-t border-border space-y-4">
            <label className="block text-sm font-bold text-foreground text-center">
              Type <span className="text-destructive font-mono text-base bg-muted px-2 py-0.5 rounded">ENABLE</span> to confirm
            </label>
            <div className="max-w-xs mx-auto space-y-4">
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="ENABLE"
                className="flex h-12 w-full text-center font-mono text-lg font-bold rounded-md border-2 border-input bg-background px-3 py-2 shadow-sm transition-colors focus-visible:outline-none focus-visible:border-destructive"
              />
              <button
                onClick={handleEnable}
                disabled={confirmText !== 'ENABLE' || enableMut.isPending}
                className={cn(
                  "w-full h-12 rounded-md font-bold flex items-center justify-center gap-2 transition-all shadow-md",
                  confirmText === 'ENABLE' 
                    ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" 
                    : "bg-muted text-muted-foreground cursor-not-allowed opacity-50"
                )}
              >
                {enableMut.isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <Rocket className="w-5 h-5" />}
                ENABLE CAMPAIGN
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
