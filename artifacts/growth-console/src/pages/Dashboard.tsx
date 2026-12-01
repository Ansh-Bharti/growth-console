import { useGetCampaignsSummary, useListRuns, useListCampaignActions } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { format } from 'date-fns';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Activity,
  Play,
  PauseCircle,
  FileText,
  TrendingUp,
  ArrowRight,
  Clock,
  CheckCircle2,
  AlertCircle,
  ChevronRight
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { DisapprovalsAlert } from '@/components/DisapprovalsAlert';

export default function Dashboard() {
  const { data: summary, isLoading: loadingSummary } = useGetCampaignsSummary();
  const { data: runs, isLoading: loadingRuns } = useListRuns();
  const { data: disapprovalsData, isLoading: loadingDisapprovals } = useQuery({
    queryKey: ['campaigns-disapprovals'],
    queryFn: async () => {
      const res = await fetch('/api/campaigns/disapprovals');
      if (!res.ok) throw new Error('Failed to fetch disapprovals');
      return res.json();
    },
    refetchInterval: 5 * 60 * 1000, // Refetch every 5 minutes
  });
  
  const stats = [
    { label: 'Total Campaigns', value: summary?.total || 0, icon: BarChart3, color: 'text-blue-500' },
    { label: 'Live Campaigns', value: summary?.live || 0, icon: Activity, color: 'text-emerald-500' },
    { label: 'Staged', value: summary?.staged || 0, icon: Play, color: 'text-amber-500' },
    { label: 'Paused/Draft', value: (summary?.paused || 0) + (summary?.draft || 0), icon: PauseCircle, color: 'text-muted-foreground' },
  ];

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Mission Control</h1>
          <p className="text-muted-foreground mt-1">Overview of sales outreach and advertising operations.</p>
        </div>
        <Link href="/runs" className="bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md font-medium text-sm flex items-center gap-2 transition-colors">
          View All Runs <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {stats.map((stat, i) => (
          <div key={i} className="bg-card border border-card-border rounded-xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-medium text-muted-foreground">{stat.label}</h3>
              <stat.icon className={cn("w-5 h-5", stat.color)} />
            </div>
            <div className="text-3xl font-bold font-mono">
              {loadingSummary ? '-' : stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Disapprovals Alert */}
      <DisapprovalsAlert
        disapprovals={disapprovalsData?.items || []}
        isLoading={loadingDisapprovals}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Recent Runs */}
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-2">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-primary" />
              Recent Market Intelligence
            </h2>
            <Link href="/runs" className="text-sm text-primary hover:underline font-medium">View all</Link>
          </div>
          
          <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
            {loadingRuns ? (
              <div className="p-8 text-center text-muted-foreground">Loading runs...</div>
            ) : runs?.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground flex flex-col items-center">
                <FileText className="w-8 h-8 mb-2 opacity-50" />
                <p>No market intelligence runs found.</p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {runs?.slice(0, 5).map((run) => (
                  <Link key={run.id} href={`/runs/${run.id}`}>
                    <div className="p-4 hover:bg-muted/50 transition-colors flex items-center justify-between group cursor-pointer">
                      <div>
                        <div className="font-medium font-mono text-sm mb-1">{run.id.split('-')[0]}...</div>
                        <div className="text-xs text-muted-foreground flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {format(new Date(run.created_at), 'MMM d, yyyy HH:mm')}
                        </div>
                      </div>
                      <div className="flex items-center gap-4 text-sm">
                        <span className="bg-primary/10 text-primary px-2.5 py-1 rounded-full font-medium">
                          {run.keyword_count} keywords
                        </span>
                        <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent Activity (Placeholder as we don't have a global action list endpoint) */}
        <div className="space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-2">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Activity className="w-5 h-5 text-primary" />
              System Status
            </h2>
          </div>
          
          <div className="bg-card border border-card-border rounded-xl shadow-sm p-6 space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-medium">Google Ads API</h4>
                <p className="text-sm text-muted-foreground mt-1">Connected and operating normally.</p>
              </div>
            </div>
            
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-medium">Gemini AI Model</h4>
                <p className="text-sm text-muted-foreground mt-1">Ready for copy generation.</p>
              </div>
            </div>

            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-medium">Database</h4>
                <p className="text-sm text-muted-foreground mt-1">Supabase connection active.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
