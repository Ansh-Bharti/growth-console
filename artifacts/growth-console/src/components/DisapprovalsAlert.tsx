import { useMemo } from 'react';
import { AlertTriangle, ExternalLink, Phone, Image, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';

interface DisapprovalItem {
  resource_type: string;
  resource_id: string;
  resource_name: string;
  disapproval_reasons: string[];
  entity_name?: string;
}

interface DisapprovalsAlertProps {
  disapprovals: DisapprovalItem[];
  isLoading?: boolean;
}

export function DisapprovalsAlert({ disapprovals, isLoading }: DisapprovalsAlertProps) {
  const reasonCount = useMemo(() => {
    const counts: Record<string, number> = {};
    disapprovals.forEach((item) => {
      item.disapproval_reasons.forEach((reason) => {
        counts[reason] = (counts[reason] || 0) + 1;
      });
    });
    return counts;
  }, [disapprovals]);

  if (isLoading) {
    return (
      <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg p-6 animate-pulse">
        <div className="h-6 bg-amber-200 dark:bg-amber-800 rounded w-1/3 mb-4"></div>
        <div className="space-y-2">
          <div className="h-4 bg-amber-100 dark:bg-amber-900 rounded w-full"></div>
          <div className="h-4 bg-amber-100 dark:bg-amber-900 rounded w-5/6"></div>
        </div>
      </div>
    );
  }

  if (disapprovals.length === 0) {
    return null;
  }

  const getIconForType = (type: string) => {
    if (type.includes('asset')) {
      if (type.includes('CALL')) return Phone;
      if (type.includes('TEXT')) return FileText;
      return Image;
    }
    return AlertTriangle;
  };

  const getTypeLabel = (type: string) => {
    if (type === 'ad') return 'Ad';
    if (type.startsWith('asset_')) {
      const assetType = type.replace('asset_', '').toUpperCase();
      return assetType === 'CALL_TO_ACTION' ? 'Call Asset' : `${assetType} Asset`;
    }
    return type;
  };

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-lg p-6">
        <div className="flex items-start gap-4">
          <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <h3 className="font-semibold text-amber-900 dark:text-amber-100 mb-2">
              {disapprovals.length} disapproved {disapprovals.length === 1 ? 'asset' : 'assets'}
            </h3>
            <p className="text-sm text-amber-800 dark:text-amber-200 mb-4">
              Google Ads has disapproved the following ads/assets. Most commonly: <strong>unverified phone number</strong>.
              Ensure your landing page contains the phone number in a crawlable format (<code className="bg-amber-100 dark:bg-amber-900 px-1.5 py-0.5 rounded text-xs">&lt;a href="tel:+..."&gt;</code>).
            </p>

            {/* Reason summary */}
            <div className="bg-white dark:bg-slate-950 rounded border border-amber-100 dark:border-amber-800 p-3 mb-4">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">Top disapproval reasons:</p>
              <div className="space-y-1">
                {Object.entries(reasonCount)
                  .sort(([, a], [, b]) => b - a)
                  .slice(0, 5)
                  .map(([reason, count]) => (
                    <div key={reason} className="text-sm text-slate-700 dark:text-slate-300">
                      <span className="inline-block bg-amber-100 dark:bg-amber-900 text-amber-900 dark:text-amber-100 px-2 py-1 rounded text-xs font-mono mr-2">
                        ×{count}
                      </span>
                      {reason}
                    </div>
                  ))}
              </div>
            </div>

            {/* Detailed list */}
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {disapprovals.slice(0, 10).map((item, idx) => {
                const Icon = getIconForType(item.resource_type);
                return (
                  <div
                    key={idx}
                    className="text-sm bg-white dark:bg-slate-950 border border-amber-100 dark:border-amber-800 rounded p-3 flex items-start gap-3"
                  >
                    <Icon className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {getTypeLabel(item.resource_type)}
                        {item.entity_name && ` in "${item.entity_name}"`}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {item.resource_name || `ID: ${item.resource_id}`}
                      </div>
                      <div className="text-xs text-amber-700 dark:text-amber-300 mt-1 space-y-0.5">
                        {item.disapproval_reasons.map((reason, i) => (
                          <div key={i} className="flex items-center gap-1">
                            <span className="inline-block w-1 h-1 bg-current rounded-full"></span>
                            {reason}
                          </div>
                        ))}
                      </div>
                    </div>
                    <a
                      href={`https://ads.google.com`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-shrink-0 text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300"
                      title="Open Google Ads"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  </div>
                );
              })}
              {disapprovals.length > 10 && (
                <div className="text-xs text-slate-500 dark:text-slate-400 p-2 text-center">
                  +{disapprovals.length - 10} more disapprovals…
                </div>
              )}
            </div>

            {/* Action guidance */}
            <div className="mt-4 pt-4 border-t border-amber-100 dark:border-amber-800 space-y-2 text-xs text-amber-800 dark:text-amber-200">
              <p className="font-medium">How to fix:</p>
              <ul className="list-disc list-inside space-y-1 ml-1">
                <li>
                  Check your <strong>landing page</strong> (<code className="bg-amber-100 dark:bg-amber-900 px-1 py-0.5 rounded text-xs font-mono">final_url</code>)
                </li>
                <li>
                  Ensure the phone number appears in HTML (e.g.,{' '}
                  <code className="bg-amber-100 dark:bg-amber-900 px-1 py-0.5 rounded text-xs font-mono">&lt;a href="tel:+91-9876543210"&gt;Call&lt;/a&gt;</code>)
                </li>
                <li>Wait 24–48 hours for Google to re-review</li>
                <li>
                  Check{' '}
                  <a
                    href="https://support.google.com/google-ads/answer/1722096"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:no-underline"
                  >
                    Google's policy guidelines
                  </a>{' '}
                  for other disapproval reasons
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
