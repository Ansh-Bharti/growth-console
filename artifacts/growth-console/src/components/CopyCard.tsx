import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Plus,
  Trash2,
  Loader2,
  Save,
  CheckCircle2,
  Wand2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import {
  useUpdateAdCopy,
  getListAdCopyQueryKey,
  type AdCopy,
} from '@workspace/api-client-react';

interface CopyCardProps {
  copy: AdCopy;
  /** Optional: show the keyword label more prominently as an ad-group name */
  adGroupName?: string;
}

export function CopyCard({ copy, adGroupName }: CopyCardProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [headlines, setHeadlines] = useState<string[]>(copy.headlines || ['', '', '']);
  const [descriptions, setDescriptions] = useState<string[]>(copy.descriptions || ['', '']);
  const updateMut = useUpdateAdCopy();

  useEffect(() => {
    setHeadlines(copy.headlines || ['', '', '']);
    setDescriptions(copy.descriptions || ['', '']);
  }, [copy]);

  const handleSave = () => {
    updateMut.mutate(
      { copyId: copy.id, data: { headlines, descriptions } },
      {
        onSuccess: () => {
          toast({ title: 'Saved', description: `Updated copy for ${copy.keyword}` });
          queryClient.invalidateQueries({ queryKey: getListAdCopyQueryKey(copy.run_id) });
        },
        onError: (err: any) => {
          toast({ title: 'Save failed', description: err.message, variant: 'destructive' });
        },
      }
    );
  };

  const updateItem = (arr: string[], setArr: (v: string[]) => void, index: number, val: string) => {
    const next = [...arr];
    next[index] = val;
    setArr(next);
  };

  const removeItem = (arr: string[], setArr: (v: string[]) => void, index: number) => {
    const next = [...arr];
    next.splice(index, 1);
    setArr(next);
  };

  const addItem = (arr: string[], setArr: (v: string[]) => void) => setArr([...arr, '']);

  const hValid = headlines.length >= 3 && headlines.every((h) => h.length > 0 && h.length <= 30);
  const dValid = descriptions.length >= 2 && descriptions.every((d) => d.length > 0 && d.length <= 90);
  const isChanged =
    JSON.stringify(headlines) !== JSON.stringify(copy.headlines) ||
    JSON.stringify(descriptions) !== JSON.stringify(copy.descriptions);

  return (
    <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden flex flex-col">
      <div className="p-4 border-b border-border flex items-center justify-between bg-muted/20">
        <div>
          <h3 className="font-bold text-lg text-foreground">{copy.keyword}</h3>
          {adGroupName && adGroupName !== copy.keyword && (
            <div className="text-xs text-muted-foreground mt-0.5">Ad Group: {adGroupName}</div>
          )}
        </div>
        {copy.validation_warnings && copy.validation_warnings.length > 0 && (
          <div className="flex items-center gap-1.5 text-xs text-amber-500 font-medium bg-amber-500/10 px-2 py-1 rounded-md">
            <AlertTriangle className="w-3.5 h-3.5" /> Validation Warnings
          </div>
        )}
      </div>

      <div className="p-5 space-y-6 flex-1">
        {/* Headlines */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              Headlines{' '}
              <span className="text-[10px] bg-muted px-1.5 rounded">{headlines.length}</span>
            </h4>
            {headlines.length < 3 && (
              <span className="text-xs text-destructive">Need at least 3</span>
            )}
          </div>
          <div className="space-y-2">
            {headlines.map((h, i) => (
              <div key={i} className="relative group">
                <input
                  type="text"
                  value={h}
                  onChange={(e) => updateItem(headlines, setHeadlines, i, e.target.value)}
                  placeholder="Headline..."
                  className={cn(
                    'flex h-9 w-full rounded-md border bg-transparent px-3 py-1 pr-16 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                    h.length > 30
                      ? 'border-destructive focus-visible:ring-destructive'
                      : 'border-input'
                  )}
                />
                <div className="absolute right-2 top-0 bottom-0 flex items-center gap-2">
                  <span
                    className={cn(
                      'text-xs font-mono',
                      h.length > 30 ? 'text-destructive font-bold' : 'text-muted-foreground'
                    )}
                  >
                    {h.length}/30
                  </span>
                  <button
                    onClick={() => removeItem(headlines, setHeadlines, i)}
                    className="text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          {headlines.length < 15 && (
            <button
              onClick={() => addItem(headlines, setHeadlines)}
              className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Add Headline
            </button>
          )}
        </div>

        {/* Descriptions */}
        <div className="space-y-3 pt-4 border-t border-border">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              Descriptions{' '}
              <span className="text-[10px] bg-muted px-1.5 rounded">{descriptions.length}</span>
            </h4>
            {descriptions.length < 2 && (
              <span className="text-xs text-destructive">Need at least 2</span>
            )}
          </div>
          <div className="space-y-2">
            {descriptions.map((d, i) => (
              <div key={i} className="relative group">
                <textarea
                  value={d}
                  onChange={(e) => updateItem(descriptions, setDescriptions, i, e.target.value)}
                  placeholder="Description..."
                  rows={2}
                  className={cn(
                    'flex w-full rounded-md border bg-transparent px-3 py-2 pr-16 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none',
                    d.length > 90
                      ? 'border-destructive focus-visible:ring-destructive'
                      : 'border-input'
                  )}
                />
                <div className="absolute right-2 top-2 flex flex-col items-end gap-2">
                  <span
                    className={cn(
                      'text-xs font-mono bg-background/80 px-1 rounded',
                      d.length > 90 ? 'text-destructive font-bold' : 'text-muted-foreground'
                    )}
                  >
                    {d.length}/90
                  </span>
                  <button
                    onClick={() => removeItem(descriptions, setDescriptions, i)}
                    className="text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity bg-background/80 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          {descriptions.length < 4 && (
            <button
              onClick={() => addItem(descriptions, setDescriptions)}
              className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Add Description
            </button>
          )}
        </div>

        {/* Warnings */}
        {copy.validation_warnings && copy.validation_warnings.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/20 rounded-md p-3">
            <h5 className="text-xs font-bold text-amber-600 dark:text-amber-400 mb-1">Warnings:</h5>
            <ul className="text-xs text-amber-600/80 dark:text-amber-400/80 list-disc list-inside space-y-0.5">
              {copy.validation_warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="p-4 bg-muted/30 border-t border-border flex items-center justify-between">
        <div className="text-xs text-muted-foreground">
          {!hValid || !dValid ? (
            <span className="text-destructive flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Fix errors to save
            </span>
          ) : isChanged ? (
            <span className="text-primary font-medium flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Unsaved changes
            </span>
          ) : (
            <span className="text-emerald-500 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Up to date
            </span>
          )}
        </div>
        <button
          onClick={handleSave}
          disabled={!hValid || !dValid || !isChanged || updateMut.isPending}
          className="bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-1.5 rounded-md font-medium text-sm flex items-center gap-2 transition-colors disabled:opacity-50"
        >
          {updateMut.isPending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          Save
        </button>
      </div>
    </div>
  );
}

/** Placeholder card shown when no copy exists yet for a keyword */
export function EmptyCopyCard({
  keyword,
  adGroupName,
  onGenerate,
  isGenerating,
}: {
  keyword: string;
  adGroupName?: string;
  onGenerate: () => void;
  isGenerating: boolean;
}) {
  return (
    <div className="bg-card border border-card-border border-dashed rounded-xl p-8 flex flex-col items-center justify-center gap-3 text-center">
      <Wand2 className="w-8 h-8 text-muted-foreground" />
      <div>
        <div className="font-semibold">{keyword}</div>
        {adGroupName && adGroupName !== keyword && (
          <div className="text-xs text-muted-foreground mt-0.5">{adGroupName}</div>
        )}
      </div>
      <p className="text-sm text-muted-foreground">No ad copy generated yet</p>
      <button
        onClick={onGenerate}
        disabled={isGenerating}
        className="bg-secondary text-secondary-foreground hover:bg-secondary/80 px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
      >
        {isGenerating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
        Generate Ads
      </button>
    </div>
  );
}
