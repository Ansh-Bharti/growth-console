import { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@workspace/replit-auth-web';
import {
  LayoutDashboard,
  PlaySquare,
  Megaphone,
  Users,
  Settings,
  LogOut,
  ChevronRight
} from 'lucide-react';
import { cn } from '@/lib/utils';

interface AppLayoutProps {
  children: ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  const [location] = useLocation();
  const { user, logout } = useAuth();

  const navItems = [
    { href: '/', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/runs', label: 'Runs', icon: PlaySquare, activePrefix: '/runs' },
    { href: '/campaigns', label: 'Campaigns', icon: Megaphone, activePrefix: '/campaigns' },
    { href: '/leads', label: 'Leads', icon: Users, activePrefix: '/leads' },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="flex h-screen w-full bg-background overflow-hidden selection:bg-primary/20">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 border-r border-border bg-sidebar flex flex-col justify-between">
        <div>
          <div className="h-16 flex items-center px-6 border-b border-sidebar-border">
            <div className="flex items-center gap-2 text-sidebar-foreground font-bold tracking-tight">
              <div className="w-6 h-6 rounded bg-sidebar-primary flex items-center justify-center text-sidebar-primary-foreground text-xs">
                GC
              </div>
              Growth Console
            </div>
          </div>
          
          <nav className="p-4 space-y-1">
            {navItems.map((item) => {
              const isActive = item.activePrefix 
                ? location.startsWith(item.activePrefix) 
                : location === item.href;
                
              return (
                <Link key={item.href} href={item.href}>
                  <span className={cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer",
                    isActive 
                      ? "bg-sidebar-primary/10 text-sidebar-primary" 
                      : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}>
                    <item.icon className="w-4 h-4" />
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-sidebar-border">
          <div className="flex items-center gap-3 px-3 py-2 bg-sidebar-accent/50 rounded-md">
            <div className="w-8 h-8 rounded-full bg-sidebar-primary flex items-center justify-center text-xs font-medium text-sidebar-primary-foreground shrink-0 overflow-hidden">
              {user?.profileImageUrl ? (
                <img src={user.profileImageUrl} alt="Avatar" className="w-full h-full object-cover" />
              ) : (
                user?.firstName?.charAt(0) || user?.email?.charAt(0) || 'U'
              )}
            </div>
            <div className="flex-1 min-w-0 overflow-hidden">
              <div className="text-sm font-medium text-sidebar-foreground truncate">
                {user?.firstName ? `${user.firstName} ${user.lastName || ''}` : user?.email}
              </div>
              <div className="text-xs text-sidebar-foreground/50 truncate">Operator</div>
            </div>
            <button 
              onClick={logout}
              className="p-1.5 text-sidebar-foreground/50 hover:text-sidebar-foreground rounded-md hover:bg-sidebar-border transition-colors"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div className="flex-1 overflow-auto bg-background p-8">
          <div className="mx-auto max-w-6xl">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
