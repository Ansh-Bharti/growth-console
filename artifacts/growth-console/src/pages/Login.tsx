import { useAuth } from '@workspace/replit-auth-web';
import { Loader2 } from 'lucide-react';

export function Login() {
  const { login } = useAuth();

  return (
    <div className="min-h-screen w-full flex bg-background selection:bg-primary/20">
      {/* Visual side */}
      <div className="hidden lg:flex flex-1 bg-sidebar items-center justify-center relative overflow-hidden">
        <div className="absolute inset-0 opacity-10 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] pointer-events-none"></div>
        <div className="relative z-10 text-center space-y-6 max-w-lg px-8">
          <div className="w-20 h-20 bg-sidebar-primary rounded-xl flex items-center justify-center text-sidebar-primary-foreground text-3xl font-bold mx-auto mb-10 shadow-2xl">
            GC
          </div>
          <h1 className="text-4xl font-bold text-sidebar-foreground tracking-tight">
            Growth Console
          </h1>
          <p className="text-lg text-sidebar-foreground/60 font-mono">
            Sales outreach. Paid ads.<br />Organic content. One console.
          </p>
        </div>
        
        {/* Decorative elements */}
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/20 rounded-full blur-3xl"></div>
        <div className="absolute bottom-1/4 right-1/4 w-64 h-64 bg-chart-2/20 rounded-full blur-3xl"></div>
      </div>

      {/* Login side */}
      <div className="flex-1 flex flex-col items-center justify-center p-8 border-l border-border bg-card">
        <div className="w-full max-w-sm space-y-8">
          <div className="space-y-2 text-center lg:text-left">
            <h2 className="text-3xl font-bold tracking-tight text-foreground">Welcome back</h2>
            <p className="text-muted-foreground">Sign in to your command center.</p>
          </div>

          <div className="pt-4">
            <button
              onClick={login}
              className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 h-12 rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="button-login"
            >
              Log in to Console
            </button>
          </div>
          
          <div className="text-center text-xs text-muted-foreground pt-8 border-t border-border">
            Authorized operators only.
          </div>
        </div>
      </div>
    </div>
  );
}
