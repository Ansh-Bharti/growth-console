import { useState, useEffect } from 'react';
import {
  useListCredentials,
  useUpsertCredential,
  useTestCredential,
  useGetOutreachProfile,
  useUpdateOutreachProfile,
  CredentialEntry,
  CredentialType
} from '@workspace/api-client-react';
import { format } from 'date-fns';
import {
  Shield,
  Key,
  CheckCircle2,
  XCircle,
  Loader2,
  Save,
  X,
  AlertCircle,
  ChevronDown,
  Cpu,
  Image,
  Users
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

// ── Model options ───────────────────────────────────────────────────────────

const CONTENT_MODELS = [
  { value: 'gemini-2.0-flash',              label: 'Gemini 2.0 Flash',          note: 'Fast & capable — recommended' },
  { value: 'gemini-2.0-flash-lite',         label: 'Gemini 2.0 Flash Lite',     note: 'Fastest, lower cost' },
  { value: 'gemini-2.5-flash',              label: 'Gemini 2.5 Flash',           note: 'Latest Flash generation' },
  { value: 'gemini-2.5-pro',               label: 'Gemini 2.5 Pro',             note: 'Highest capability' },
  { value: 'gemini-1.5-pro',               label: 'Gemini 1.5 Pro',             note: 'Long context support' },
  { value: 'gemini-1.5-flash',             label: 'Gemini 1.5 Flash',           note: 'Previous generation' },
] as const;

const IMAGE_MODELS = [
  { value: 'imagen-3.0-generate-001',       label: 'Imagen 3',                   note: 'Highest quality — recommended' },
  { value: 'imagen-3.0-fast-generate-001',  label: 'Imagen 3 Fast',              note: 'Faster generation, lower cost' },
  { value: 'gemini-2.0-flash-preview-image-generation', label: 'Gemini 2.0 Flash (Image)', note: 'Preview, multimodal' },
] as const;

const MODEL_CONFIG: Record<string, { options: readonly { value: string; label: string; note: string }[]; default: string; icon: React.ElementType }> = {
  gemini_content_model: { options: CONTENT_MODELS, default: 'gemini-2.0-flash',         icon: Cpu },
  gemini_image_model:   { options: IMAGE_MODELS,   default: 'imagen-3.0-generate-001', icon: Image },
};

const MODEL_TYPES = new Set(Object.keys(MODEL_CONFIG));

const CHECKBOX_TYPES = new Set([
  'outreach_accept_legal_notice',
  'outreach_enforce_work_hours',
  'outreach_enforce_weekend_pause',
]);

// Credential types with no server-side "test" implementation — CredentialRow
// hides the Test Connection button for these. Everything else defaults to
// showing it.
const NO_TEST_TYPES = new Set([
  'garment_intel_webhook_url',
  'n8n_api_key',
  'finance_supabase_url',
  'finance_supabase_key',
  'finance_image_webhook_url',
  'outreach_llm_api_base',
  'outreach_ai_model',
  'outreach_bettercontact_api_key',
  'outreach_mailbox_password',
  'outreach_smtp_host',
  'outreach_smtp_port',
  'outreach_imap_host',
  'outreach_imap_port',
  'outreach_operator_email',
  'outreach_operator_name',
  'outreach_operator_country',
  'outreach_signature',
  'outreach_booking_link',
  'outreach_secret_key',
  'outreach_accept_legal_notice',
  'outreach_enforce_work_hours',
  'outreach_enforce_weekend_pause',
  'outreach_serpapi_key',
]);

// ── Sections ────────────────────────────────────────────────────────────────

const SECTIONS: { title: string; description: string; types: CredentialType[] }[] = [
  {
    title: 'Supabase',
    description: 'Market intelligence data source',
    types: ['supabase_url', 'supabase_service_key'],
  },
  {
    title: 'Market Intelligence Workflow',
    description: 'n8n webhook that runs the Garment Market Intelligence workflow, plus an API key to show live execution progress',
    types: ['garment_intel_webhook_url', 'n8n_api_key'],
  },
  {
    title: 'Finance Ad Images',
    description: 'n8n webhook that generates a finance ad image on demand, plus the Supabase project holding finance_social_posts to reuse existing ones',
    types: ['finance_image_webhook_url', 'finance_supabase_url', 'finance_supabase_key'],
  },
  {
    title: 'Gemini AI',
    description: 'Ad copy generation and image models',
    types: ['gemini_api_key', 'gemini_content_model', 'gemini_image_model'],
  },
  {
    title: 'Google Ads',
    description: 'Campaign staging and activation',
    types: [
      'google_ads_client_id',
      'google_ads_client_secret',
      'google_ads_refresh_token',
      'google_ads_developer_token',
      'google_ads_customer_id',
      // Optional — only needed when customer_id is accessed via a Manager (MCC) account.
      'google_ads_login_customer_id',
    ],
  },
  {
    title: 'Outreach — AI & Lead Data',
    description: 'LLM for lead qualification/copywriting, and the BetterContact provider that finds leads and verified emails',
    types: ['outreach_llm_api_key', 'outreach_llm_api_base', 'outreach_ai_model', 'outreach_bettercontact_api_key'],
  },
  {
    title: 'Outreach — Market Intelligence',
    description: 'SerpAPI key for the per-vertical keyword/trend stats woven into a Send — optional, sends still work without it, just without a stat blurb',
    types: ['outreach_serpapi_key'],
  },
  {
    title: 'Outreach — Mailbox',
    description: 'The mailbox OpenOutreach sends from — use an app password, not your login password',
    types: [
      'outreach_mailbox_address',
      'outreach_mailbox_password',
      'outreach_smtp_host',
      'outreach_smtp_port',
      'outreach_imap_host',
      'outreach_imap_port',
    ],
  },
  {
    title: 'Outreach — Operator Profile',
    description: 'Your identity in outgoing email, and OpenOutreach\'s sending guardrails',
    types: [
      'outreach_operator_name',
      'outreach_operator_email',
      'outreach_operator_country',
      'outreach_signature',
      'outreach_booking_link',
      'outreach_accept_legal_notice',
      'outreach_enforce_work_hours',
      'outreach_enforce_weekend_pause',
      'outreach_secret_key',
    ],
  },
];

// ── Page ────────────────────────────────────────────────────────────────────

export default function Settings() {
  const { data: credentials, isLoading, refetch } = useListCredentials();

  const credMap = new Map(credentials?.map((c) => [c.type, c]) ?? []);

  return (
    <div className="space-y-8 animate-in fade-in duration-500 max-w-4xl">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">System Credentials</h1>
        <p className="text-muted-foreground mt-1">
          Manage integrations for Google Ads, Supabase, and Gemini AI.
          Secret values are encrypted at rest.
        </p>
      </div>

      {isLoading ? (
        <div className="p-12 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="space-y-6">
          {SECTIONS.map((section) => (
            <div key={section.title} className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-border bg-muted/30">
                <h2 className="font-semibold text-foreground">{section.title}</h2>
                <p className="text-xs text-muted-foreground mt-0.5">{section.description}</p>
              </div>
              <div className="divide-y divide-border">
                {section.types.map((type) => {
                  const cred = credMap.get(type) ?? { type, is_set: false, masked_value: null, updated_at: null };
                  if (MODEL_TYPES.has(type)) return <ModelRow key={type} credential={cred as CredentialEntry} onUpdate={refetch} />;
                  if (CHECKBOX_TYPES.has(type)) return <CheckboxRow key={type} credential={cred as CredentialEntry} onUpdate={refetch} />;
                  return <CredentialRow key={type} credential={cred as CredentialEntry} onUpdate={refetch} />;
                })}
              </div>
            </div>
          ))}

          <OutreachProfileCard />
        </div>
      )}
    </div>
  );
}

// ── Secret credential row ────────────────────────────────────────────────────

function CredentialRow({ credential, onUpdate }: { credential: CredentialEntry; onUpdate: () => void }) {
  const { toast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');

  const upsertMut = useUpsertCredential();
  const testMut = useTestCredential();

  const handleSave = () => {
    if (!editValue.trim()) return;
    upsertMut.mutate({ credType: credential.type as CredentialType, data: { value: editValue } }, {
      onSuccess: () => {
        toast({ title: 'Credential updated' });
        setIsEditing(false);
        setEditValue('');
        onUpdate();
      },
      onError: (err: any) => {
        toast({ title: 'Update failed', description: err.message, variant: 'destructive' });
      },
    });
  };

  const handleTest = () => {
    testMut.mutate({ credType: credential.type as CredentialType }, {
      onSuccess: (res) => {
        if (res.ok) {
          toast({ title: 'Connection successful', description: res.message, className: 'bg-emerald-500 text-white border-none' });
        } else {
          toast({ title: 'Connection failed', description: res.message, variant: 'destructive' });
        }
      },
      onError: (err: any) => {
        toast({ title: 'Test failed', description: err.message, variant: 'destructive' });
      },
    });
  };

  const formatType = (type: string) =>
    type.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

  return (
    <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-muted/20 transition-colors">
      <div className="flex items-start gap-4">
        <div className={cn(
          'w-10 h-10 rounded-full flex items-center justify-center shrink-0',
          credential.is_set ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
        )}>
          {credential.is_set ? <Shield className="w-5 h-5" /> : <Key className="w-5 h-5" />}
        </div>
        <div>
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            {formatType(credential.type)}
            {credential.is_set
              ? <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              : <AlertCircle className="w-4 h-4 text-amber-500" />}
          </h3>
          <div className="text-sm text-muted-foreground mt-1 flex items-center gap-3">
            {credential.is_set ? (
              <>
                <span className="font-mono bg-muted px-2 py-0.5 rounded text-xs">
                  {credential.masked_value || '••••••••'}
                </span>
                {credential.updated_at && (
                  <span className="text-xs">Updated {format(new Date(credential.updated_at), 'MMM d, yyyy')}</span>
                )}
              </>
            ) : (
              <span className="text-amber-600 dark:text-amber-500">Not configured</span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 w-full md:w-auto">
        {isEditing ? (
          <div className="flex items-center gap-2 flex-1 md:flex-initial">
            <input
              type="password"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              placeholder="Paste new value…"
              className="flex h-9 w-full md:w-64 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') { setIsEditing(false); setEditValue(''); } }}
            />
            <button onClick={handleSave} disabled={upsertMut.isPending || !editValue.trim()}
              className="h-9 w-9 flex items-center justify-center rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors">
              {upsertMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            </button>
            <button onClick={() => { setIsEditing(false); setEditValue(''); }} disabled={upsertMut.isPending}
              className="h-9 w-9 flex items-center justify-center rounded-md bg-muted text-muted-foreground hover:bg-muted/80 disabled:opacity-50 transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <>
            <button onClick={() => setIsEditing(true)}
              className="h-9 px-4 rounded-md border border-input bg-background hover:bg-accent hover:text-accent-foreground text-sm font-medium transition-colors">
              {credential.is_set ? 'Replace' : 'Configure'}
            </button>
            {credential.is_set && !NO_TEST_TYPES.has(credential.type) && (
              <button onClick={handleTest} disabled={testMut.isPending}
                className="h-9 px-4 rounded-md bg-secondary text-secondary-foreground hover:bg-secondary/80 text-sm font-medium flex items-center gap-2 transition-colors disabled:opacity-50">
                {testMut.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Test Connection
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── Model selector row ───────────────────────────────────────────────────────

function ModelRow({ credential, onUpdate }: { credential: CredentialEntry; onUpdate: () => void }) {
  const { toast } = useToast();
  const config = MODEL_CONFIG[credential.type];
  const Icon = config.icon;
  const currentValue = credential.masked_value ?? config.default;
  const currentOption = config.options.find((o) => o.value === currentValue);

  const upsertMut = useUpsertCredential();

  const handleSelect = (value: string) => {
    upsertMut.mutate({ credType: credential.type as CredentialType, data: { value } }, {
      onSuccess: () => {
        toast({ title: 'Model updated', description: config.options.find((o) => o.value === value)?.label });
        onUpdate();
      },
      onError: (err: any) => {
        toast({ title: 'Update failed', description: err.message, variant: 'destructive' });
      },
    });
  };

  const formatType = (type: string) =>
    type.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

  return (
    <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-muted/20 transition-colors">
      <div className="flex items-start gap-4">
        <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-primary/10 text-primary">
          <Icon className="w-5 h-5" />
        </div>
        <div>
          <h3 className="font-semibold text-foreground">{formatType(credential.type)}</h3>
          <div className="text-sm text-muted-foreground mt-1">
            {currentOption ? (
              <span className="text-xs">{currentOption.note}</span>
            ) : (
              <span className="text-xs">Using default: {config.default}</span>
            )}
          </div>
        </div>
      </div>

      <div className="relative w-full md:w-72">
        <select
          value={currentValue}
          onChange={(e) => handleSelect(e.target.value)}
          disabled={upsertMut.isPending}
          className="w-full h-9 appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-sm font-medium shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 transition-colors cursor-pointer"
        >
          {config.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label} — {opt.note}
            </option>
          ))}
        </select>
        <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center">
          {upsertMut.isPending
            ? <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
            : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
        </div>
      </div>
    </div>
  );
}

// ── Boolean flag row (stored as "true"/"false" config strings) ──────────────

function CheckboxRow({ credential, onUpdate }: { credential: CredentialEntry; onUpdate: () => void }) {
  const { toast } = useToast();
  const upsertMut = useUpsertCredential();
  const checked = credential.masked_value === 'true';

  const handleToggle = (next: boolean) => {
    upsertMut.mutate({ credType: credential.type as CredentialType, data: { value: next ? 'true' : 'false' } }, {
      onSuccess: () => { onUpdate(); },
      onError: (err: any) => {
        toast({ title: 'Update failed', description: err.message, variant: 'destructive' });
      },
    });
  };

  const formatType = (type: string) =>
    type.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

  return (
    <div className="p-6 flex items-center justify-between gap-4 hover:bg-muted/20 transition-colors">
      <div className="flex items-start gap-4">
        <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-muted text-muted-foreground">
          <Shield className="w-5 h-5" />
        </div>
        <h3 className="font-semibold text-foreground">{formatType(credential.type)}</h3>
      </div>
      <label className="relative inline-flex items-center cursor-pointer shrink-0">
        <input
          type="checkbox"
          checked={checked}
          disabled={upsertMut.isPending}
          onChange={(e) => handleToggle(e.target.checked)}
          className="h-4 w-4"
        />
      </label>
    </div>
  );
}

// ── Outreach profile (product description + ICP target) ─────────────────────

function OutreachProfileCard() {
  const { toast } = useToast();
  const { data: profile, isLoading } = useGetOutreachProfile();
  const updateMut = useUpdateOutreachProfile();

  const [productDocs, setProductDocs] = useState('');
  const [campaignTarget, setCampaignTarget] = useState('');

  useEffect(() => {
    if (profile) {
      setProductDocs(profile.product_docs);
      setCampaignTarget(profile.campaign_target);
    }
  }, [profile]);

  const handleSave = () => {
    updateMut.mutate(
      { data: { product_docs: productDocs, campaign_target: campaignTarget } },
      {
        onSuccess: () => toast({ title: 'Outreach profile saved' }),
        onError: (err: any) => toast({ title: 'Save failed', description: err.message, variant: 'destructive' }),
      },
    );
  };

  return (
    <div className="bg-card border border-card-border rounded-xl shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-border bg-muted/30">
        <h2 className="font-semibold text-foreground flex items-center gap-2">
          <Users className="w-4 h-4 text-primary" />
          Outreach — Product & Target
        </h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Fed into every lead-qualification and email-copy prompt — describe your product and who it's for.
        </p>
      </div>
      {isLoading ? (
        <div className="p-6 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="p-6 space-y-4">
          <div>
            <label className="text-sm font-medium text-foreground">Product / Service Description</label>
            <textarea
              value={productDocs}
              onChange={(e) => setProductDocs(e.target.value)}
              rows={4}
              placeholder="We sell cloud cost optimization for DevOps teams at mid-market SaaS companies…"
              className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div>
            <label className="text-sm font-medium text-foreground">Ideal Customer Profile / Target</label>
            <textarea
              value={campaignTarget}
              onChange={(e) => setCampaignTarget(e.target.value)}
              rows={4}
              placeholder="Founders and VP Engineering at Series A-C SaaS companies, 50-500 employees…"
              className="mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <button
            onClick={handleSave}
            disabled={updateMut.isPending}
            className="h-9 px-5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            {updateMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save
          </button>
        </div>
      )}
    </div>
  );
}
