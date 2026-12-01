import { useState, useEffect, useRef } from 'react';
import { useParams, Link, useLocation } from 'wouter';
import {
  useGetRun,
  useGetRunIntradaySchedule,
  useCreateCampaign,
  useUpdateCampaignAllocations,
  useUpdateCampaignTargeting,
  useUpdateCampaignCreative,
  useUploadCampaignAsset,
  useGetAccountBudget,
  useGenerateCreativeCopy,
  useListCreativeImages,
  useFetchCreativeImage,
  useGenerateCreativeImage,
  CampaignInputBiddingStrategy,
  BudgetAllocationMatchType,
  AdScheduleBlockDayOfWeek,
  AdType,
  CampaignAssetInputAssetType,
  CampaignAssetInputMimeType,
} from '@workspace/api-client-react';
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  Loader2,
  DollarSign,
  Wallet,
  MapPin,
  Smartphone,
  Monitor,
  Tablet,
  Clock,
  AlertTriangle,
  Search,
  LayoutGrid,
  Sparkles,
  Image as ImageIcon,
  X,
  Plus,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

interface AllocationState {
  keyword: string;
  ad_group_name: string;
  pct_of_total: number;
  match_type: BudgetAllocationMatchType;
}

interface PendingImage {
  assetType: CampaignAssetInputAssetType;
  file: File;
  previewUrl: string;
}

// Delhi-NCR cities the market intelligence pipeline already reports
// per-keyword demand for (see mi_volume_cascade's ncr_breakdown) — same
// default set the backend uses when no targeting has been configured yet.
const DEFAULT_GEO_TARGETS = ['Delhi', 'Gurgaon', 'Noida', 'Ghaziabad', 'Faridabad'];

const DAYS_OF_WEEK = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;

// 0 -> "12 AM", 12 -> "12 PM", 24 -> "12 AM" (midnight, end of day)
function formatHour(h: number): string {
  const hr = h % 24;
  const period = hr < 12 ? 'AM' : 'PM';
  const display = hr % 12 === 0 ? 12 : hr % 12;
  return `${display} ${period}`;
}
const DAY_LABELS: Record<string, string> = {
  MONDAY: 'Mon', TUESDAY: 'Tue', WEDNESDAY: 'Wed', THURSDAY: 'Thu', FRIDAY: 'Fri', SATURDAY: 'Sat', SUNDAY: 'Sun',
};

// Resize a base64 image to exactly w×h and return it as a File for a Google
// Ads image slot. fit 'cover' center-crops (good for photos); fit 'contain'
// letterboxes onto the image's own edge colour (keeps a designed slide whole).
async function fitToFile(
  dataUri: string,
  w: number,
  h: number,
  name: string,
  fit: 'cover' | 'contain' = 'cover',
): Promise<File> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Could not load the image'));
    i.src = dataUri;
  });
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');

  if (fit === 'contain') {
    // background = the source image's top-left pixel (slide bg is a flat colour)
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    const pctx = probe.getContext('2d')!;
    pctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = pctx.getImageData(0, 0, 1, 1).data;
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, w, h);
    const scale = Math.min(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  } else {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Resize failed'))), 'image/jpeg', 0.92),
  );
  return new File([blob], name, { type: 'image/jpeg' });
}

const MATCH_TYPE_INFO: Record<BudgetAllocationMatchType, { label: string; hint: string }> = {
  BROAD: { label: 'Broad', hint: 'Widest reach, least precise' },
  PHRASE: { label: 'Phrase', hint: 'Must contain the phrase in order' },
  EXACT: { label: 'Exact', hint: 'Narrowest reach, most precise' },
};

const AD_TYPE_INFO: Record<AdType, { label: string; hint: string; icon: typeof Search }> = {
  SEARCH: { label: 'Search', hint: 'Text ads on Google Search, targeted by keyword', icon: Search },
  DISPLAY: { label: 'Display', hint: 'Image ads across the Display Network, one ad group', icon: LayoutGrid },
  PERFORMANCE_MAX: { label: 'Performance Max', hint: 'Auto-placed across Search, Display, YouTube & more', icon: Sparkles },
  DEMAND_GEN: { label: 'Demand Gen', hint: 'Image + text ads across Discover, Gmail & YouTube feeds', icon: ImageIcon },
};

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1] ?? '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function CampaignSetup() {
  const { runId } = useParams<{ runId: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const { data: run, isLoading } = useGetRun(runId!, { query: { enabled: !!runId } });
  const { data: intradaySchedule } = useGetRunIntradaySchedule(runId!, { query: { enabled: !!runId } });
  const { data: accountBudget, isLoading: loadingBudget } = useGetAccountBudget();
  const createCampaignMut = useCreateCampaign();
  const updateAllocationsMut = useUpdateCampaignAllocations();
  const updateTargetingMut = useUpdateCampaignTargeting();
  const updateCreativeMut = useUpdateCampaignCreative();
  const uploadAssetMut = useUploadCampaignAsset();
  const generateCreativeMut = useGenerateCreativeCopy();
  const fetchImageMut = useFetchCreativeImage();
  const generateImageMut = useGenerateCreativeImage();
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  const [applyingImageId, setApplyingImageId] = useState<string | null>(null);
  const [manualImageUrl, setManualImageUrl] = useState('');
  const { data: financeImages } = useListCreativeImages(undefined, { query: { enabled: imagePickerOpen } });

  const [adType, setAdType] = useState<AdType>(AdType.SEARCH);
  const [campaignName, setCampaignName] = useState('');
  const [totalBudget, setTotalBudget] = useState<number>(1000);
  const [allocations, setAllocations] = useState<AllocationState[]>([]);

  const [geoTargets, setGeoTargets] = useState<string[]>(DEFAULT_GEO_TARGETS);
  const [deviceAdjustPct, setDeviceAdjustPct] = useState({ mobile: 0, desktop: 0, tablet: 0 });
  const [scheduleDays, setScheduleDays] = useState<string[]>([]);
  const [scheduleStartHour, setScheduleStartHour] = useState(9);
  const [scheduleEndHour, setScheduleEndHour] = useState(21);
  // When the run has intraday demand data, restrict serving to its peak hours by default.
  const [useIntradaySchedule, setUseIntradaySchedule] = useState(true);
  // 'auto' = demand-threshold windows (from the API); 'topN' = serve only the N busiest hours.
  const [scheduleMode, setScheduleMode] = useState<'auto' | 'topN'>('auto');
  const [topHoursCount, setTopHoursCount] = useState(6);
  const hasIntraday = !!intradaySchedule?.has_data && (intradaySchedule?.blocks.length ?? 0) > 0;

  const dow = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;

  // The N highest-demand hours (may be scattered), merged into contiguous
  // windows, capped at Google Ads' 6-entries-per-day limit by closing the
  // smallest gaps first.
  const topHourWindows = (() => {
    if (!intradaySchedule?.hourly?.length) return [] as Array<{ start_hour: number; end_hour: number }>;
    const n = Math.max(1, Math.min(24, topHoursCount));
    const picked = [...intradaySchedule.hourly]
      .sort((a, b) => b.score - a.score || a.hour - b.hour)
      .slice(0, n)
      .map((h) => h.hour)
      .sort((a, b) => a - b);
    let windows: Array<{ start_hour: number; end_hour: number }> = [];
    for (const h of picked) {
      const last = windows[windows.length - 1];
      if (last && last.end_hour === h) last.end_hour = h + 1;
      else windows.push({ start_hour: h, end_hour: h + 1 });
    }
    while (windows.length > 6) {
      let bestI = 0;
      let bestGap = Infinity;
      for (let i = 0; i < windows.length - 1; i++) {
        const gap = windows[i + 1].start_hour - windows[i].end_hour;
        if (gap < bestGap) { bestGap = gap; bestI = i; }
      }
      windows[bestI].end_hour = windows[bestI + 1].end_hour;
      windows.splice(bestI + 1, 1);
    }
    return windows;
  })();
  const topHourBlocks = topHourWindows.flatMap((w) =>
    dow.map((d) => ({ day_of_week: d as AdScheduleBlockDayOfWeek, start_hour: w.start_hour, end_hour: w.end_hour })),
  );
  const topHourActiveHours = new Set(topHourWindows.flatMap((w) => {
    const hs: number[] = [];
    for (let h = w.start_hour; h < w.end_hour; h++) hs.push(h);
    return hs;
  }));

  // Display / Performance Max creative
  // Google Ads business-name asset caps at 25 chars — the short brand name, not the legal entity.
  const [businessName, setBusinessName] = useState('Growth Console');
  const [headlines, setHeadlines] = useState<string[]>(['', '', '']);
  const [longHeadlines, setLongHeadlines] = useState<string[]>(['']);
  const [descriptions, setDescriptions] = useState<string[]>(['', '']);
  const [finalUrl, setFinalUrl] = useState('https://example.com');
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const marketingInputRef = useRef<HTMLInputElement>(null);
  const squareInputRef = useRef<HTMLInputElement>(null);

  const handleGenerateCreative = () => {
    if (!runId) return;
    generateCreativeMut.mutate(
      { runId, data: { ad_type: adType as 'DISPLAY' | 'PERFORMANCE_MAX' | 'DEMAND_GEN' } },
      {
        onSuccess: (copy) => {
          setBusinessName(copy.business_name);
          setHeadlines(copy.headlines.length ? copy.headlines : ['', '', '']);
          setLongHeadlines(
            adType === 'DEMAND_GEN'
              ? ['']
              : copy.long_headlines.length ? copy.long_headlines : [''],
          );
          setDescriptions(copy.descriptions.length ? copy.descriptions : ['', '']);
          toast(
            copy.validation_warnings.length
              ? { title: 'Generated with warnings', description: copy.validation_warnings.join('; '), variant: 'destructive' }
              : { title: 'Creative generated', description: 'Review and edit before saving.', className: 'bg-emerald-500 text-white border-none' },
          );
        },
        onError: (err: any) => {
          toast({ title: 'Generation failed', description: err.message, variant: 'destructive' });
        },
      },
    );
  };

  // Initialize allocations when run is loaded — proportional to Supabase's
  // delhi_volume per keyword, with a 5% floor, matching the same formula the
  // backend uses when computing allocation defaults (see campaigns.ts).
  useEffect(() => {
    if (run && allocations.length === 0) {
      const kwCount = run.keywords.length;
      if (kwCount > 0) {
        const FLOOR_PCT = 5;
        const totalVol = run.keywords.reduce((sum, kw) => sum + (kw.delhi_volume || 0), 0) || 1;
        const remaining = 100 - FLOOR_PCT * kwCount;

        const proposed = run.keywords.map(kw => ({
          keyword: kw.keyword,
          ad_group_name: `Ad Group - ${kw.keyword}`,
          pct_of_total: Math.max(FLOOR_PCT, FLOOR_PCT + (kw.delhi_volume / totalVol) * remaining),
          match_type: BudgetAllocationMatchType.BROAD,
        }));

        // Normalize to exactly 100% (rounding/floor clamping can drift it slightly)
        const sum = proposed.reduce((a, p) => a + p.pct_of_total, 0);
        if (Math.abs(sum - 100) > 0.01) {
          const scale = 100 / sum;
          proposed.forEach(p => { p.pct_of_total = p.pct_of_total * scale; });
        }

        setAllocations(proposed);
        setCampaignName(`${run.id.split('-')[0]} Campaign`);
      }
    }
  }, [run, allocations.length]);

  const handleSliderChange = (idx: number, newValueStr: string) => {
    let newValue = parseFloat(newValueStr);
    if (isNaN(newValue)) return;
    if (newValue < 0) newValue = 0;
    if (newValue > 100) newValue = 100;

    setAllocations(prev => {
      const next = [...prev];
      const oldVal = next[idx].pct_of_total;
      next[idx].pct_of_total = newValue;

      const remainderOld = 100 - oldVal;
      const remainderNew = 100 - newValue;

      if (remainderOld === 0) {
         // Previous was 100%, now we need to distribute the remainder evenly
         const share = remainderNew / (next.length - 1);
         for(let i=0; i < next.length; i++) {
             if(i !== idx) next[i].pct_of_total = share;
         }
      } else {
         for(let i=0; i < next.length; i++) {
             if(i !== idx) {
                 next[i].pct_of_total = (next[i].pct_of_total / remainderOld) * remainderNew;
             }
         }
      }
      return next;
    });
  };

  const handleMatchTypeChange = (idx: number, matchType: BudgetAllocationMatchType) => {
    setAllocations(prev => prev.map((a, i) => (i === idx ? { ...a, match_type: matchType } : a)));
  };

  const toggleGeoTarget = (city: string) => {
    setGeoTargets(prev => (prev.includes(city) ? prev.filter(c => c !== city) : [...prev, city]));
  };

  const toggleScheduleDay = (day: string) => {
    setScheduleDays(prev => (prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]));
  };

  const updateListItem = (list: string[], setList: (v: string[]) => void, i: number, val: string) => {
    const next = [...list];
    next[i] = val;
    setList(next);
  };
  const removeListItem = (list: string[], setList: (v: string[]) => void, i: number) => {
    const next = [...list];
    next.splice(i, 1);
    setList(next);
  };
  const addListItem = (list: string[], setList: (v: string[]) => void) => setList([...list, '']);

  // One image per slot (marketing / square / logo) for v1 — picking a new
  // file for a slot replaces whatever was already selected there.
  const handlePickImage = (assetType: CampaignAssetInputAssetType, file: File | undefined) => {
    if (!file) return;
    setPendingImages(prev => [
      ...prev.filter(p => p.assetType !== assetType),
      { assetType, file, previewUrl: URL.createObjectURL(file) },
    ]);
  };

  const removePendingImage = (assetType: CampaignAssetInputAssetType) => {
    setPendingImages(prev => prev.filter(p => p.assetType !== assetType));
  };

  type Blob64 = { data: string; mime_type: string };
  const uri = (b: Blob64) => `data:${b.mime_type};base64,${b.data}`;

  // Fill the marketing (1.91:1) + square (1:1) slots. A designed slide is
  // letterboxed into the landscape slot so its headline isn't cropped off; a
  // photo is cover-cropped. If both a scene photo and a slide are available,
  // the photo takes the landscape slot and the slide takes the square.
  const applyImages = async (
    tag: string,
    opts: { marketing?: Blob64; marketingFit?: 'cover' | 'contain'; square?: Blob64; squareFit?: 'cover' | 'contain' },
  ) => {
    if (opts.marketing) {
      handlePickImage(
        CampaignAssetInputAssetType.MARKETING_IMAGE,
        await fitToFile(uri(opts.marketing), 1200, 628, `${tag}-landscape.jpg`, opts.marketingFit ?? 'cover'),
      );
    }
    if (opts.square) {
      handlePickImage(
        CampaignAssetInputAssetType.SQUARE_MARKETING_IMAGE,
        await fitToFile(uri(opts.square), 1200, 1200, `${tag}-square.jpg`, opts.squareFit ?? 'cover'),
      );
    }
  };

  // Browse-a-post picker: `kind` says whether the chosen URL is the AI scene
  // (photo — cover-crop into both slots) or the rendered slide (square as-is,
  // landscape letterboxed).
  const applyFinancePostImage = async (rowId: string, url: string, kind: 'scene' | 'slide') => {
    setApplyingImageId(rowId);
    try {
      const blob = await fetchImageMut.mutateAsync({ data: { url } });
      if (kind === 'scene') {
        await applyImages(`finance-${rowId}`, { marketing: blob, square: blob });
      } else {
        await applyImages(`finance-${rowId}`, {
          marketing: blob, marketingFit: 'contain',
          square: blob, squareFit: 'cover',
        });
      }
      setImagePickerOpen(false);
      toast({ title: 'Image applied', description: 'Both image slots filled — review below.', className: 'bg-emerald-500 text-white border-none' });
    } catch (err: any) {
      toast({ title: 'Could not use that image', description: err.message, variant: 'destructive' });
    } finally {
      setApplyingImageId(null);
    }
  };

  // Run the finance post workflow: the AI scene fills the landscape slot, the
  // rendered slide fills the square slot (letterboxed landscape as a fallback).
  const generateFinanceImage = async () => {
    setApplyingImageId('generate');
    try {
      const res = await generateImageMut.mutateAsync({
        data: {
          topic: AD_TYPE_INFO[adType].label,
          keywords: (run?.keywords ?? []).map((k) => k.keyword).slice(0, 5),
        },
      });
      const scene = res.scene ?? undefined;
      const slide = res.slide ?? undefined;
      if (!scene && !slide) throw new Error('The workflow returned no image');
      await applyImages('generated', {
        marketing: scene ?? slide,
        marketingFit: scene ? 'cover' : 'contain',
        square: slide ?? scene,
        squareFit: 'cover',
      });
      setImagePickerOpen(false);
      toast({
        title: 'Image generated',
        description: scene && slide
          ? 'AI scene → marketing image, rendered slide → square. Review below.'
          : 'One image was returned and used for both slots. Review below.',
        className: 'bg-emerald-500 text-white border-none',
      });
    } catch (err: any) {
      toast({ title: 'Image generation failed', description: err.message, variant: 'destructive' });
    } finally {
      setApplyingImageId(null);
    }
  };

  const availableToSpend = accountBudget?.available_to_spend;
  const budgetExceedsAvailable =
    availableToSpend !== null && availableToSpend !== undefined && totalBudget > availableToSpend;

  const isCreative = adType !== 'SEARCH';
  const usesLongHeadline = adType === 'DISPLAY' || adType === 'PERFORMANCE_MAX';
  // Demand Gen and Performance Max fully automate placement, device and timing.
  const supportsDeviceAndSchedule = adType === 'SEARCH' || adType === 'DISPLAY';
  const usesAutomatedBidding = adType === 'PERFORMANCE_MAX' || adType === 'DEMAND_GEN';

  const handleSave = async () => {
    if (!campaignName.trim()) {
      toast({ title: 'Missing info', description: 'Campaign name is required', variant: 'destructive' });
      return;
    }
    if (isCreative) {
      if (!pendingImages.some(p => p.assetType === 'MARKETING_IMAGE') || !pendingImages.some(p => p.assetType === 'SQUARE_MARKETING_IMAGE')) {
        toast({ title: 'Missing images', description: 'A marketing image and a square marketing image are both required.', variant: 'destructive' });
        return;
      }
      // Logo is optional — the Growth Console brand logo is applied
      // automatically at staging when none is uploaded here.
    }

    try {
      // 1. Create Campaign
      const camp = await createCampaignMut.mutateAsync({
        data: {
          run_id: runId!,
          name: campaignName,
          ad_type: adType,
          bidding_strategy: usesAutomatedBidding
            ? CampaignInputBiddingStrategy.MAXIMIZE_CONVERSIONS
            : CampaignInputBiddingStrategy.MANUAL_CPC,
        }
      });

      // 2. Budget (+ per-keyword allocations for Search only)
      const mappedAllocations = adType === 'SEARCH'
        ? allocations.map(a => ({
            keyword: a.keyword,
            ad_group_name: a.ad_group_name,
            pct_of_total: a.pct_of_total,
            allocated_amount: (a.pct_of_total / 100) * totalBudget,
            match_type: a.match_type,
          }))
        : [];

      await updateAllocationsMut.mutateAsync({
        campaignId: camp.id,
        data: { total_budget: totalBudget, currency: 'INR', allocations: mappedAllocations },
      });

      // 3. Targeting (geo always; device/schedule only where supported)
      await updateTargetingMut.mutateAsync({
        campaignId: camp.id,
        data: {
          geo_targets: geoTargets,
          device_bid_modifiers: supportsDeviceAndSchedule
            ? { mobile: 1 + deviceAdjustPct.mobile / 100, desktop: 1 + deviceAdjustPct.desktop / 100, tablet: 1 + deviceAdjustPct.tablet / 100 }
            : { mobile: 1, desktop: 1, tablet: 1 },
          ad_schedule: !supportsDeviceAndSchedule
            ? []
            : (useIntradaySchedule && hasIntraday)
              ? (scheduleMode === 'topN' ? topHourBlocks : (intradaySchedule?.blocks ?? []))
              : scheduleDays.map(day => ({ day_of_week: day as AdScheduleBlockDayOfWeek, start_hour: scheduleStartHour, end_hour: scheduleEndHour })),
        },
      });

      if (isCreative) {
        // 4. Creative fields
        await updateCreativeMut.mutateAsync({
          campaignId: camp.id,
          data: {
            business_name: businessName,
            headlines: headlines.filter(h => h.trim()),
            long_headlines: longHeadlines.filter(h => h.trim()),
            descriptions: descriptions.filter(d => d.trim()),
            final_url: finalUrl,
          },
        });

        // 5. Upload images
        for (const img of pendingImages) {
          const data = await readFileAsBase64(img.file);
          await uploadAssetMut.mutateAsync({
            campaignId: camp.id,
            data: {
              asset_type: img.assetType,
              mime_type: img.file.type === 'image/png' ? CampaignAssetInputMimeType['image/png'] : CampaignAssetInputMimeType['image/jpeg'],
              file_name: img.file.name,
              data,
            },
          });
        }

        toast({ title: 'Campaign Setup Complete', description: 'Review and stage your campaign.' });
        setLocation(`/campaigns/${camp.id}/stage`);
      } else {
        toast({ title: 'Campaign Setup Complete', description: 'Now generate your ad copy.' });
        setLocation(`/campaigns/${camp.id}/ads`);
      }
    } catch (err: any) {
      toast({ title: 'Setup Failed', description: err.message, variant: 'destructive' });
    }
  };

  if (isLoading) {
    return <div className="p-12 text-center text-muted-foreground animate-pulse">Loading setup context...</div>;
  }

  const isSaving = createCampaignMut.isPending || updateAllocationsMut.isPending || updateTargetingMut.isPending
    || updateCreativeMut.isPending || uploadAssetMut.isPending;

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-32 max-w-4xl mx-auto">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link href={`/runs/${runId}`} className="hover:text-foreground flex items-center gap-1 transition-colors">
          <ArrowLeft className="w-4 h-4" /> Back to Analysis
        </Link>
        <span>/</span>
        <span>Campaign Setup</span>
      </div>

      <div>
        <h1 className="text-3xl font-bold tracking-tight">Campaign Definition</h1>
        <p className="text-muted-foreground mt-1">
          Choose an ad type, then configure targeting and budget.
        </p>
      </div>

      {/* Ad type selector */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(Object.keys(AD_TYPE_INFO) as AdType[]).map(t => {
          const info = AD_TYPE_INFO[t];
          const Icon = info.icon;
          const active = adType === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setAdType(t)}
              className={cn(
                'text-left p-5 rounded-xl border-2 transition-colors shadow-sm',
                active ? 'border-primary bg-primary/5' : 'border-card-border bg-card hover:bg-accent'
              )}
            >
              <div className={cn('w-10 h-10 rounded-full flex items-center justify-center mb-3', active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="font-bold">{info.label}</div>
              <div className="text-xs text-muted-foreground mt-1">{info.hint}</div>
            </button>
          );
        })}
      </div>

      {/* Available Google Ads balance */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm p-5 flex items-center gap-4">
        <div className="w-11 h-11 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
          <Wallet className="w-5 h-5" />
        </div>
        <div className="flex-1">
          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Available to Spend (Google Ads Account Balance)
          </div>
          {loadingBudget ? (
            <div className="text-sm text-muted-foreground mt-0.5">Loading…</div>
          ) : availableToSpend === null || availableToSpend === undefined ? (
            <div className="text-sm text-muted-foreground mt-0.5">
              No spending limit reported — this account is likely on invoiced/postpaid billing.
            </div>
          ) : (
            <div className="font-mono font-bold text-xl mt-0.5">
              {accountBudget?.currency} {availableToSpend.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </div>
          )}
        </div>
        {budgetExceedsAvailable && (
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs font-medium bg-amber-500/10 px-3 py-2 rounded-md">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Daily budget exceeds available balance
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="text-sm font-semibold">Campaign Name</label>
          <input
            type="text"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-semibold">Bidding Strategy</label>
          <div className="flex h-10 w-full rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground cursor-not-allowed items-center">
            {usesAutomatedBidding ? 'Maximize Conversions (Automated)' : 'Manual CPC (Fixed)'}
          </div>
        </div>
      </div>

      {/* Geo targeting */}
      <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
        <div className="p-6 border-b border-border bg-muted/20">
          <h2 className="text-xl font-bold flex items-center gap-2">
            <MapPin className="w-5 h-5 text-primary" />
            Location Targeting
          </h2>
          <p className="text-sm text-muted-foreground mt-1">Cities to target. Defaults to your Delhi-NCR market intelligence coverage.</p>
        </div>
        <div className="p-6 flex flex-wrap gap-2">
          {DEFAULT_GEO_TARGETS.map(city => {
            const active = geoTargets.includes(city);
            return (
              <button
                key={city}
                type="button"
                onClick={() => toggleGeoTarget(city)}
                className={cn(
                  'px-4 py-2 rounded-md text-sm font-medium border transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background text-muted-foreground border-input hover:bg-accent'
                )}
              >
                {city}
              </button>
            );
          })}
        </div>
        {geoTargets.length === 0 && (
          <div className="px-6 pb-4 text-xs text-amber-600 dark:text-amber-400">
            No cities selected — the campaign will not be geographically restricted.
          </div>
        )}
      </div>

      {/* Device bid adjustments — not available for Performance Max (fully automated) */}
      {supportsDeviceAndSchedule && (
        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border bg-muted/20">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-primary" />
              Device Bid Adjustments
            </h2>
            <p className="text-sm text-muted-foreground mt-1">Bid more or less depending on device. 0% = no change.</p>
          </div>
          <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
            {([
              { key: 'mobile' as const, label: 'Mobile', Icon: Smartphone },
              { key: 'desktop' as const, label: 'Desktop', Icon: Monitor },
              { key: 'tablet' as const, label: 'Tablet', Icon: Tablet },
            ]).map(({ key, label, Icon }) => (
              <div key={key} className="space-y-2">
                <label className="text-sm font-semibold flex items-center gap-2">
                  <Icon className="w-4 h-4 text-muted-foreground" /> {label}
                </label>
                <div className="flex items-center gap-2 bg-background border border-input rounded-md px-3 py-2 shadow-sm">
                  <input
                    type="number"
                    value={deviceAdjustPct[key]}
                    onChange={(e) =>
                      setDeviceAdjustPct(prev => ({ ...prev, [key]: Number(e.target.value) }))
                    }
                    min={-100}
                    max={900}
                    className="w-full bg-transparent font-mono font-medium outline-none"
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ad schedule — not available for Performance Max (fully automated) */}
      {supportsDeviceAndSchedule && (
        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
          <div className="p-6 border-b border-border bg-muted/20">
            <h2 className="text-xl font-bold flex items-center gap-2">
              <Clock className="w-5 h-5 text-primary" />
              Ad Schedule
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {hasIntraday
                ? "Derived from this run's intraday search demand — ads serve only during peak hours."
                : "Select days to restrict when ads run. Leave all days unchecked to run all day, every day."}
            </p>
          </div>
          <div className="p-6 space-y-4">
            {hasIntraday && (
              <>
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useIntradaySchedule}
                    onChange={(e) => setUseIntradaySchedule(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-input"
                  />
                  <span className="text-sm">
                    <span className="font-semibold">Restrict to peak-demand hours</span>
                    <span className="block text-xs text-muted-foreground mt-0.5">
                      From intraday data for {intradaySchedule!.keywords.join(', ')}.
                    </span>
                  </span>
                </label>

                {useIntradaySchedule && (
                  <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
                    {/* method */}
                    <div className="flex flex-wrap items-center gap-4 text-sm">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="radio" checked={scheduleMode === 'auto'} onChange={() => setScheduleMode('auto')} className="h-3.5 w-3.5" />
                        <span>Busiest stretch (auto)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="radio" checked={scheduleMode === 'topN'} onChange={() => setScheduleMode('topN')} className="h-3.5 w-3.5" />
                        <span>Serve only the busiest</span>
                        <input
                          type="number"
                          min={1}
                          max={24}
                          value={topHoursCount}
                          onFocus={() => setScheduleMode('topN')}
                          onChange={(e) => setTopHoursCount(Math.max(1, Math.min(24, Number(e.target.value) || 1)))}
                          className="w-14 h-8 rounded-md border border-input bg-background px-2 text-sm text-center"
                        />
                        <span>hours / day</span>
                      </label>
                    </div>

                    {(() => {
                      const activeHours = scheduleMode === 'topN'
                        ? topHourActiveHours
                        : new Set(intradaySchedule!.active_hours);
                      const serving = scheduleMode === 'topN'
                        ? topHourWindows
                        : [...intradaySchedule!.windows].sort((a, b) => a.start_hour - b.start_hour);
                      const blockCount = scheduleMode === 'topN' ? topHourBlocks.length : intradaySchedule!.blocks.length;
                      const paused: Array<{ start_hour: number; end_hour: number }> = [];
                      let cursor = 0;
                      for (const w of serving) {
                        if (w.start_hour > cursor) paused.push({ start_hour: cursor, end_hour: w.start_hour });
                        cursor = Math.max(cursor, w.end_hour);
                      }
                      if (cursor < 24) paused.push({ start_hour: cursor, end_hour: 24 });
                      const fmtRange = (s: number, e: number) => `${formatHour(s)}–${formatHour(e)}`;
                      const servingHours = [...activeHours].length;
                      return (
                        <>
                          {/* 24-hour demand bars */}
                          <div className="flex items-end gap-[3px] h-20">
                            {intradaySchedule!.hourly.map(({ hour, score }) => (
                              <div
                                key={hour}
                                className="relative flex-1 h-full flex items-end"
                                title={`${formatHour(hour)} — ${(score * 100).toFixed(0)}% of peak demand`}
                              >
                                <div
                                  className={cn('w-full rounded-sm', activeHours.has(hour) ? 'bg-primary' : 'bg-muted-foreground/25')}
                                  style={{ height: `${Math.max(4, Math.round(score * 100))}%` }}
                                />
                                {hour % 6 === 0 && (
                                  <span className="absolute -bottom-4 left-0 text-[9px] text-muted-foreground">{formatHour(hour)}</span>
                                )}
                              </div>
                            ))}
                          </div>
                          <div className="h-3" />
                          <div className="flex gap-3 text-[11px] text-muted-foreground">
                            <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-primary" /> serving</span>
                            <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-muted-foreground/25" /> paused</span>
                          </div>
                          <div className="space-y-1 text-sm">
                            <div>
                              <span className="text-primary font-semibold">Serving</span>
                              <span className="text-muted-foreground"> every day ({servingHours}h): </span>
                              {serving.length === 0
                                ? <span className="font-medium">all day</span>
                                : serving.map((w, i) => (
                                    <span key={i} className="font-medium">{i > 0 && ', '}{fmtRange(w.start_hour, w.end_hour)}</span>
                                  ))}
                            </div>
                            <div>
                              <span className="text-muted-foreground font-semibold">Paused</span>
                              <span className="text-muted-foreground"> every day ({24 - servingHours}h): </span>
                              {paused.length === 0
                                ? <span className="font-medium">never</span>
                                : paused.map((w, i) => (
                                    <span key={i} className="font-medium">{i > 0 && ', '}{fmtRange(w.start_hour, w.end_hour)}</span>
                                  ))}
                            </div>
                            <div className="text-xs text-muted-foreground pt-0.5">
                              {blockCount} Google Ads schedule entries ({serving.length} window{serving.length === 1 ? '' : 's'} × 7 days). Google serves only inside these entries and pauses the campaign the rest of the time — all times IST.
                              {scheduleMode === 'topN' && servingHours < topHoursCount && ` (${topHoursCount} requested, ${servingHours} kept — adjacent windows merged to stay within Google's 6-per-day limit.)`}
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
              </>
            )}

            {!hasIntraday && intradaySchedule && !intradaySchedule.has_data && (
              <p className="text-xs text-muted-foreground">
                No intraday demand data for this run — ads serve all day unless you set a manual schedule below.
              </p>
            )}

            {(!hasIntraday || !useIntradaySchedule) && (
            <>
            <div className="flex flex-wrap gap-2">
              {DAYS_OF_WEEK.map(day => {
                const active = scheduleDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleScheduleDay(day)}
                    className={cn(
                      'w-14 py-2 rounded-md text-sm font-medium border transition-colors',
                      active
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-input hover:bg-accent'
                    )}
                  >
                    {DAY_LABELS[day]}
                  </button>
                );
              })}
            </div>
            {scheduleDays.length > 0 && (
              <div className="flex items-center gap-3">
                <label className="text-sm text-muted-foreground">From</label>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={scheduleStartHour}
                  onChange={(e) => setScheduleStartHour(Number(e.target.value))}
                  className="w-16 h-9 rounded-md border border-input bg-background px-2 text-sm text-center"
                />
                <span className="text-sm text-muted-foreground">:00 to</span>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={scheduleEndHour}
                  onChange={(e) => setScheduleEndHour(Number(e.target.value))}
                  className="w-16 h-9 rounded-md border border-input bg-background px-2 text-sm text-center"
                />
                <span className="text-sm text-muted-foreground">:00, on selected days</span>
              </div>
            )}
            </>
            )}
          </div>
        </div>
      )}

      {isCreative ? (
        <>
          {/* Creative: business name, headlines, long headline(s), descriptions, final URL */}
          <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
            <div className="p-6 border-b border-border bg-muted/20 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-primary" />
                  Ad Creative
                </h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Generated by Gemini from this run's market data, within Google Ads limits. {adType === 'PERFORMANCE_MAX' ? '3-15 headlines, 1-5 long headlines, 2-5 descriptions.' : adType === 'DEMAND_GEN' ? '1-5 headlines (≤40 chars), 1-5 descriptions.' : '1-5 headlines, exactly 1 long headline, 1-5 descriptions.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateCreative}
                disabled={generateCreativeMut.isPending}
                className="h-9 px-4 shrink-0 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {generateCreativeMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {headlines.some(h => h.trim()) ? 'Regenerate' : 'Generate with Gemini'}
              </button>
            </div>
            <div className="p-6 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-semibold">Business Name <span className="text-xs text-muted-foreground font-normal">(max 25 chars)</span></label>
                  <input
                    type="text"
                    value={businessName}
                    maxLength={25}
                    onChange={(e) => setBusinessName(e.target.value)}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-semibold">Final URL</label>
                  <input
                    type="text"
                    value={finalUrl}
                    onChange={(e) => setFinalUrl(e.target.value)}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm"
                  />
                </div>
              </div>

              {/* Headlines */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold">Headlines <span className="text-xs text-muted-foreground font-normal">(≤30 chars each)</span></label>
                  {headlines.length < 15 && (
                    <button type="button" onClick={() => addListItem(headlines, setHeadlines)} className="text-xs font-medium text-primary hover:underline flex items-center gap-1">
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  )}
                </div>
                {headlines.map((h, i) => (
                  <div key={i} className="relative">
                    <input
                      type="text"
                      value={h}
                      maxLength={30}
                      onChange={(e) => updateListItem(headlines, setHeadlines, i, e.target.value)}
                      className={cn('flex h-9 w-full rounded-md border bg-transparent px-3 py-1 pr-20 text-sm shadow-sm', h.length > 30 ? 'border-destructive' : 'border-input')}
                    />
                    <div className="absolute right-2 top-0 bottom-0 flex items-center gap-2">
                      <span className="text-xs font-mono text-muted-foreground">{h.length}/30</span>
                      {headlines.length > 1 && (
                        <button type="button" onClick={() => removeListItem(headlines, setHeadlines, i)} className="text-muted-foreground hover:text-destructive">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Long headline(s) — not used by Demand Gen's multi-asset ad */}
              {usesLongHeadline && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold">Long Headline{adType === 'PERFORMANCE_MAX' ? 's' : ''} <span className="text-xs text-muted-foreground font-normal">(≤90 chars each)</span></label>
                  {adType === 'PERFORMANCE_MAX' && longHeadlines.length < 5 && (
                    <button type="button" onClick={() => addListItem(longHeadlines, setLongHeadlines)} className="text-xs font-medium text-primary hover:underline flex items-center gap-1">
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  )}
                </div>
                {longHeadlines.map((h, i) => (
                  <div key={i} className="relative">
                    <input
                      type="text"
                      value={h}
                      maxLength={90}
                      onChange={(e) => updateListItem(longHeadlines, setLongHeadlines, i, e.target.value)}
                      className={cn('flex h-9 w-full rounded-md border bg-transparent px-3 py-1 pr-20 text-sm shadow-sm', h.length > 90 ? 'border-destructive' : 'border-input')}
                    />
                    <div className="absolute right-2 top-0 bottom-0 flex items-center gap-2">
                      <span className="text-xs font-mono text-muted-foreground">{h.length}/90</span>
                      {adType === 'PERFORMANCE_MAX' && longHeadlines.length > 1 && (
                        <button type="button" onClick={() => removeListItem(longHeadlines, setLongHeadlines, i)} className="text-muted-foreground hover:text-destructive">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              )}

              {/* Descriptions */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold">Descriptions <span className="text-xs text-muted-foreground font-normal">(≤90 chars each)</span></label>
                  {descriptions.length < 5 && (
                    <button type="button" onClick={() => addListItem(descriptions, setDescriptions)} className="text-xs font-medium text-primary hover:underline flex items-center gap-1">
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  )}
                </div>
                {descriptions.map((d, i) => (
                  <div key={i} className="relative">
                    <textarea
                      value={d}
                      maxLength={90}
                      rows={2}
                      onChange={(e) => updateListItem(descriptions, setDescriptions, i, e.target.value)}
                      className={cn('flex w-full rounded-md border bg-transparent px-3 py-2 pr-20 text-sm shadow-sm resize-none', d.length > 90 ? 'border-destructive' : 'border-input')}
                    />
                    <div className="absolute right-2 top-2 flex items-center gap-2">
                      <span className="text-xs font-mono text-muted-foreground bg-background/80 px-1 rounded">{d.length}/90</span>
                      {descriptions.length > 1 && (
                        <button type="button" onClick={() => removeListItem(descriptions, setDescriptions, i)} className="text-muted-foreground hover:text-destructive bg-background/80 rounded">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Image assets */}
          <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
            <div className="p-6 border-b border-border bg-muted/20">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-primary" />
                Image Assets
              </h2>
              <p className="text-sm text-muted-foreground mt-1">
                Marketing image and square marketing image are required. The Growth Console
                logo is always attached automatically — it is fixed and cannot be changed.
              </p>
            </div>
            {/* Reuse a finance-post image */}
            <div className="px-6 pt-5">
              <button
                type="button"
                onClick={() => setImagePickerOpen(o => !o)}
                className="text-sm font-medium text-primary hover:underline flex items-center gap-1.5"
              >
                <ImageIcon className="w-4 h-4" />
                {imagePickerOpen ? 'Hide finance-post images' : 'Use an image from a finance post'}
              </button>

              {imagePickerOpen && (
                <div className="mt-3 rounded-lg border border-border bg-muted/20 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3 pb-2 border-b border-border">
                    <div className="text-xs text-muted-foreground">
                      Generate a new finance-styled image, or reuse one from a finance post below.
                    </div>
                    <button
                      type="button"
                      disabled={!!applyingImageId}
                      onClick={generateFinanceImage}
                      className="h-8 px-3 shrink-0 rounded-md bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {applyingImageId === 'generate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      Generate a fresh image
                    </button>
                  </div>
                  {financeImages && !financeImages.configured ? (
                    <div className="space-y-2">
                      <p className="text-xs text-muted-foreground">
                        Set the Finance Content Supabase in Settings to browse posts, or paste a finance image URL:
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={manualImageUrl}
                          onChange={(e) => setManualImageUrl(e.target.value)}
                          placeholder="https://…supabase.co/storage/v1/object/public/finance_images/…"
                          className="flex h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                        />
                        <button
                          type="button"
                          disabled={!manualImageUrl.trim() || !!applyingImageId}
                          onClick={() => applyFinancePostImage('manual', manualImageUrl.trim(), 'scene')}
                          className="h-9 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 flex items-center gap-2"
                        >
                          {applyingImageId === 'manual' && <Loader2 className="w-4 h-4 animate-spin" />}
                          Use
                        </button>
                      </div>
                    </div>
                  ) : (financeImages?.posts.length ?? 0) === 0 ? (
                    <p className="text-xs text-muted-foreground">{financeImages?.message ?? 'No finance posts found yet.'}</p>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {financeImages!.posts.slice(0, 12).map((post) => (
                        <div key={post.id} className="rounded-md border border-border bg-background overflow-hidden text-xs">
                          <div className="aspect-video bg-muted">
                            <img
                              src={post.scene_url ?? post.slide_url}
                              alt={post.topic ?? 'finance post'}
                              className="w-full h-full object-cover"
                              onError={(e) => { (e.currentTarget as HTMLImageElement).src = post.slide_url; }}
                            />
                          </div>
                          <div className="p-2 space-y-1.5">
                            <div className="font-medium truncate" title={post.subtopic ?? post.topic ?? ''}>
                              {post.subtopic ?? post.topic ?? post.id.slice(0, 8)}
                            </div>
                            <div className="flex gap-1.5">
                              {post.scene_url && (
                                <button
                                  type="button"
                                  disabled={!!applyingImageId}
                                  onClick={() => applyFinancePostImage(post.id + '-scene', post.scene_url!, 'scene')}
                                  className="flex-1 h-7 rounded bg-primary/10 text-primary font-medium hover:bg-primary/20 disabled:opacity-50 flex items-center justify-center gap-1"
                                >
                                  {applyingImageId === post.id + '-scene' ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Scene'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!!applyingImageId}
                                onClick={() => applyFinancePostImage(post.id + '-slide', post.slide_url, 'slide')}
                                className="flex-1 h-7 rounded bg-primary/10 text-primary font-medium hover:bg-primary/20 disabled:opacity-50 flex items-center justify-center gap-1"
                              >
                                {applyingImageId === post.id + '-slide' ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Slide'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    The chosen image is center-cropped to 1200×628 (marketing) and 1200×1200 (square) and fills both slots.
                  </p>
                </div>
              )}
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              {([
                { type: CampaignAssetInputAssetType.MARKETING_IMAGE, label: 'Marketing Image', hint: 'Landscape, 1.91:1 — min 600×314px', ref: marketingInputRef, required: true },
                { type: CampaignAssetInputAssetType.SQUARE_MARKETING_IMAGE, label: 'Square Marketing Image', hint: 'Square, 1:1 — min 300×300px', ref: squareInputRef, required: true },
              ]).map(({ type, label, hint, ref, required }) => {
                const pending = pendingImages.find(p => p.assetType === type);
                return (
                  <div key={type} className="space-y-2">
                    <label className="text-sm font-semibold flex items-center gap-1">
                      {label} {required && <span className="text-destructive">*</span>}
                    </label>
                    <p className="text-xs text-muted-foreground">{hint}</p>
                    <input
                      ref={ref}
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => handlePickImage(type, e.target.files?.[0])}
                    />
                    {pending ? (
                      <div className="relative rounded-md overflow-hidden border border-input aspect-square bg-muted">
                        <img src={pending.previewUrl} alt={label} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removePendingImage(type)}
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-background/90 flex items-center justify-center text-muted-foreground hover:text-destructive shadow-sm"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => ref.current?.click()}
                        className="w-full aspect-square rounded-md border-2 border-dashed border-input hover:border-primary hover:bg-accent transition-colors flex flex-col items-center justify-center gap-2 text-muted-foreground"
                      >
                        <ImageIcon className="w-6 h-6" />
                        <span className="text-xs font-medium">Upload</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Budget (single, no per-keyword split) */}
          <div className="bg-card border border-card-border rounded-xl shadow-sm p-6 flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-primary" />
                Daily Budget
              </h2>
              <p className="text-sm text-muted-foreground mt-1">One shared budget for this ad group / asset group.</p>
            </div>
            <div className="flex items-center gap-2 bg-background border border-input rounded-md px-3 py-1 shadow-sm">
              <DollarSign className="w-4 h-4 text-muted-foreground" />
              <input
                type="number"
                value={totalBudget}
                onChange={(e) => setTotalBudget(Number(e.target.value))}
                className="w-24 bg-transparent font-mono font-medium outline-none text-right"
                min="100"
              />
              <span className="text-sm font-semibold text-muted-foreground">INR / day</span>
            </div>
          </div>
        </>
      ) : (
        /* Budget allocation — Search only */
        <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden mt-8">
          <div className="p-6 border-b border-border bg-muted/20 flex flex-col md:flex-row justify-between md:items-center gap-4">
            <div>
              <h2 className="text-xl font-bold flex items-center gap-2">
                <Calculator className="w-5 h-5 text-primary" />
                Budget Allocation
              </h2>
              <p className="text-sm text-muted-foreground mt-1">Adjust percentages; the system re-normalizes automatically to 100%.</p>
            </div>
            <div className="flex items-center gap-2 bg-background border border-input rounded-md px-3 py-1 shadow-sm">
              <DollarSign className="w-4 h-4 text-muted-foreground" />
              <input
                type="number"
                value={totalBudget}
                onChange={(e) => setTotalBudget(Number(e.target.value))}
                className="w-24 bg-transparent font-mono font-medium outline-none text-right"
                min="100"
              />
              <span className="text-sm font-semibold text-muted-foreground">INR / day</span>
            </div>
          </div>

          <div className="divide-y divide-border">
            {allocations.map((alloc, i) => {
              const rawAmt = (alloc.pct_of_total / 100) * totalBudget;
              return (
                <div key={alloc.keyword} className="p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                  <div className="md:col-span-3">
                    <div className="font-semibold text-foreground">{alloc.keyword}</div>
                    <div className="text-xs text-muted-foreground mt-0.5 truncate">{alloc.ad_group_name}</div>
                  </div>

                  <div className="md:col-span-2">
                    <select
                      value={alloc.match_type}
                      onChange={(e) => handleMatchTypeChange(i, e.target.value as BudgetAllocationMatchType)}
                      title={MATCH_TYPE_INFO[alloc.match_type].hint}
                      className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm font-medium"
                    >
                      {(Object.keys(MATCH_TYPE_INFO) as BudgetAllocationMatchType[]).map(mt => (
                        <option key={mt} value={mt}>{MATCH_TYPE_INFO[mt].label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-4 flex items-center gap-4">
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="0.1"
                      value={alloc.pct_of_total}
                      onChange={(e) => handleSliderChange(i, e.target.value)}
                      className="w-full h-2 bg-muted rounded-lg appearance-none cursor-pointer accent-primary"
                    />
                    <div className="w-16 text-right font-mono font-medium text-sm">
                      {alloc.pct_of_total.toFixed(1)}%
                    </div>
                  </div>

                  <div className="md:col-span-3 text-right">
                    <div className="text-sm text-muted-foreground uppercase tracking-wider font-semibold mb-0.5">Allocation</div>
                    <div className="font-mono font-bold text-primary">₹{rawAmt.toFixed(2)}</div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="p-4 bg-muted/30 border-t border-border flex justify-between items-center text-sm font-medium">
            <span className="text-muted-foreground">Total Check</span>
            <span className="font-mono">
              {allocations.reduce((acc, curr) => acc + curr.pct_of_total, 0).toFixed(0)}%
            </span>
          </div>
        </div>
      )}

      <div className="flex justify-end pt-4">
        <button
          onClick={handleSave}
          disabled={isSaving}
          className="bg-primary text-primary-foreground hover:bg-primary/90 px-6 py-3 rounded-md font-medium flex items-center gap-2 transition-colors disabled:opacity-50 text-lg shadow-md"
        >
          {isSaving && <Loader2 className="w-5 h-5 animate-spin" />}
          Save & Continue <ArrowRight className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}
