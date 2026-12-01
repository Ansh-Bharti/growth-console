import { cn } from '@/lib/utils';
import { Check } from 'lucide-react';

export type CampaignStep = 1 | 2 | 3 | 4;

const STEPS = [
  { step: 1 as CampaignStep, label: 'Campaign Setup' },
  { step: 2 as CampaignStep, label: 'Generate & Review Ads' },
  { step: 3 as CampaignStep, label: 'Preview' },
  { step: 4 as CampaignStep, label: 'Publish' },
];

interface CampaignStepperProps {
  currentStep: CampaignStep;
}

export function CampaignStepper({ currentStep }: CampaignStepperProps) {
  return (
    <div className="flex items-center mb-8 overflow-x-auto pb-1">
      {STEPS.map((s, i) => {
        const done = s.step < currentStep;
        const active = s.step === currentStep;

        return (
          <div key={s.step} className="flex items-center shrink-0">
            <div
              className={cn(
                'flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap',
                done
                  ? 'bg-primary/15 text-primary'
                  : active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              <span
                className={cn(
                  'w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0',
                  done
                    ? 'bg-primary text-primary-foreground'
                    : active
                    ? 'bg-white/25 text-primary-foreground'
                    : 'bg-background border border-border text-muted-foreground'
                )}
              >
                {done ? <Check className="w-2.5 h-2.5" /> : s.step}
              </span>
              {s.label}
            </div>
            {i < STEPS.length - 1 && (
              <div
                className={cn(
                  'w-6 h-px mx-1 shrink-0',
                  done ? 'bg-primary/50' : 'bg-border'
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
