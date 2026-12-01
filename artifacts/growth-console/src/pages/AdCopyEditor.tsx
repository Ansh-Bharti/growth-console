import { useParams, Link } from 'wouter';
import { 
  useListAdCopy, 
  useGenerateAdCopy,
} from '@workspace/api-client-react';
import { 
  ArrowLeft, 
  Wand2, 
  Loader2,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useQueryClient } from '@tanstack/react-query';
import { getListAdCopyQueryKey } from '@workspace/api-client-react';
import { CopyCard } from '@/components/CopyCard';

export default function AdCopyEditor() {
  const { runId } = useParams<{ runId: string }>();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  const { data: copyList, isLoading } = useListAdCopy(runId!, { query: { enabled: !!runId } });
  const generateMut = useGenerateAdCopy();

  const handleGenerate = () => {
    generateMut.mutate({ runId: runId! }, {
      onSuccess: () => {
        toast({ title: 'Ads Generated', description: 'Gemini has drafted your ad copy.' });
        queryClient.invalidateQueries({ queryKey: getListAdCopyQueryKey(runId!) });
      },
      onError: (err: any) => {
        toast({ title: 'Generation failed', description: err.message, variant: 'destructive' });
      }
    });
  };

  if (isLoading) {
    return <div className="p-12 text-center text-muted-foreground animate-pulse">Loading ad copy...</div>;
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-32">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link href={`/runs/${runId}`} className="hover:text-foreground flex items-center gap-1 transition-colors">
          <ArrowLeft className="w-4 h-4" /> Back to Analysis
        </Link>
        <span>/</span>
        <span>Ad Copy</span>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">RSA Copy Editor</h1>
          <p className="text-muted-foreground mt-1">
            Craft responsive search ads. Limits: Headlines (30), Descriptions (90).
          </p>
        </div>
        
        <button 
          onClick={handleGenerate}
          disabled={generateMut.isPending}
          className="bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
        >
          {generateMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          Generate via Gemini
        </button>
      </div>

      {!copyList || copyList.length === 0 ? (
        <div className="bg-card border border-border border-dashed rounded-xl p-16 text-center space-y-4">
          <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
            <Wand2 className="w-8 h-8 text-muted-foreground" />
          </div>
          <h3 className="text-xl font-semibold">No Ad Copy Found</h3>
          <p className="text-muted-foreground max-w-md mx-auto">
            Click generate to use Gemini AI to draft responsive search ads based on your market intelligence data.
          </p>
          <button 
            onClick={handleGenerate}
            disabled={generateMut.isPending}
            className="bg-secondary text-secondary-foreground hover:bg-secondary/80 px-4 py-2 rounded-md font-medium inline-flex items-center gap-2 transition-colors"
          >
            {generateMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            Generate Drafts
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {copyList.map((copy) => (
            <CopyCard key={copy.id} copy={copy} />
          ))}
        </div>
      )}
    </div>
  );
}
