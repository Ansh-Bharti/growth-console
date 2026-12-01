import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, Router as WouterRouter } from 'wouter';
import { useAuth } from '@workspace/replit-auth-web';
import { Loader2 } from 'lucide-react';

import { AppLayout } from '@/components/layout/AppLayout';
import { Login } from '@/pages/Login';
import Dashboard from '@/pages/Dashboard';
import Settings from '@/pages/Settings';
import RunsList from '@/pages/RunsList';
import RunDetail from '@/pages/RunDetail';
import AdCopyEditor from '@/pages/AdCopyEditor';
import CampaignSetup from '@/pages/CampaignSetup';
import CampaignsList from '@/pages/CampaignsList';
import CampaignDetail from '@/pages/CampaignDetail';
import CampaignAds from '@/pages/CampaignAds';
import CampaignStage from '@/pages/CampaignStage';
import CampaignLive from '@/pages/CampaignLive';
import Leads from '@/pages/Leads';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ProtectedRoutes() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login />;
  }

  return (
    <AppLayout>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/settings" component={Settings} />
        <Route path="/runs" component={RunsList} />
        <Route path="/runs/:runId" component={RunDetail} />
        <Route path="/runs/:runId/copy" component={AdCopyEditor} />
        <Route path="/runs/:runId/campaign" component={CampaignSetup} />
        <Route path="/campaigns" component={CampaignsList} />
        <Route path="/campaigns/:campaignId" component={CampaignDetail} />
        <Route path="/campaigns/:campaignId/ads" component={CampaignAds} />
        <Route path="/campaigns/:campaignId/stage" component={CampaignStage} />
        <Route path="/campaigns/:campaignId/live" component={CampaignLive} />
        <Route path="/leads" component={Leads} />
        <Route component={NotFound} />
      </Switch>
    </AppLayout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <ProtectedRoutes />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
