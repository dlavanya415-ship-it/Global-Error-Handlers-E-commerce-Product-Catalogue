import {FormEvent, useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {CategoryGlyph} from './components/CategoryGlyph.tsx';

interface Product {
  sku: string;
  name: string;
  category: string;
  brand: string;
  price: number;
  stockQuantity: number;
  inStock: boolean;
  rating: number;
  updatedAt: string;
}

interface PagedProductResponse {
  items: Product[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  queryDurationNanos: number;
  queryDurationMs: number;
  correlationId: string;
}

interface ApiErrorResponse {
  timestamp: string;
  status: number;
  error: string;
  code: string;
  message: string;
  path: string;
  correlationId: string;
  fieldErrors: Array<{field: string; message: string}>;
}

interface BenchmarkSnapshot {
  loadedRecordCount: number;
  initializationNanos: number;
  initializationMs: number;
  filteredQueryNanos: number;
  filteredQueryMs: number;
  skuLookupNanos: number;
  skuLookupMs: number;
  errorHandlingOverheadNanos: number;
  errorHandlingOverheadMs: number;
  configuredMaxPageSize: number;
  configuredMaxRecordCount: number;
  configuredDefaultPageSize: number;
  categories: string[];
  securityChecks: {
    noHardcodedSecrets: boolean;
    checkedConfigFiles: string[];
    crlfAndAngleBracketProtection: boolean;
    sanitizedLogging: boolean;
    leastPrivilegeContainerConfigured: boolean;
  };
  sampleLookupSku: string;
  measuredAt: string;
}

interface StructuredLogEntry {
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  correlationId: string;
  httpMethod: string;
  requestPath: string;
  logger: string;
  message: string;
}

type ActiveSection = 'catalogue' | 'sandbox' | 'benchmarks' | 'architecture';

interface ProbePreset {
  id: string;
  label: string;
  expectedStatus: number;
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  body?: string;
  description: string;
}

const PROBE_PRESETS: ProbePreset[] = [
  {
    id: 'not-found',
    label: 'Missing SKU (404)',
    expectedStatus: 404,
    method: 'GET',
    url: '/api/v1/products/SKU-99999',
    description: 'Triggers ResourceNotFoundException when an unknown SKU is queried.',
  },
  {
    id: 'crlf',
    label: 'CR/LF Injection (400)',
    expectedStatus: 400,
    method: 'GET',
    url: '/api/v1/products?q=Audio%0d%0aX-Injected:true',
    description: 'Blocks CR/LF characters in query parameters to prevent header and log injection.',
  },
  {
    id: 'xss-angle',
    label: 'HTML Angle Brackets (400)',
    expectedStatus: 400,
    method: 'GET',
    url: '/api/v1/products?q=%3Cscript%3Ealert(1)%3C/script%3E',
    description: 'Rejects raw < and > characters across query strings and JSON payloads.',
  },
  {
    id: 'bounds',
    label: 'Out-of-Bounds Page (400)',
    expectedStatus: 400,
    method: 'GET',
    url: '/api/v1/products?page=-1&size=500',
    description: 'Enforces bounded pagination parameters (page >= 0, size <= 100).',
  },
  {
    id: 'malformed-json',
    label: 'Malformed JSON (400)',
    expectedStatus: 400,
    method: 'POST',
    url: '/api/v1/products',
    body: '{"sku": "SKU-77777", "price": ',
    description: 'Maps broken JSON syntax to MALFORMED_PAYLOAD without exposing parser stack traces.',
  },
  {
    id: 'unsupported-method',
    label: 'Unsupported Method (405)',
    expectedStatus: 405,
    method: 'DELETE',
    url: '/api/v1/products',
    description: 'Returns structured METHOD_NOT_SUPPORTED error instead of default server HTML.',
  },
  {
    id: 'duplicate-sku',
    label: 'Duplicate SKU (409)',
    expectedStatus: 409,
    method: 'POST',
    url: '/api/v1/products',
    body: JSON.stringify(
      {
        sku: 'SKU-00001',
        name: 'Duplicate Reference Unit',
        category: 'Audio & Acoustics',
        brand: 'Klangwerk',
        price: 199.0,
        stockQuantity: 10,
      },
      null,
      2,
    ),
    description: 'Enforces unique SKU constraint via DuplicateSkuException (409 Conflict).',
  },
  {
    id: 'unexpected-500',
    label: 'Sanitized 500 Fault',
    expectedStatus: 500,
    method: 'GET',
    url: '/api/v1/diagnostics/simulate-unexpected',
    description: 'Catches unhandled server exceptions, logs internally, and returns a safe generic message.',
  },
];

const CATEGORIES = [
  'All Categories',
  'Audio & Acoustics',
  'Precision Optics',
  'Industrial Lighting',
  'Workstation Hardware',
  'Measurement Tools',
];

function formatCurrency(value: number): string {
  return `$${value.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

export default function App() {
  const [section, setSection] = useState<ActiveSection>('catalogue');

  // Catalogue state
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All Categories');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(24);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');

  const [catalogData, setCatalogData] = useState<PagedProductResponse | null>(null);
  const [catalogError, setCatalogError] = useState<ApiErrorResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);

  // Selected Product Detail Drawer
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Create Product Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    sku: 'SKU-15001',
    name: '',
    category: 'Audio & Acoustics',
    brand: 'Klangwerk',
    price: '249.00',
    stockQuantity: '15',
  });
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<ApiErrorResponse | null>(null);
  const [createSuccess, setCreateSuccess] = useState<Product | null>(null);

  // Sandbox state
  const [probeMethod, setProbeMethod] = useState<'GET' | 'POST' | 'DELETE'>('GET');
  const [probeUrl, setProbeUrl] = useState('/api/v1/products/SKU-99999');
  const [probeBody, setProbeBody] = useState('');
  const [probeCorrelationHeader, setProbeCorrelationHeader] = useState('');
  const [probeRunning, setProbeRunning] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    status: number;
    correlationId: string;
    durationMs: number;
    payload: unknown;
  } | null>(null);
  const [logs, setLogs] = useState<StructuredLogEntry[]>([]);

  // Benchmarks state
  const [benchmarks, setBenchmarks] = useState<BenchmarkSnapshot | null>(null);
  const [benchmarksLoading, setBenchmarksLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(0);
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const fetchProducts = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);

    const params = new URLSearchParams();
    if (debouncedQuery.trim() !== '') params.set('q', debouncedQuery);
    if (selectedCategory !== 'All Categories') params.set('category', selectedCategory);
    if (inStockOnly) params.set('inStock', 'true');
    if (minPrice.trim() !== '') params.set('minPrice', minPrice.trim());
    if (maxPrice.trim() !== '') params.set('maxPrice', maxPrice.trim());
    params.set('page', String(page));
    params.set('size', String(pageSize));

    try {
      const res = await fetch(`/api/v1/products?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setCatalogError(json as ApiErrorResponse);
        setCatalogData(null);
      } else {
        setCatalogData(json as PagedProductResponse);
      }
    } catch {
      setCatalogError({
        timestamp: new Date().toISOString(),
        status: 503,
        error: 'Service Unavailable',
        code: 'NETWORK_ERROR',
        message: 'Unable to reach product catalogue endpoint.',
        path: '/api/v1/products',
        correlationId: 'client',
        fieldErrors: [],
      });
    } finally {
      setCatalogLoading(false);
    }
  }, [debouncedQuery, selectedCategory, inStockOnly, minPrice, maxPrice, page, pageSize]);

  const fetchBenchmarks = useCallback(async () => {
    setBenchmarksLoading(true);
    try {
      const res = await fetch('/api/v1/diagnostics/benchmarks');
      if (res.ok) {
        const json = (await res.json()) as BenchmarkSnapshot;
        setBenchmarks(json);
      }
    } finally {
      setBenchmarksLoading(false);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/diagnostics/logs');
      if (res.ok) {
        const json = (await res.json()) as {entries: StructuredLogEntry[]};
        setLogs(json.entries);
      }
    } catch {
      // Ignore transient log polling failure
    }
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  useEffect(() => {
    fetchBenchmarks();
  }, [fetchBenchmarks]);

  useEffect(() => {
    if (section === 'sandbox') {
      fetchLogs();
    }
  }, [section, fetchLogs]);

  async function inspectProduct(sku: string) {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/v1/products/${encodeURIComponent(sku)}`);
      if (res.ok) {
        const product = (await res.json()) as Product;
        setSelectedProduct(product);
      }
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setCreateSubmitting(true);
    setCreateError(null);
    setCreateSuccess(null);

    try {
      const res = await fetch('/api/v1/products', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          sku: createForm.sku,
          name: createForm.name,
          category: createForm.category,
          brand: createForm.brand,
          price: Number(createForm.price),
          stockQuantity: Number(createForm.stockQuantity),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setCreateError(json as ApiErrorResponse);
      } else {
        setCreateSuccess(json as Product);
        fetchProducts();
        fetchBenchmarks();
      }
    } finally {
      setCreateSubmitting(false);
    }
  }

  async function runProbe(
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    body?: string,
    correlationOverride?: string,
  ) {
    setProbeRunning(true);
    const start = performance.now();
    try {
      const headers: Record<string, string> = {};
      if (method === 'POST') headers['Content-Type'] = 'application/json';
      if (correlationOverride && correlationOverride.trim() !== '') {
        headers['X-Correlation-Id'] = correlationOverride.trim();
      }
      const res = await fetch(url, {
        method,
        headers,
        body: method === 'POST' ? body ?? '' : undefined,
      });
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      const correlationId = res.headers.get('X-Correlation-Id') ?? 'none';
      const payload = await res.json();
      setProbeResult({status: res.status, correlationId, durationMs, payload});
      await fetchLogs();
    } finally {
      setProbeRunning(false);
    }
  }

  function applyPreset(preset: ProbePreset) {
    setProbeMethod(preset.method);
    setProbeUrl(preset.url);
    setProbeBody(preset.body ?? '');
    runProbe(preset.method, preset.url, preset.body, probeCorrelationHeader);
  }

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-900">
      {/* Three-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-zinc-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setSection('catalogue')}
            className="text-lg font-bold tracking-tight text-zinc-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Vanguard Catalogue
          </button>

          <nav className="flex items-center gap-6 overflow-x-auto" aria-label="Primary navigation">
            {(
              [
                ['catalogue', 'Catalogue'],
                ['sandbox', 'Error Sandbox'],
                ['benchmarks', 'Benchmarks'],
                ['architecture', 'Architecture'],
              ] as const
            ).map(([key, label]) => {
              const active = section === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSection(key)}
                  className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors border-b-2 cursor-pointer ${
                    active
                      ? 'text-zinc-900 border-teal-700'
                      : 'text-zinc-600 border-transparent hover:text-zinc-900'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreateSuccess(null);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>New Product</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
        {section === 'catalogue' && (
          <div className="space-y-8">
            {/* Hero / Context Strip */}
            <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-zinc-200">
              <div className="space-y-2 max-w-2xl">
                <h1 className="text-3xl font-bold tracking-tight text-zinc-900 text-balance">
                  Precision Hardware & Equipment Catalogue
                </h1>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Browse, filter, and validate{' '}
                  <span className="font-mono font-medium text-zinc-900 tabular-nums">
                    {benchmarks ? benchmarks.loadedRecordCount.toLocaleString('en-US') : '15,000'}
                  </span>{' '}
                  indexed SKUs backed by centralized exception mapping, CR/LF and HTML input
                  protection, and nanosecond query instrumentation.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-6 shrink-0">
                <div>
                  <div className="text-xs text-zinc-500">Indexed SKUs</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-zinc-900">
                    {benchmarks ? benchmarks.loadedRecordCount.toLocaleString('en-US') : '15,000'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">Query Time</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-zinc-900">
                    {catalogData ? `${catalogData.queryDurationMs.toFixed(2)} ms` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">Max Page Size</div>
                  <div className="text-xl font-semibold font-mono tabular-nums text-zinc-900">
                    {benchmarks ? benchmarks.configuredMaxPageSize : 100}
                  </div>
                </div>
              </div>
            </section>

            {/* Filter & Search Toolbar */}
            <section className="space-y-4">
              <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search SKU, product name, or brand..."
                    aria-label="Search products"
                    className="w-full h-10 pl-10 pr-4 text-sm bg-white border border-zinc-200 rounded-lg text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      step="10"
                      value={minPrice}
                      onChange={(e) => {
                        setMinPrice(e.target.value);
                        setPage(0);
                      }}
                      placeholder="Min $"
                      aria-label="Minimum price"
                      className="w-24 h-10 px-3 text-sm font-mono tabular-nums bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                    <span className="text-zinc-400 text-xs">to</span>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      value={maxPrice}
                      onChange={(e) => {
                        setMaxPrice(e.target.value);
                        setPage(0);
                      }}
                      placeholder="Max $"
                      aria-label="Maximum price"
                      className="w-24 h-10 px-3 text-sm font-mono tabular-nums bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-teal-700"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setInStockOnly((v) => !v);
                      setPage(0);
                    }}
                    className={`h-10 px-3.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      inStockOnly
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    In Stock Only
                  </button>

                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(0);
                    }}
                    aria-label="Items per page"
                    className="h-10 px-3 text-sm font-mono tabular-nums bg-white border border-zinc-200 rounded-lg text-zinc-700 focus:outline-none focus:border-teal-700"
                  >
                    <option value={12}>12 / page</option>
                    <option value={24}>24 / page</option>
                    <option value={48}>48 / page</option>
                    <option value={100}>100 / page</option>
                  </select>

                  <div className="flex items-center p-1 bg-zinc-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Grid view"
                      className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                        viewMode === 'grid' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      <LayoutGrid className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('table')}
                      aria-label="Table view"
                      className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                        viewMode === 'table' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      <List className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Category Filter Buttons */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CATEGORIES.map((category) => {
                  const active = selectedCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(category);
                        setPage(0);
                      }}
                      className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-zinc-900 text-white'
                          : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-100'
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Validation / Security Error Banner when invalid search characters are typed */}
            {catalogError && (
              <div
                role="alert"
                className="bg-red-50 border border-red-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                    <span>
                      {catalogError.status} {catalogError.error} · {catalogError.code}
                    </span>
                  </div>
                  <p className="text-sm text-red-800">{catalogError.message}</p>
                  <p className="text-xs font-mono text-red-700">
                    correlationId: {catalogError.correlationId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setMinPrice('');
                    setMaxPrice('');
                    setPage(0);
                  }}
                  className="px-4 py-2 text-xs font-medium bg-white text-red-900 border border-red-300 rounded-lg hover:bg-red-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Clear Filters
                </button>
              </div>
            )}

            {/* Loading Skeleton */}
            {catalogLoading && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {Array.from({length: 6}).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-56 bg-white border border-zinc-200 rounded-xl p-5 animate-pulse flex flex-col justify-between"
                  >
                    <div className="h-24 bg-zinc-100 rounded-lg" />
                    <div className="space-y-2">
                      <div className="h-3 w-2/3 bg-zinc-100 rounded" />
                      <div className="h-4 w-5/6 bg-zinc-100 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Populated State */}
            {!catalogLoading && catalogData && catalogData.items.length > 0 && (
              <>
                {viewMode === 'grid' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {catalogData.items.map((item) => (
                      <button
                        key={item.sku}
                        type="button"
                        onClick={() => inspectProduct(item.sku)}
                        className="group text-left bg-white border border-zinc-200 rounded-xl p-5 transition-all hover:-translate-y-0.5 hover:shadow-sm hover:border-zinc-300 flex flex-col justify-between gap-4 cursor-pointer"
                      >
                        <div className="h-32 bg-zinc-100/80 rounded-lg flex items-center justify-center relative">
                          <CategoryGlyph category={item.category} />
                          <span className="absolute top-3 left-3 font-mono text-xs text-zinc-500 tabular-nums">
                            {item.sku}
                          </span>
                          <span
                            className={`absolute top-3 right-3 text-xs font-medium ${
                              item.inStock ? 'text-teal-800' : 'text-red-700'
                            }`}
                          >
                            {item.inStock ? `${item.stockQuantity} in stock` : 'Out of stock'}
                          </span>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-xs text-zinc-500 truncate">
                            {item.category} · {item.brand}
                          </div>
                          <h2 className="text-base font-semibold text-zinc-900 group-hover:text-teal-800 transition-colors line-clamp-1">
                            {item.name}
                          </h2>
                          <div className="flex items-center justify-between pt-2">
                            <span className="text-base font-semibold font-mono tabular-nums text-zinc-900">
                              {formatCurrency(item.price)}
                            </span>
                            <span className="text-xs text-zinc-500 font-mono tabular-nums">
                              Rating {item.rating.toFixed(1)}
                            </span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-zinc-200 bg-zinc-50/70 text-xs font-medium text-zinc-500">
                            <th className="py-3 px-4">SKU</th>
                            <th className="py-3 px-4">Product Name</th>
                            <th className="py-3 px-4">Category</th>
                            <th className="py-3 px-4">Brand</th>
                            <th className="py-3 px-4">Availability</th>
                            <th className="py-3 px-4 text-right">Price</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 text-sm">
                          {catalogData.items.map((item) => (
                            <tr
                              key={item.sku}
                              onClick={() => inspectProduct(item.sku)}
                              className="hover:bg-zinc-50 transition-colors cursor-pointer"
                            >
                              <td className="py-2.5 px-4 font-mono text-xs text-zinc-600 tabular-nums whitespace-nowrap">
                                {item.sku}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-zinc-900">{item.name}</td>
                              <td className="py-2.5 px-4 text-zinc-600 whitespace-nowrap">{item.category}</td>
                              <td className="py-2.5 px-4 text-zinc-600 whitespace-nowrap">{item.brand}</td>
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <span className={item.inStock ? 'text-teal-800' : 'text-red-700'}>
                                  {item.inStock ? `In stock (${item.stockQuantity})` : 'Out of stock'}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono font-medium tabular-nums text-zinc-900 whitespace-nowrap">
                                {formatCurrency(item.price)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Pagination Bar */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
                  <div className="text-xs text-zinc-600 font-mono tabular-nums">
                    Showing {catalogData.page * catalogData.size + 1}–
                    {Math.min((catalogData.page + 1) * catalogData.size, catalogData.totalElements)} of{' '}
                    {catalogData.totalElements.toLocaleString('en-US')} matching SKUs · correlationId:{' '}
                    {catalogData.correlationId}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-zinc-200 rounded-lg text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Previous</span>
                    </button>
                    <span className="px-3 text-xs font-mono tabular-nums text-zinc-700">
                      Page {catalogData.page + 1} of {Math.max(1, catalogData.totalPages)}
                    </span>
                    <button
                      type="button"
                      disabled={catalogData.page + 1 >= catalogData.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-zinc-200 rounded-lg text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <span>Next</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Empty State */}
            {!catalogLoading && !catalogError && catalogData && catalogData.items.length === 0 && (
              <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-3">
                <h2 className="text-lg font-semibold text-zinc-900">No matching products found</h2>
                <p className="text-sm text-zinc-600 max-w-md mx-auto">
                  Adjust your search keywords, price ceiling, or category selection to view indexed SKUs.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setSelectedCategory('All Categories');
                    setMinPrice('');
                    setMaxPrice('');
                    setInStockOnly(false);
                    setPage(0);
                  }}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer"
                >
                  Reset All Filters
                </button>
              </div>
            )}
          </div>
        )}

        {section === 'sandbox' && (
          <div className="space-y-8">
            <section className="space-y-2 pb-6 border-b border-zinc-200">
              <h1 className="text-3xl font-bold tracking-tight text-zinc-900">
                Global Error Handler & Security Validation Sandbox
              </h1>
              <p className="text-sm text-zinc-600 max-w-3xl">
                Execute live HTTP probes against the API error handler (mirroring Spring Boot&apos;s{' '}
                <code className="font-mono text-zinc-900">@RestControllerAdvice</code> and SLF4J/Logback MDC
                correlation filter). Every rejection returns a structured JSON error payload with an explicit
                correlation ID and sanitized server log entry.
              </p>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              {/* Left column: Preset Fault Triggers & Custom Probe */}
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-zinc-900">Scenario Probes</h2>
                  <div className="divide-y divide-zinc-200 bg-white border border-zinc-200 rounded-xl overflow-hidden">
                    {PROBE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className="w-full text-left px-4 py-3 hover:bg-zinc-50 transition-colors flex items-center justify-between gap-4 cursor-pointer"
                      >
                        <div className="space-y-0.5">
                          <div className="text-sm font-medium text-zinc-900">
                            {preset.label}
                          </div>
                          <div className="text-xs text-zinc-500">{preset.description}</div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold text-zinc-900">Custom Request Probe</h2>
                  <div className="flex gap-2">
                    <select
                      value={probeMethod}
                      onChange={(e) => setProbeMethod(e.target.value as 'GET' | 'POST' | 'DELETE')}
                      aria-label="HTTP method"
                      className="h-10 px-3 text-sm font-mono bg-zinc-50 border border-zinc-200 rounded-lg"
                    >
                      <option value="GET">GET</option>
                      <option value="POST">POST</option>
                      <option value="DELETE">DELETE</option>
                    </select>
                    <input
                      type="text"
                      value={probeUrl}
                      onChange={(e) => setProbeUrl(e.target.value)}
                      aria-label="Request URL"
                      className="flex-1 h-10 px-3 text-xs font-mono bg-white border border-zinc-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-500 mb-1">
                      Optional X-Correlation-Id Header (CR/LF headers are auto-replaced)
                    </label>
                    <input
                      type="text"
                      value={probeCorrelationHeader}
                      onChange={(e) => setProbeCorrelationHeader(e.target.value)}
                      placeholder="e.g. audit-run-2026-01"
                      className="w-full h-9 px-3 text-xs font-mono bg-white border border-zinc-200 rounded-lg"
                    />
                  </div>
                  {probeMethod === 'POST' && (
                    <div>
                      <label className="block text-xs text-zinc-500 mb-1">JSON Request Body</label>
                      <textarea
                        rows={5}
                        value={probeBody}
                        onChange={(e) => setProbeBody(e.target.value)}
                        className="w-full p-3 text-xs font-mono bg-white border border-zinc-200 rounded-lg"
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={probeRunning}
                    onClick={() => runProbe(probeMethod, probeUrl, probeBody, probeCorrelationHeader)}
                    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                  >
                    {probeRunning ? 'Executing Probe...' : 'Send Request'}
                  </button>
                </div>
              </div>

              {/* Right column: JSON Error Response & MDC Log Stream */}
              <div className="lg:col-span-7 space-y-6">
                <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <h2 className="text-sm font-semibold text-zinc-900">JSON Response Payload</h2>
                    {probeResult && (
                      <div className="text-xs font-mono tabular-nums text-zinc-600">
                        HTTP {probeResult.status} · {probeResult.durationMs} ms · corr=
                        {probeResult.correlationId}
                      </div>
                    )}
                  </div>
                  <pre className="p-4 bg-zinc-950 text-zinc-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed min-h-[200px]">
                    {probeResult
                      ? JSON.stringify(probeResult.payload, null, 2)
                      : 'Select any scenario probe on the left to inspect the structured error JSON and correlationId.'}
                  </pre>
                </div>

                <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-zinc-900">
                      Sanitized MDC Correlation Logs (Recent 12 Entries)
                    </h2>
                    <button
                      type="button"
                      onClick={fetchLogs}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Refresh</span>
                    </button>
                  </div>
                  <div className="divide-y divide-zinc-200 max-h-80 overflow-y-auto">
                    {logs.slice(0, 12).map((entry, idx) => {
                      const highlighted =
                        probeResult && entry.correlationId === probeResult.correlationId;
                      return (
                        <div
                          key={`${entry.timestamp}-${idx}`}
                          className={`py-2.5 px-2 text-xs font-mono space-y-1 ${
                            highlighted ? 'bg-teal-50/70' : ''
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2 text-zinc-500">
                            <span
                              className={
                                entry.level === 'ERROR'
                                  ? 'text-red-700 font-semibold'
                                  : entry.level === 'WARN'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-teal-800 font-semibold'
                              }
                            >
                              {entry.level}
                            </span>
                            <span>·</span>
                            <span className="text-zinc-700">corr={entry.correlationId}</span>
                            <span>·</span>
                            <span>
                              {entry.httpMethod} {entry.requestPath}
                            </span>
                          </div>
                          <div className="text-zinc-900 break-words">{entry.message}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'benchmarks' && (
          <div className="space-y-8">
            <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-zinc-200">
              <div className="space-y-2">
                <h1 className="text-3xl font-bold tracking-tight text-zinc-900">
                  15,000-Record Scale & Nanosecond Benchmarks
                </h1>
                <p className="text-sm text-zinc-600 max-w-2xl">
                  Live high-resolution timings measured against the active{' '}
                  <span className="font-mono text-zinc-900 tabular-nums">15,000</span>-SKU dataset, plus
                  startup security and external configuration bound verification.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchBenchmarks}
                disabled={benchmarksLoading}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 ${benchmarksLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Re-run Live Benchmark</span>
              </button>
            </section>

            {benchmarks && (
              <div className="space-y-8">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                    <div className="text-xs text-zinc-500">15,000-Record Startup Load</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
                      {benchmarks.initializationMs.toFixed(3)} ms
                    </div>
                    <div className="text-xs font-mono tabular-nums text-zinc-500">
                      {benchmarks.initializationNanos.toLocaleString('en-US')} ns
                    </div>
                  </div>
                  <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                    <div className="text-xs text-zinc-500">Multi-Criteria Filter Scan</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
                      {benchmarks.filteredQueryMs.toFixed(3)} ms
                    </div>
                    <div className="text-xs font-mono tabular-nums text-zinc-500">
                      {benchmarks.filteredQueryNanos.toLocaleString('en-US')} ns
                    </div>
                  </div>
                  <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                    <div className="text-xs text-zinc-500">O(1) Hash Index SKU Lookup</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
                      {benchmarks.skuLookupMs.toFixed(4)} ms
                    </div>
                    <div className="text-xs font-mono tabular-nums text-zinc-500">
                      {benchmarks.skuLookupNanos.toLocaleString('en-US')} ns ({benchmarks.sampleLookupSku})
                    </div>
                  </div>
                  <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                    <div className="text-xs text-zinc-500">Error Payload Formatting</div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
                      {benchmarks.errorHandlingOverheadMs.toFixed(4)} ms
                    </div>
                    <div className="text-xs font-mono tabular-nums text-zinc-500">
                      {benchmarks.errorHandlingOverheadNanos.toLocaleString('en-US')} ns
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                    <h2 className="text-base font-semibold text-zinc-900">
                      Startup Security & Policy Checks
                    </h2>
                    <div className="divide-y divide-zinc-200 text-sm">
                      {[
                        ['Zero Hardcoded Secrets in Config', benchmarks.securityChecks.noHardcodedSecrets],
                        ['CR/LF & HTML Angle-Bracket Guard', benchmarks.securityChecks.crlfAndAngleBracketProtection],
                        ['Log Sanitization & Masking', benchmarks.securityChecks.sanitizedLogging],
                        ['Non-Root Read-Only Container Spec', benchmarks.securityChecks.leastPrivilegeContainerConfigured],
                      ].map(([label, ok]) => (
                        <div key={String(label)} className="py-3 flex items-center justify-between">
                          <span className="text-zinc-700">{label}</span>
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800">
                            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                            <span>{ok ? 'Verified' : 'Attention'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                    <h2 className="text-base font-semibold text-zinc-900">
                      Externalized Configuration Bounds
                    </h2>
                    <div className="divide-y divide-zinc-200 text-sm">
                      <div className="py-3 flex items-center justify-between">
                        <span className="text-zinc-700">Initial Record Count</span>
                        <span className="font-mono tabular-nums text-zinc-900">
                          {benchmarks.loadedRecordCount.toLocaleString('en-US')}
                        </span>
                      </div>
                      <div className="py-3 flex items-center justify-between">
                        <span className="text-zinc-700">Max Record Capacity</span>
                        <span className="font-mono tabular-nums text-zinc-900">
                          {benchmarks.configuredMaxRecordCount.toLocaleString('en-US')}
                        </span>
                      </div>
                      <div className="py-3 flex items-center justify-between">
                        <span className="text-zinc-700">Default Page Size</span>
                        <span className="font-mono tabular-nums text-zinc-900">
                          {benchmarks.configuredDefaultPageSize}
                        </span>
                      </div>
                      <div className="py-3 flex items-center justify-between">
                        <span className="text-zinc-700">Max Page Size Bound</span>
                        <span className="font-mono tabular-nums text-zinc-900">
                          {benchmarks.configuredMaxPageSize}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'architecture' && (
          <div className="space-y-8 max-w-4xl">
            <section className="space-y-2 pb-6 border-b border-zinc-200">
              <h1 className="text-3xl font-bold tracking-tight text-zinc-900">
                Spring Boot Architecture, Trade-Offs & Next Improvements
              </h1>
              <p className="text-sm text-zinc-600">
                Complete Java 21 + Maven Spring Boot 3.4 project included at the repository root alongside
                container hardening, CI automation, and JUnit 5 + MockMvc test suites.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-zinc-900">
                01. Centralized @RestControllerAdvice Exception Mapping
              </h2>
              <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500">
                      <th className="py-2.5 px-4">Exception Class</th>
                      <th className="py-2.5 px-4">HTTP Status</th>
                      <th className="py-2.5 px-4">Error Code</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">ResourceNotFoundException</td>
                      <td className="py-2.5 px-4 font-mono text-xs">404 Not Found</td>
                      <td className="py-2.5 px-4 font-mono text-xs">RESOURCE_NOT_FOUND</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">InvalidInputSecurityException</td>
                      <td className="py-2.5 px-4 font-mono text-xs">400 Bad Request</td>
                      <td className="py-2.5 px-4 font-mono text-xs">INPUT_SECURITY_VIOLATION</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">MethodArgumentNotValidException</td>
                      <td className="py-2.5 px-4 font-mono text-xs">400 Bad Request</td>
                      <td className="py-2.5 px-4 font-mono text-xs">VALIDATION_ERROR</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">HttpMessageNotReadableException</td>
                      <td className="py-2.5 px-4 font-mono text-xs">400 Bad Request</td>
                      <td className="py-2.5 px-4 font-mono text-xs">MALFORMED_PAYLOAD</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">HttpRequestMethodNotSupportedException</td>
                      <td className="py-2.5 px-4 font-mono text-xs">405 Method Not Allowed</td>
                      <td className="py-2.5 px-4 font-mono text-xs">METHOD_NOT_SUPPORTED</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">DuplicateSkuException</td>
                      <td className="py-2.5 px-4 font-mono text-xs">409 Conflict</td>
                      <td className="py-2.5 px-4 font-mono text-xs">DUPLICATE_SKU</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono text-xs">Exception (fallback)</td>
                      <td className="py-2.5 px-4 font-mono text-xs">500 Internal Server Error</td>
                      <td className="py-2.5 px-4 font-mono text-xs">INTERNAL_ERROR</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                <h3 className="text-sm font-semibold text-zinc-900">Trade-Offs</h3>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  In-memory hash index plus ordered list avoids database I/O and keeps 15,000-record queries
                  sub-millisecond, trading multi-instance persistence for zero external dependencies during
                  single-command runs.
                </p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                <h3 className="text-sm font-semibold text-zinc-900">Current Limits</h3>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Catalog capacity is capped at 50,000 records in memory, full-text filtering performs a linear
                  scan over the ordered list, and created products reset on container restart.
                </p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
                <h3 className="text-sm font-semibold text-zinc-900">Next Improvements</h3>
                <p className="text-xs text-zinc-600 leading-relaxed">
                  Back the repository with PostgreSQL + Flyway migrations, add inverted category/token indexes
                  for 1M+ SKUs, and export OpenTelemetry spans alongside MDC correlation IDs.
                </p>
              </div>
            </section>

            <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-900">One-Command Run Instructions</h2>
              <pre className="p-4 bg-zinc-950 text-zinc-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
{`# Run JUnit 5 + MockMvc tests & build Spring Boot JAR
mvn -B test package

# Build & run hardened least-privilege Docker container
docker compose up --build`}
              </pre>
            </section>
          </div>
        )}
      </main>

      {/* Product Detail Drawer */}
      {selectedProduct && (
        <div
          className="fixed inset-0 z-40 bg-zinc-950/40 flex justify-end"
          onClick={() => setSelectedProduct(null)}
        >
          <div
            className="w-full max-w-md bg-white h-full p-6 overflow-y-auto shadow-xl flex flex-col justify-between"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-zinc-500">{selectedProduct.sku}</span>
                <button
                  type="button"
                  onClick={() => setSelectedProduct(null)}
                  aria-label="Close product detail"
                  className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="h-48 bg-zinc-100 rounded-xl flex items-center justify-center">
                {detailLoading ? (
                  <span className="text-xs text-zinc-500">Loading...</span>
                ) : (
                  <CategoryGlyph category={selectedProduct.category} />
                )}
              </div>

              <div className="space-y-2">
                <div className="text-xs text-zinc-500">
                  {selectedProduct.category} · {selectedProduct.brand}
                </div>
                <h2 className="text-2xl font-bold text-zinc-900">{selectedProduct.name}</h2>
                <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-900">
                  {formatCurrency(selectedProduct.price)}
                </div>
              </div>

              <div className="divide-y divide-zinc-200 border-t border-b border-zinc-200 text-sm">
                <div className="py-3 flex justify-between">
                  <span className="text-zinc-500">Availability</span>
                  <span className={selectedProduct.inStock ? 'text-teal-800 font-medium' : 'text-red-700 font-medium'}>
                    {selectedProduct.inStock
                      ? `${selectedProduct.stockQuantity} units available`
                      : 'Out of stock'}
                  </span>
                </div>
                <div className="py-3 flex justify-between">
                  <span className="text-zinc-500">Customer Rating</span>
                  <span className="font-mono tabular-nums text-zinc-900">
                    {selectedProduct.rating.toFixed(1)} / 5.0
                  </span>
                </div>
                <div className="py-3 flex justify-between">
                  <span className="text-zinc-500">Last Updated</span>
                  <span className="font-mono text-xs tabular-nums text-zinc-700">
                    {selectedProduct.updatedAt}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedProduct(null);
                setSection('sandbox');
                applyPreset({
                  id: 'inspect-sku',
                  label: 'Inspect SKU',
                  expectedStatus: 200,
                  method: 'GET',
                  url: `/api/v1/products/${selectedProduct.sku}`,
                  description: 'Direct SKU lookup',
                });
              }}
              className="w-full py-2.5 px-4 text-sm font-medium bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 cursor-pointer"
            >
              Inspect Raw API Payload in Sandbox
            </button>
          </div>
        </div>
      )}

      {/* Create Product Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-40 bg-zinc-950/40 flex items-center justify-center p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-xl border border-zinc-200 p-6 space-y-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-zinc-900">Add Product to Catalogue</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateProduct} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">SKU</label>
                  <input
                    type="text"
                    required
                    value={createForm.sku}
                    onChange={(e) => setCreateForm((f) => ({...f, sku: e.target.value}))}
                    placeholder="SKU-15001"
                    className="w-full h-10 px-3 text-sm font-mono border border-zinc-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Brand</label>
                  <input
                    type="text"
                    required
                    value={createForm.brand}
                    onChange={(e) => setCreateForm((f) => ({...f, brand: e.target.value}))}
                    className="w-full h-10 px-3 text-sm border border-zinc-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={createForm.name}
                  onChange={(e) => setCreateForm((f) => ({...f, name: e.target.value}))}
                  placeholder="e.g. Klangwerk Studio Monitor M4"
                  className="w-full h-10 px-3 text-sm border border-zinc-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Category</label>
                  <select
                    value={createForm.category}
                    onChange={(e) => setCreateForm((f) => ({...f, category: e.target.value}))}
                    className="w-full h-10 px-2.5 text-sm border border-zinc-200 rounded-lg bg-white"
                  >
                    {CATEGORIES.filter((c) => c !== 'All Categories').map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Price ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={createForm.price}
                    onChange={(e) => setCreateForm((f) => ({...f, price: e.target.value}))}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-zinc-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Stock</label>
                  <input
                    type="number"
                    required
                    value={createForm.stockQuantity}
                    onChange={(e) => setCreateForm((f) => ({...f, stockQuantity: e.target.value}))}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-zinc-200 rounded-lg"
                  />
                </div>
              </div>

              {createError && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800 space-y-1">
                  <div className="font-semibold">
                    {createError.status} {createError.code} — {createError.message}
                  </div>
                  {createError.fieldErrors.length > 0 && (
                    <ul className="list-disc pl-4 space-y-0.5">
                      {createError.fieldErrors.map((fe, idx) => (
                        <li key={idx}>
                          <span className="font-mono">{fe.field}</span>: {fe.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {createSuccess && (
                <div className="bg-teal-50 border border-teal-200 rounded-lg p-3 text-xs text-teal-900 flex items-center gap-2">
                  <Check className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                  <span>
                    Created <span className="font-mono font-semibold">{createSuccess.sku}</span> and
                    indexed in catalogue.
                  </span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-zinc-700 bg-white border border-zinc-200 rounded-lg hover:bg-zinc-50 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={createSubmitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                >
                  {createSubmitting ? 'Saving...' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <footer className="border-t border-zinc-200 bg-white mt-12">
        <div className="max-w-7xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <span>Vanguard Product Catalogue · Spring Boot (Java 21) & Interactive Workbench</span>
          <span>15,000 SKUs · Centralized Exception Handling · Zero Hardcoded Secrets</span>
        </div>
      </footer>
    </div>
  );
}
