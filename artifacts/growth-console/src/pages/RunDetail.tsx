import { useParams, Link } from 'wouter';
import { useGetRun } from '@workspace/api-client-react';
import { format } from 'date-fns';
import { 
  ArrowLeft,
  ArrowRight,
  BarChart3, 
  TrendingUp, 
  TrendingDown, 
  Minus,
  MapPin,
  Map,
  Calendar,
  Clock,
  PenTool
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  Tooltip
} from 'recharts';

// 0 -> "12 AM", 13 -> "1 PM" — IST hour label
function formatHour(h: number): string {
  const period = h < 12 ? 'AM' : 'PM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${period}`;
}

export default function RunDetail() {
  const { runId } = useParams<{ runId: string }>();
  const { data: run, isLoading } = useGetRun(runId!, { query: { enabled: !!runId } });

  if (isLoading) {
    return <div className="p-8 text-center text-muted-foreground animate-pulse">Loading analysis...</div>;
  }

  if (!run) {
    return <div className="p-8 text-center text-destructive">Run not found.</div>;
  }

  const getTrendIcon = (direction?: string, className?: string) => {
    if (direction === 'rising') return <TrendingUp className={cn("text-emerald-500", className)} />;
    if (direction === 'falling') return <TrendingDown className={cn("text-destructive", className)} />;
    return <Minus className={cn("text-muted-foreground", className)} />;
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-20">
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <Link href="/runs" className="hover:text-foreground flex items-center gap-1 transition-colors">
          <ArrowLeft className="w-4 h-4" /> Back to Runs
        </Link>
        <span>/</span>
        <span className="font-mono">{run.id}</span>
      </div>

      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Market Analysis</h1>
          <p className="text-muted-foreground mt-1 flex items-center gap-2">
            <Calendar className="w-4 h-4" />
            {format(new Date(run.created_at), 'MMMM d, yyyy — HH:mm')}
          </p>
        </div>
        <div className="flex gap-3">
          <Link href={`/runs/${run.id}/copy`} className="bg-secondary text-secondary-foreground hover:bg-secondary/80 px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors">
            <PenTool className="w-4 h-4" /> Ad Copy
          </Link>
          <Link href={`/runs/${run.id}/campaign`} className="bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md font-medium flex items-center gap-2 transition-colors">
            Setup Campaign <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {run.strategist_report && (
        <div className="bg-primary/5 border border-primary/20 rounded-xl p-6 relative overflow-hidden">
          <div className="absolute top-0 left-0 w-1 h-full bg-primary" />
          <h3 className="font-semibold text-primary mb-2 flex items-center gap-2">
            <BarChart3 className="w-5 h-5" />
            Strategist Insight
          </h3>
          <p className="text-sm leading-relaxed text-foreground/80 whitespace-pre-wrap font-medium">
            {run.strategist_report}
          </p>
        </div>
      )}

      <div className="space-y-4">
        <h2 className="text-xl font-bold tracking-tight">Keyword Intelligence</h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {run.keywords.map((kw, idx) => (
            <div key={idx} className="bg-card border border-card-border rounded-xl p-5 shadow-sm space-y-6">
              
              <div className="flex justify-between items-start">
                <div>
                  <h3 className="text-lg font-bold text-foreground">{kw.keyword}</h3>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-2xl font-mono tracking-tighter">{kw.trend_score.toFixed(1)}</span>
                    {getTrendIcon(kw.trend_direction, "w-5 h-5")}
                  </div>
                </div>
                <div className="flex gap-6 text-right">
                  {kw.peak_demand_hour != null && (
                    <div>
                      <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold flex items-center gap-1 justify-end">
                        <Clock className="w-3 h-3" /> Peak Hour
                      </div>
                      <div className="font-mono font-medium">{formatHour(kw.peak_demand_hour)}</div>
                    </div>
                  )}
                  <div>
                    <div className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">Delhi Vol.</div>
                    <div className="font-mono font-medium">{kw.delhi_volume.toLocaleString()}</div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {/* Area Demand */}
                {kw.area_demand && kw.area_demand.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1">
                      <MapPin className="w-3 h-3" /> Area Demand
                    </div>
                    <div className="space-y-1.5">
                      {kw.area_demand.map((area, i) => (
                        <div key={i} className="flex justify-between items-center text-sm">
                          <span className="truncate pr-2">{area.area}</span>
                          <span className="font-mono text-muted-foreground">{area.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* City Demand */}
                {kw.city_demand && kw.city_demand.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1">
                      <Map className="w-3 h-3" /> City Distribution
                    </div>
                    <div className="space-y-1.5">
                      {kw.city_demand.map((city, i) => (
                        <div key={i} className="flex justify-between items-center text-sm">
                          <span className="truncate pr-2">{city.city}</span>
                          <span className="font-mono text-muted-foreground">{city.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Volume Cascade Chart */}
              {kw.volume_cascade && kw.volume_cascade.length > 0 && (
                <div className="pt-4 border-t border-border">
                  <div className="text-xs font-semibold text-muted-foreground uppercase mb-3">Volume Trend (6mo)</div>
                  <div className="h-24 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={kw.volume_cascade} margin={{ top: 5, right: 0, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id={`colorVol-${idx}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.3}/>
                            <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0}/>
                          </linearGradient>
                        </defs>
                        <Tooltip 
                          contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px', fontSize: '12px' }}
                          itemStyle={{ color: 'hsl(var(--foreground))', fontWeight: 600 }}
                        />
                        <Area 
                          type="monotone" 
                          dataKey="volume" 
                          stroke="hsl(var(--primary))" 
                          strokeWidth={2}
                          fillOpacity={1} 
                          fill={`url(#colorVol-${idx})`} 
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="flex justify-between text-[10px] text-muted-foreground mt-1 px-1 font-mono">
                    <span>{kw.volume_cascade[0].month}</span>
                    <span>{kw.volume_cascade[kw.volume_cascade.length - 1].month}</span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

