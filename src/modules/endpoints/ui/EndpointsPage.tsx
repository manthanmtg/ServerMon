'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/toast';
import ConfirmationModal from '@/components/ui/ConfirmationModal';
import { cn, slugify } from '@/lib/utils';
import { resilientFetch, safeJson } from '@/lib/fetch-utils';

// Types
import type {
  CustomEndpointDTO,
  EndpointsListResponse,
  EndpointCreateRequest,
  EndpointSnippetFormat,
  EndpointTestResult,
  EndpointTemplate,
  EndpointExecutionLogDTO,
  EndpointToken,
  DetailTab,
} from '../types';

// Components
import { EndpointList } from './components/EndpointList';
import { EndpointDetail } from './components/EndpointDetail';
import { EndpointConfig } from './components/EndpointConfig';
import { EndpointEditor } from './components/EndpointEditor';
import { EndpointAuth } from './components/EndpointAuth';
import { EndpointLogs } from './components/EndpointLogs';
import { EndpointSettings } from './components/EndpointSettings';
import { EndpointDocs } from './components/EndpointDocs';
import { EndpointTestConsole } from './components/EndpointTestConsole';
import { TemplateGallery } from './components/TemplateGallery';
import { ResizeHandle } from './components/common/ResizeHandle';

const ENDPOINT_FETCH_TIMEOUT_MS = 12_000;
const ENDPOINT_FETCH_RETRIES = 1;
const ENDPOINT_FETCH_RETRY_DELAY_MS = 750;
const ENDPOINT_FETCH_RETRY_STATUSES = [408, 429, 500, 502, 503, 504];

type EndpointApiError = {
  error?: string;
};

async function fetchEndpointJson<T>(
  input: string | URL | Request,
  init: RequestInit = {},
  fallbackMessage = 'Endpoint request failed'
): Promise<T> {
  const response = await resilientFetch(input, {
    ...init,
    timeout: ENDPOINT_FETCH_TIMEOUT_MS,
    retries: ENDPOINT_FETCH_RETRIES,
    retryDelay: ENDPOINT_FETCH_RETRY_DELAY_MS,
    retryOnStatuses: ENDPOINT_FETCH_RETRY_STATUSES,
  });

  if (!response.ok) {
    const errorPayload = await safeJson<EndpointApiError>(response);
    throw new Error(errorPayload?.error ?? `${fallbackMessage} (${response.status})`);
  }

  const payload = await safeJson<T>(response);
  if (payload === null) {
    throw new Error('Server returned an invalid JSON response');
  }

  return payload;
}

export default function EndpointsPage() {
  const { toast } = useToast();

  // Data
  const [endpoints, setEndpoints] = useState<CustomEndpointDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [filterMethod, setFilterMethod] = useState<string>('');
  const [filterType, setFilterType] = useState<string>('');
  const [filterEnabled, setFilterEnabled] = useState<string>('');

  // Detail panel
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('configure');
  const [isCreating, setIsCreating] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);

  // Form state
  const autoSlugRef = useRef(true);
  const [form, setForm] = useState<EndpointCreateRequest>({
    name: '',
    slug: '',
    method: 'GET',
    endpointType: 'script',
    scriptLang: 'python',
    scriptContent: '',
    auth: 'public',
    tags: [],
    enabled: true,
    timeout: 30000,
  });
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  }, [form]);
  const [initialForm, setInitialForm] = useState<EndpointCreateRequest | null>(null);

  const initialFormJson = useMemo(
    () => (initialForm ? JSON.stringify(initialForm) : null),
    [initialForm]
  );

  const isDirty = useMemo(() => {
    if (initialFormJson === null) return false;
    return JSON.stringify(form) !== initialFormJson;
  }, [form, initialFormJson]);

  // Test console
  const [testBody, setTestBody] = useState('');
  const [testResult, setTestResult] = useState<EndpointTestResult | null>(null);
  const [testLoading, setTestLoading] = useState(false);
  const [showTestConsole, setShowTestConsole] = useState(false);

  // Execution logs
  const [logs, setLogs] = useState<EndpointExecutionLogDTO[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // Tokens
  const [tokens, setTokens] = useState<EndpointToken[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [newTokenName, setNewTokenName] = useState('');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);

  // Templates
  const [templates, setTemplates] = useState<EndpointTemplate[]>([]);

  // Delete
  const [deleteTarget, setDeleteTarget] = useState<CustomEndpointDTO | null>(null);

  // Saving
  const [saving, setSaving] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [showDiscardModal, setShowDiscardModal] = useState(false);
  const [exampleTab, setExampleTab] = useState<'curl' | 'fetch' | 'python' | 'node'>('curl');
  const [showCopyRequestMenu, setShowCopyRequestMenu] = useState(false);
  const copyRequestMenuRef = useRef<HTMLDivElement>(null);

  const handleCopySnippet = useCallback(
    (code: string) => {
      navigator.clipboard.writeText(code);
      toast({ title: 'Copied to clipboard', variant: 'success' });
    },
    [toast]
  );

  // Resizable list panel (left side)
  const [listWidth, setListWidth] = useState(360);
  const [isResizing, setIsResizing] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        copyRequestMenuRef.current &&
        !copyRequestMenuRef.current.contains(event.target as Node)
      ) {
        setShowCopyRequestMenu(false);
      }
    };
    if (showCopyRequestMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showCopyRequestMenu]);

  // ---- Data loading ----

  const loadEndpoints = useCallback(
    async (showRefresh = false) => {
      if (showRefresh) setRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (search) params.set('search', search);
        if (filterMethod) params.set('method', filterMethod);
        if (filterType) params.set('type', filterType);
        if (filterEnabled) params.set('enabled', filterEnabled);
        const data = await fetchEndpointJson<EndpointsListResponse>(
          `/api/modules/endpoints?${params}`,
          { cache: 'no-store' },
          'Failed to load endpoints'
        );
        setEndpoints(data.endpoints);
        setTotal(data.total);
      } catch {
        toast({ title: 'Failed to load endpoints', variant: 'destructive' });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [search, filterMethod, filterType, filterEnabled, toast]
  );

  useEffect(() => {
    loadEndpoints();
  }, [loadEndpoints]);

  const loadTemplates = useCallback(async () => {
    try {
      const data = await fetchEndpointJson<{ templates: EndpointTemplate[] }>(
        '/api/modules/endpoints/templates',
        {},
        'Failed to load templates'
      );
      setTemplates(data.templates);
    } catch {
      /* ignore */
    }
  }, []);

  const loadLogs = useCallback(async (endpointId: string) => {
    setLogsLoading(true);
    try {
      const data = await fetchEndpointJson<{ logs: EndpointExecutionLogDTO[] }>(
        `/api/modules/endpoints/${endpointId}/logs?limit=50`,
        {},
        'Failed to load endpoint logs'
      );
      setLogs(data.logs || []);
    } catch {
      /* ignore */
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const loadTokens = useCallback(async (endpointId: string) => {
    setTokensLoading(true);
    try {
      const data = await fetchEndpointJson<{ tokens: EndpointToken[] }>(
        `/api/modules/endpoints/${endpointId}/tokens`,
        {},
        'Failed to load endpoint tokens'
      );
      setTokens(data.tokens || []);
    } catch {
      /* ignore */
    } finally {
      setTokensLoading(false);
    }
  }, []);

  // ---- Selection ----

  const selectedEndpoint = useMemo(
    () => endpoints.find((e) => e._id === selectedId) || null,
    [endpoints, selectedId]
  );

  const selectEndpoint = useCallback((ep: CustomEndpointDTO) => {
    setSelectedId(ep._id);
    setIsCreating(false);
    setDetailTab('configure');
    setShowTestConsole(false);
    setTestResult(null);
    setGeneratedToken(null);
    const f: EndpointCreateRequest = {
      name: ep.name,
      slug: ep.slug,
      description: ep.description,
      method: ep.method,
      endpointType: ep.endpointType,
      scriptLang: ep.scriptLang,
      scriptContent: ep.scriptContent,
      logicConfig: ep.logicConfig,
      webhookConfig: ep.webhookConfig,
      envVars: ep.envVars,
      auth: ep.auth,
      tags: ep.tags,
      enabled: ep.enabled,
      timeout: ep.timeout,
      docs: ep.docs,
      responseHeaders: ep.responseHeaders,
    };
    setForm(f);
    setInitialForm(f);
  }, []);

  const startCreate = useCallback(() => {
    setSelectedId(null);
    setIsCreating(true);
    setDetailTab('configure');
    setShowTestConsole(false);
    setTestResult(null);
    setGeneratedToken(null);
    const f: EndpointCreateRequest = {
      name: '',
      slug: '',
      method: 'GET',
      endpointType: 'script',
      scriptLang: 'python',
      scriptContent: '',
      auth: 'public',
      tags: [],
      enabled: true,
      timeout: 30000,
    };
    setForm(f);
    setInitialForm(f);
  }, []);

  const createFromTemplate = useCallback((tmpl: EndpointTemplate) => {
    setSelectedId(null);
    setIsCreating(true);
    setDetailTab('code');
    setShowTemplates(false);
    setShowTestConsole(false);
    setTestResult(null);
    setGeneratedToken(null);
    const f: EndpointCreateRequest = {
      name: tmpl.name,
      slug: slugify(tmpl.name),
      description: tmpl.description,
      method: tmpl.method,
      endpointType: tmpl.endpointType,
      scriptLang: tmpl.scriptLang,
      scriptContent: tmpl.scriptContent,
      webhookConfig: tmpl.webhookConfig,
      logicConfig: tmpl.logicConfig,
      docs: tmpl.docs,
      auth: 'public',
      tags: tmpl.tags,
      enabled: true,
      timeout: 30000,
    };
    setForm(f);
    setInitialForm(f);
  }, []);

  const closeDetail = useCallback(() => {
    if (isDirty) {
      setShowDiscardModal(true);
    } else {
      setSelectedId(null);
      setIsCreating(false);
      setShowTestConsole(false);
      setInitialForm(null);
    }
  }, [isDirty]);

  const confirmDiscard = useCallback(() => {
    setShowDiscardModal(false);
    setSelectedId(null);
    setIsCreating(false);
    setShowTestConsole(false);
    setInitialForm(null);
  }, []);

  const generateCopySnippetForEndpoint = useCallback(
    (ep: CustomEndpointDTO, format: EndpointSnippetFormat) => {
      const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
      const url = `${baseUrl}/api/endpoints/${ep.slug}`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (ep.auth === 'token') {
        headers['Authorization'] = 'Bearer YOUR_TOKEN';
      }

      // For the list, we don't have the test body, so we use a placeholder or empty
      const safeBody = '{}';

      switch (format) {
        case 'url':
          return url;
        case 'curl':
          return `curl -X ${ep.method} "${url}" \\\n  ${Object.entries(headers)
            .map(([k, v]) => `-H "${k}: ${v}"`)
            .join(' \\\n  ')} \\\n  -d '${safeBody}'`;
        case 'powershell':
          const psHeaders = Object.entries(headers)
            .map(([k, v]) => `"${k}"="${v}"`)
            .join('; ');
          return `Invoke-RestMethod -Uri "${url}" -Method ${ep.method} -Headers @{${psHeaders}} -Body '${safeBody}'`;
        case 'fetch':
          return `fetch("${url}", {\n  method: "${ep.method}",\n  headers: ${JSON.stringify(headers, null, 2)},\n  body: null\n});`;
        case 'node':
          return `const response = await fetch("${url}", {\n  method: "${ep.method}",\n  headers: ${JSON.stringify(headers, null, 2)},\n  body: null\n});\nconst data = await response.json();`;
        case 'python':
          return `import requests\n\nurl = "${url}"\nheaders = ${JSON.stringify(headers, null, 2)}\nresponse = requests.${ep.method.toLowerCase()}(url, headers=headers, json={})\nprint(response.json())`;
        default:
          return '';
      }
    },
    []
  );

  const generateCopySnippet = useCallback(
    (format: EndpointSnippetFormat) => {
      // Create a temporary DTO from form for compatibility
      const ep = {
        slug: form.slug,
        method: form.method,
        auth: form.auth,
      } as CustomEndpointDTO;

      const snippet = generateCopySnippetForEndpoint(ep, format);

      // Inject test body if it's not the generic version
      if (testBody && testBody !== '{}') {
        if (format === 'curl') return snippet.replace("-d '{}'", `-d '${testBody}'`);
        if (format === 'powershell') return snippet.replace("-Body '{}'", `-Body '${testBody}'`);
        if (format === 'fetch' || format === 'node')
          return snippet.replace('body: null', `body: JSON.stringify(${testBody})`);
        if (format === 'python') return snippet.replace('json={}', `json=${testBody}`);
      }

      return snippet;
    },
    [form, testBody, generateCopySnippetForEndpoint]
  );

  const handleSave = useCallback(async () => {
    const currentForm = formRef.current;
    setSaving(true);
    try {
      const sanitizedForm = { ...currentForm };
      if (typeof sanitizedForm.timeout !== 'number' || isNaN(sanitizedForm.timeout)) {
        sanitizedForm.timeout = 30000;
      }

      if (sanitizedForm.endpointType === 'script') {
        delete sanitizedForm.webhookConfig;
        delete sanitizedForm.logicConfig;
      } else if (sanitizedForm.endpointType === 'webhook') {
        delete sanitizedForm.scriptContent;
        delete sanitizedForm.scriptLang;
        delete sanitizedForm.logicConfig;
        if (sanitizedForm.webhookConfig) {
          sanitizedForm.webhookConfig.targetUrl =
            sanitizedForm.webhookConfig.targetUrl?.trim() || '';
        }
      } else if (sanitizedForm.endpointType === 'logic') {
        delete sanitizedForm.scriptContent;
        delete sanitizedForm.scriptLang;
        delete sanitizedForm.webhookConfig;
      }

      if (isCreating) {
        const data = await fetchEndpointJson<CustomEndpointDTO>(
          '/api/modules/endpoints/create',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sanitizedForm),
          },
          'Failed to create endpoint'
        );
        toast({ title: 'Endpoint created', description: data.name, variant: 'success' });
        setIsCreating(false);
        setSelectedId(data._id);
        setInitialForm({ ...currentForm });
        await loadEndpoints();
      } else if (selectedId) {
        await fetchEndpointJson<CustomEndpointDTO>(
          `/api/modules/endpoints/${selectedId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sanitizedForm),
          },
          'Failed to update endpoint'
        );
        toast({ title: 'Endpoint saved', variant: 'success' });
        setInitialForm({ ...currentForm });
        await loadEndpoints();
      }
    } catch (err: unknown) {
      toast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  }, [isCreating, selectedId, toast, loadEndpoints]);

  const handleToggle = useCallback(
    async (id: string) => {
      try {
        await fetchEndpointJson<CustomEndpointDTO>(
          `/api/modules/endpoints/${id}/toggle`,
          { method: 'PATCH' },
          'Failed to toggle endpoint'
        );
        await loadEndpoints();
      } catch {
        toast({ title: 'Toggle failed', variant: 'destructive' });
      }
    },
    [loadEndpoints, toast]
  );

  const handleDuplicate = useCallback(
    async (id: string) => {
      try {
        const data = await fetchEndpointJson<CustomEndpointDTO>(
          `/api/modules/endpoints/${id}/duplicate`,
          { method: 'POST' },
          'Failed to duplicate endpoint'
        );
        toast({ title: 'Endpoint duplicated', description: data.name, variant: 'success' });
        await loadEndpoints();
      } catch (err: unknown) {
        toast({
          title: 'Duplicate failed',
          description: err instanceof Error ? err.message : 'Unknown error',
          variant: 'destructive',
        });
      }
    },
    [loadEndpoints, toast]
  );

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      await fetchEndpointJson<CustomEndpointDTO>(
        `/api/modules/endpoints/${deleteTarget._id}`,
        { method: 'DELETE' },
        'Failed to delete endpoint'
      );
      toast({ title: 'Endpoint deleted', variant: 'success' });
      if (selectedId === deleteTarget._id) closeDetail();
      await loadEndpoints();
    } catch {
      toast({ title: 'Delete failed', variant: 'destructive' });
    } finally {
      setDeleteTarget(null);
    }
  }, [deleteTarget, selectedId, closeDetail, loadEndpoints, toast]);

  // ---- Test ----

  const handleTest = useCallback(async () => {
    if (!selectedId) return;
    setTestLoading(true);
    setShowTestConsole(true);
    try {
      const data = await fetchEndpointJson<EndpointTestResult>(
        `/api/modules/endpoints/${selectedId}/test`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: testBody, headers: { 'content-type': 'application/json' } }),
        },
        'Failed to test endpoint'
      );
      setTestResult(data);
    } catch {
      setTestResult({
        statusCode: 0,
        headers: {},
        body: 'Test request failed',
        duration: 0,
      });
    } finally {
      setTestLoading(false);
      await loadEndpoints();
    }
  }, [selectedId, testBody, loadEndpoints]);

  // ---- Tokens ----

  const handleGenerateToken = useCallback(async () => {
    if (!selectedId || !newTokenName.trim()) return;
    try {
      const data = await fetchEndpointJson<{ token: string }>(
        `/api/modules/endpoints/${selectedId}/tokens`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newTokenName.trim() }),
        },
        'Failed to generate token'
      );
      setGeneratedToken(data.token);
      setNewTokenName('');
      await loadTokens(selectedId);
      toast({ title: 'Token generated', variant: 'success' });
    } catch (err: unknown) {
      toast({
        title: 'Failed to generate token',
        description: err instanceof Error ? err.message : 'Unknown error',
        variant: 'destructive',
      });
    }
  }, [selectedId, newTokenName, loadTokens, toast]);

  const handleRevokeToken = useCallback(
    async (tokenId: string) => {
      if (!selectedId) return;
      try {
        await fetchEndpointJson<{ success: boolean }>(
          `/api/modules/endpoints/${selectedId}/tokens/${tokenId}`,
          { method: 'DELETE' },
          'Failed to revoke token'
        );
        await loadTokens(selectedId);
        toast({ title: 'Token revoked', variant: 'success' });
      } catch {
        toast({ title: 'Failed to revoke token', variant: 'destructive' });
      }
    },
    [selectedId, loadTokens, toast]
  );

  // Load data when tab changes
  useEffect(() => {
    if (!selectedId) return;
    if (detailTab === 'logs') loadLogs(selectedId);
    if (detailTab === 'auth') loadTokens(selectedId);
  }, [detailTab, selectedId, loadLogs, loadTokens]);

  // ---- Form helpers ----

  const updateForm = useCallback(
    <K extends keyof EndpointCreateRequest>(key: K, value: EndpointCreateRequest[K]) => {
      setForm((prev) => {
        const next = { ...prev, [key]: value };
        if (key === 'name' && isCreating && ((autoSlugRef.current && value) || !prev.slug)) {
          next.slug = slugify(value as string);
        }
        return next;
      });
    },
    [isCreating]
  );

  const handleGenerateDetailSnippet = useCallback(
    (format: EndpointSnippetFormat) =>
      selectedEndpoint ? generateCopySnippetForEndpoint(selectedEndpoint, format) : '',
    [generateCopySnippetForEndpoint, selectedEndpoint]
  );

  const copySlugUrl = useCallback(async () => {
    const url = `${window.location.origin}/api/endpoints/${form.slug}`;
    await navigator.clipboard.writeText(url);
    toast({ title: 'Copied to clipboard', variant: 'success' });
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 2000);
  }, [form.slug, toast]);

  // ---- Keyboard shortcuts ----

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'n') {
        e.preventDefault();
        startCreate();
      }
      if (e.key === 'Escape') {
        closeDetail();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 's' && (selectedId || isCreating)) {
        e.preventDefault();
        handleSave();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && selectedId && !isCreating) {
        e.preventDefault();
        handleTest();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startCreate, closeDetail, handleSave, handleTest, selectedId, isCreating]);

  const handleRefreshEndpoints = useCallback(() => {
    void loadEndpoints(true);
  }, [loadEndpoints]);

  const handleShowTemplates = useCallback(() => {
    void loadTemplates();
    setShowTemplates(true);
  }, [loadTemplates]);

  // ---- Render ----

  const showDetail = isCreating || selectedId !== null;

  return (
    <div
      ref={containerRef}
      className="flex gap-6 h-[calc(100vh-6.5rem)] sm:h-[calc(100vh-6rem)] relative overflow-hidden"
    >
      {/* List Panel */}
      <div
        className={cn('flex flex-col min-w-0 h-full', showDetail ? 'hidden lg:flex' : 'flex-1')}
        style={showDetail && !isResizing ? { width: listWidth } : { flex: 1 }}
      >
        <EndpointList
          endpoints={endpoints}
          total={total}
          loading={loading}
          refreshing={refreshing}
          selectedId={selectedId}
          showDetail={showDetail}
          search={search}
          filterMethod={filterMethod}
          filterType={filterType}
          filterEnabled={filterEnabled}
          onSearch={setSearch}
          onFilterMethod={setFilterMethod}
          onFilterType={setFilterType}
          onFilterEnabled={setFilterEnabled}
          onRefresh={handleRefreshEndpoints}
          onSelect={selectEndpoint}
          onCreate={startCreate}
          onShowTemplates={handleShowTemplates}
          onToggle={handleToggle}
          isResizing={isResizing}
        />
      </div>

      {/* Resize Handle */}
      {showDetail && (
        <ResizeHandle
          onDragStart={() => setIsResizing(true)}
          onDragEnd={() => setIsResizing(false)}
          onDrag={(clientX) => {
            const containerLeft = containerRef.current?.getBoundingClientRect().left ?? 0;
            const newWidth = Math.max(300, Math.min(600, clientX - containerLeft));
            setListWidth(newWidth);
          }}
        />
      )}

      {/* Detail/Editor Panel */}
      {showDetail && (
        <div
          className={cn(
            'flex-1 flex flex-col min-w-0 h-full z-50 lg:z-auto transition-all duration-500 ease-in-out',
            'fixed inset-0 bg-background lg:relative lg:inset-auto lg:bg-transparent',
            'animate-in slide-in-from-right-full lg:animate-none'
          )}
        >
          <EndpointDetail
            form={form}
            selectedId={selectedId}
            isCreating={isCreating}
            isDirty={isDirty}
            saving={saving}
            testLoading={testLoading}
            detailTab={detailTab}
            copiedSlug={copiedSlug}
            onUpdateForm={updateForm}
            onCopySlug={copySlugUrl}
            onCloseDetail={closeDetail}
            onSave={handleSave}
            onTest={handleTest}
            onTabChange={setDetailTab}
            onCopySnippet={handleCopySnippet}
            generateCopySnippet={handleGenerateDetailSnippet}
            showTestConsole={showTestConsole}
          >
            {detailTab === 'configure' && (
              <EndpointConfig form={form} onUpdateForm={updateForm} autoSlugRef={autoSlugRef} />
            )}

            {detailTab === 'code' && (
              <EndpointEditor
                form={form}
                onUpdateForm={updateForm}
                onRun={!isCreating && selectedId ? handleTest : undefined}
                onSave={handleSave}
              />
            )}

            {detailTab === 'docs' && (
              <EndpointDocs form={form} onUpdateForm={updateForm} onSave={handleSave} />
            )}

            {detailTab === 'auth' && (
              <EndpointAuth
                form={form}
                isCreating={isCreating}
                tokens={tokens}
                tokensLoading={tokensLoading}
                newTokenName={newTokenName}
                generatedToken={generatedToken}
                onUpdateForm={updateForm}
                onGenerateToken={handleGenerateToken}
                onRevokeToken={handleRevokeToken}
                onSetNewTokenName={setNewTokenName}
                exampleTab={exampleTab}
                onSetExampleTab={setExampleTab}
                onCopySnippet={handleCopySnippet}
              />
            )}

            {detailTab === 'logs' && (
              <EndpointLogs logs={logs} logsLoading={logsLoading} isCreating={isCreating} />
            )}

            {detailTab === 'settings' && (
              <EndpointSettings
                form={form}
                selectedEndpoint={selectedEndpoint}
                selectedId={selectedId}
                isCreating={isCreating}
                onUpdateForm={updateForm}
                onDuplicate={handleDuplicate}
                onDelete={setDeleteTarget}
              />
            )}

            {showTestConsole && (
              <div className="fixed bottom-0 right-0 left-0 lg:left-[auto] lg:w-[calc(100%-listWidth-3rem)] pointer-events-none">
                <div className="pointer-events-auto">
                  <EndpointTestConsole
                    testBody={testBody}
                    testResult={testResult}
                    testLoading={testLoading}
                    showCopyRequestMenu={showCopyRequestMenu}
                    copyRequestMenuRef={copyRequestMenuRef}
                    onSetTestBody={setTestBody}
                    onToggleCopyMenu={() => setShowCopyRequestMenu(!showCopyRequestMenu)}
                    onClose={() => setShowTestConsole(false)}
                    onCopySnippet={(format) => {
                      navigator.clipboard.writeText(generateCopySnippet(format));
                      toast({ title: 'Copied to clipboard', variant: 'success' });
                      setShowCopyRequestMenu(false);
                    }}
                    onCopyResponse={() => {
                      if (testResult) {
                        navigator.clipboard.writeText(testResult.body);
                        toast({ title: 'Response copied', variant: 'success' });
                      }
                    }}
                    onRun={handleTest}
                  />
                </div>
              </div>
            )}
          </EndpointDetail>
        </div>
      )}

      {/* Template Gallery Modal */}
      {showTemplates && (
        <TemplateGallery
          templates={templates}
          onClose={() => setShowTemplates(false)}
          onCreateFromTemplate={createFromTemplate}
        />
      )}

      {/* Modals */}
      <ConfirmationModal
        isOpen={!!deleteTarget}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        title="Terminate Endpoint"
        message={`Are you sure you want to permanently delete "${deleteTarget?.name}"? All associated tokens and execution history will be purged.`}
        confirmLabel="Terminate"
        variant="danger"
        verificationText={deleteTarget?.slug}
      />

      <ConfirmationModal
        isOpen={showDiscardModal}
        onConfirm={confirmDiscard}
        onCancel={() => setShowDiscardModal(false)}
        title="Unsaved Changes detected"
        message="Your modifications have not been committed. Discarding now will revert all changes to their previous state."
        confirmLabel="Discard"
        cancelLabel="Continue Editing"
        variant="warning"
      />
    </div>
  );
}
