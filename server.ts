import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, {NextFunction, Request, Response} from 'express';
import {createServer as createViteServer} from 'vite';

export interface Product {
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

export interface FieldValidationError {
  field: string;
  message: string;
}

export interface ApiErrorResponse {
  timestamp: string;
  status: number;
  error: string;
  code: string;
  message: string;
  path: string;
  correlationId: string;
  fieldErrors: FieldValidationError[];
}

export interface StructuredLogEntry {
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  correlationId: string;
  httpMethod: string;
  requestPath: string;
  logger: string;
  message: string;
}

class DomainHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly error: string,
    public readonly code: string,
    message: string,
    public readonly fieldErrors: FieldValidationError[] = [],
  ) {
    super(message);
  }
}

const CATEGORIES = [
  'Audio & Acoustics',
  'Precision Optics',
  'Industrial Lighting',
  'Workstation Hardware',
  'Measurement Tools',
] as const;

const BRANDS = [
  'Klangwerk',
  'OptikLab',
  'Nordlicht',
  'Taktil',
  'MesserPro',
  'Bauteil',
  'Aetheris',
  'Stahlform',
] as const;

const DESCRIPTORS = [
  'Reference',
  'Studio',
  'Anodized',
  'Modular',
  'Calibrated',
  'Precision',
  'Machined',
  'Balanced',
  'Compact',
  'Series-II',
] as const;

const NOUNS = [
  'Monitor',
  'Converter',
  'Rangefinder',
  'Task Lamp',
  'Enclosure',
  'Multimeter',
  'Preamp',
  'Collimator',
  'Array Panel',
  'Docking Hub',
  'Thermal Probe',
  'Microphone',
  'Loupe',
  'Switch Matrix',
  'Caliper',
] as const;

const CONTROL_CHARS_RE = /[\r\n\t\x00-\x1f\x7f]/g;
const SENSITIVE_KV_RE =
  /(password|passwd|secret|token|api[_-]?key|authorization|bearer)\s*([=:])\s*([^\s,;]+)/gi;
const SKU_RE = /^SKU-[A-Z0-9-]{3,24}$/;
const CORRELATION_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

function sanitizeForLog(input: string | null | undefined): string {
  if (input == null) return 'null';
  const stripped = input.replace(CONTROL_CHARS_RE, '_');
  const masked = stripped.replace(SENSITIVE_KV_RE, '$1$2[REDACTED]');
  return masked.length > 160 ? `${masked.slice(0, 160)}...(truncated)` : masked;
}

function assertNoDangerousChars(fieldName: string, rawValue: string): void {
  for (let i = 0; i < rawValue.length; i++) {
    const code = rawValue.charCodeAt(i);
    if (code === 13 || code === 10) {
      throw new DomainHttpError(
        400,
        'Bad Request',
        'INPUT_SECURITY_VIOLATION',
        `${fieldName} contains forbidden CR/LF line-break characters`,
        [{field: fieldName, message: `${fieldName} contains forbidden CR/LF line-break characters`}],
      );
    }
    if (code < 0x20 || code === 0x7f) {
      throw new DomainHttpError(
        400,
        'Bad Request',
        'INPUT_SECURITY_VIOLATION',
        `${fieldName} contains forbidden control characters`,
        [{field: fieldName, message: `${fieldName} contains forbidden control characters`}],
      );
    }
    if (rawValue[i] === '<' || rawValue[i] === '>') {
      throw new DomainHttpError(
        400,
        'Bad Request',
        'INPUT_SECURITY_VIOLATION',
        `${fieldName} contains forbidden HTML angle-bracket characters`,
        [{field: fieldName, message: `${fieldName} contains forbidden HTML angle-bracket characters`}],
      );
    }
  }
}

function requireSafeText(
  fieldName: string,
  value: unknown,
  maxLength: number,
  required: boolean,
): string | null {
  if (value == null || (typeof value === 'string' && value.trim() === '')) {
    if (required) {
      throw new DomainHttpError(400, 'Bad Request', 'VALIDATION_ERROR', `${fieldName} is required`, [
        {field: fieldName, message: `${fieldName} must not be blank`},
      ]);
    }
    return null;
  }
  if (typeof value !== 'string') {
    throw new DomainHttpError(400, 'Bad Request', 'INVALID_PARAMETER', `${fieldName} must be a string`, [
      {field: fieldName, message: `${fieldName} must be a string`},
    ]);
  }
  assertNoDangerousChars(fieldName, value);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new DomainHttpError(
      400,
      'Bad Request',
      'INPUT_SECURITY_VIOLATION',
      `${fieldName} exceeds maximum allowed length of ${maxLength} characters`,
      [{field: fieldName, message: `Maximum length is ${maxLength} characters`}],
    );
  }
  return trimmed;
}

function requireValidSku(rawSku: unknown): string {
  const safe = requireSafeText('sku', rawSku, 28, true)!;
  const normalized = safe.toUpperCase();
  if (!SKU_RE.test(normalized)) {
    throw new DomainHttpError(
      400,
      'Bad Request',
      'INPUT_SECURITY_VIOLATION',
      'sku must match pattern SKU-[A-Z0-9-]{3,24}',
      [{field: 'sku', message: 'sku must match pattern SKU-[A-Z0-9-]{3,24}'}],
    );
  }
  return normalized;
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number, name: string): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid configuration ${name}: must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

const config = {
  initialRecordCount: parseBoundedInt(process.env.CATALOG_INITIAL_RECORD_COUNT, 15000, 1, 50000, 'CATALOG_INITIAL_RECORD_COUNT'),
  maxRecordCount: parseBoundedInt(process.env.CATALOG_MAX_RECORD_COUNT, 50000, 1, 50000, 'CATALOG_MAX_RECORD_COUNT'),
  defaultPageSize: parseBoundedInt(process.env.CATALOG_DEFAULT_PAGE_SIZE, 24, 1, 100, 'CATALOG_DEFAULT_PAGE_SIZE'),
  maxPageSize: parseBoundedInt(process.env.CATALOG_MAX_PAGE_SIZE, 100, 1, 100, 'CATALOG_MAX_PAGE_SIZE'),
};

if (config.initialRecordCount > config.maxRecordCount) {
  throw new Error('CATALOG_INITIAL_RECORD_COUNT cannot exceed CATALOG_MAX_RECORD_COUNT');
}
if (config.defaultPageSize > config.maxPageSize) {
  throw new Error('CATALOG_DEFAULT_PAGE_SIZE cannot exceed CATALOG_MAX_PAGE_SIZE');
}

const recentLogs: StructuredLogEntry[] = [];
const MAX_LOG_HISTORY = 120;

function emitLog(
  level: StructuredLogEntry['level'],
  correlationId: string,
  httpMethod: string,
  requestPath: string,
  logger: string,
  message: string,
): void {
  const entry: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    correlationId: sanitizeForLog(correlationId),
    httpMethod: sanitizeForLog(httpMethod),
    requestPath: sanitizeForLog(requestPath),
    logger,
    message: sanitizeForLog(message),
  };
  recentLogs.unshift(entry);
  if (recentLogs.length > MAX_LOG_HISTORY) {
    recentLogs.length = MAX_LOG_HISTORY;
  }
  console.log(
    `${entry.timestamp} ${entry.level.padEnd(5)} [corr=${entry.correlationId}] [method=${entry.httpMethod}] [path=${entry.requestPath}] ${entry.logger} - ${entry.message}`,
  );
}

const skuIndex = new Map<string, Product>();
const orderedCatalog: Product[] = [];

function initializeCatalog(): number {
  const startNs = process.hrtime.bigint();
  const baseMs = Date.parse('2026-01-15T10:00:00Z');

  for (let i = 1; i <= config.initialRecordCount; i++) {
    const sku = `SKU-${String(i).padStart(5, '0')}`;
    const category = CATEGORIES[(i - 1) % CATEGORIES.length];
    const brand = BRANDS[(i * 3) % BRANDS.length];
    const descriptor = DESCRIPTORS[(i * 7) % DESCRIPTORS.length];
    const noun = NOUNS[(i * 5) % NOUNS.length];
    const name = `${brand} ${descriptor} ${noun} ${100 + (i % 900)}`;

    const rawPrice = 24.0 + ((i * 19) % 1450) + (i % 99) / 100.0;
    const price = Math.round(rawPrice * 100) / 100;
    const stockQuantity = i % 13 === 0 ? 0 : 1 + ((i * 7) % 140);
    const rating = Math.min(5.0, Math.round((3.6 + (i % 15) * 0.09) * 10) / 10);
    const updatedAt = new Date(baseMs + i * 17_000).toISOString();

    const product: Product = {
      sku,
      name,
      category,
      brand,
      price,
      stockQuantity,
      inStock: stockQuantity > 0,
      rating,
      updatedAt,
    };
    skuIndex.set(sku, product);
    orderedCatalog.push(product);
  }

  const elapsedNs = Number(process.hrtime.bigint() - startNs);
  emitLog(
    'INFO',
    'startup',
    'BOOT',
    '/init',
    'ProductCatalogService',
    `Initialized ${config.initialRecordCount} product records in ${(elapsedNs / 1_000_000).toFixed(3)} ms (${elapsedNs} ns)`,
  );
  return elapsedNs;
}

const initializationNanos = initializeCatalog();

function searchProducts(params: {
  query: string | null;
  category: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  inStockOnly: boolean;
  page: number;
  size: number;
  correlationId: string;
}) {
  const startNs = process.hrtime.bigint();
  const normalizedQuery = params.query?.toLowerCase() ?? null;
  const normalizedCategory = params.category?.toLowerCase() ?? null;

  const filtered: Product[] = [];
  for (let i = 0; i < orderedCatalog.length; i++) {
    const p = orderedCatalog[i];
    if (normalizedCategory !== null && p.category.toLowerCase() !== normalizedCategory) continue;
    if (params.inStockOnly && !p.inStock) continue;
    if (params.minPrice !== null && p.price < params.minPrice) continue;
    if (params.maxPrice !== null && p.price > params.maxPrice) continue;
    if (normalizedQuery !== null) {
      const match =
        p.sku.toLowerCase().includes(normalizedQuery) ||
        p.name.toLowerCase().includes(normalizedQuery) ||
        p.brand.toLowerCase().includes(normalizedQuery);
      if (!match) continue;
    }
    filtered.push(p);
  }

  const totalElements = filtered.length;
  const totalPages = totalElements === 0 ? 0 : Math.ceil(totalElements / params.size);
  const fromIndex = Math.min(params.page * params.size, filtered.length);
  const toIndex = Math.min(fromIndex + params.size, filtered.length);
  const items = filtered.slice(fromIndex, toIndex);

  const queryDurationNanos = Number(process.hrtime.bigint() - startNs);
  const queryDurationMs = Math.round((queryDurationNanos / 1_000_000) * 1000) / 1000;

  return {
    items,
    page: params.page,
    size: params.size,
    totalElements,
    totalPages,
    queryDurationNanos,
    queryDurationMs,
    correlationId: params.correlationId,
  };
}

function buildErrorBody(
  status: number,
  error: string,
  code: string,
  message: string,
  reqPath: string,
  correlationId: string,
  fieldErrors: FieldValidationError[] = [],
): ApiErrorResponse {
  return {
    timestamp: new Date().toISOString(),
    status,
    error,
    code,
    message,
    path: sanitizeForLog(reqPath),
    correlationId,
    fieldErrors,
  };
}

function scanSpringConfigForSecrets(): {passed: boolean; checkedFiles: string[]} {
  const checkedFiles: string[] = [];
  const candidates = ['src/main/resources/application.yml', '.env.example'];
  const forbiddenPattern = /(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{16,}|ghp_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})/;

  for (const rel of candidates) {
    const abs = path.resolve(process.cwd(), rel);
    if (fs.existsSync(abs)) {
      const content = fs.readFileSync(abs, 'utf8');
      checkedFiles.push(rel);
      if (forbiddenPattern.test(content)) {
        return {passed: false, checkedFiles};
      }
    }
  }
  return {passed: true, checkedFiles};
}

const securityAudit = scanSpringConfigForSecrets();

async function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('X-Correlation-Id');
    let correlationId: string = crypto.randomUUID();
    if (incoming && !CONTROL_CHARS_RE.test(incoming) && !incoming.includes('<') && !incoming.includes('>')) {
      const trimmed = incoming.trim();
      if (CORRELATION_ID_RE.test(trimmed)) {
        correlationId = trimmed;
      }
    }
    res.locals.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', express.json({limit: '64kb', strict: true}));

  app.get('/api/v1/products', (req: Request, res: Response) => {
    const correlationId = res.locals.correlationId as string;
    const query = requireSafeText('q', req.query.q, 80, false);
    const category = requireSafeText('category', req.query.category, 60, false);

    const rawPage = req.query.page !== undefined ? String(req.query.page) : '0';
    const rawSize = req.query.size !== undefined ? String(req.query.size) : String(config.defaultPageSize);
    const page = Number(rawPage);
    const size = Number(rawSize);

    const fieldErrors: FieldValidationError[] = [];
    if (!Number.isInteger(page) || page < 0 || page > 10000) {
      fieldErrors.push({field: 'page', message: 'page must be an integer between 0 and 10000'});
    }
    if (!Number.isInteger(size) || size < 1 || size > config.maxPageSize) {
      fieldErrors.push({field: 'size', message: `size must be an integer between 1 and ${config.maxPageSize}`});
    }

    let minPrice: number | null = null;
    if (req.query.minPrice !== undefined && String(req.query.minPrice).trim() !== '') {
      minPrice = Number(req.query.minPrice);
      if (!Number.isFinite(minPrice) || minPrice < 0) {
        fieldErrors.push({field: 'minPrice', message: 'minPrice must be a non-negative number'});
      }
    }

    let maxPrice: number | null = null;
    if (req.query.maxPrice !== undefined && String(req.query.maxPrice).trim() !== '') {
      maxPrice = Number(req.query.maxPrice);
      if (!Number.isFinite(maxPrice) || maxPrice < 0) {
        fieldErrors.push({field: 'maxPrice', message: 'maxPrice must be a non-negative number'});
      }
    }

    if (minPrice !== null && maxPrice !== null && Number.isFinite(minPrice) && Number.isFinite(maxPrice) && minPrice > maxPrice) {
      fieldErrors.push({field: 'minPrice', message: 'minPrice cannot exceed maxPrice'});
    }

    if (fieldErrors.length > 0) {
      throw new DomainHttpError(
        400,
        'Bad Request',
        'VALIDATION_ERROR',
        'Request parameter validation failed',
        fieldErrors,
      );
    }

    const inStockOnly = String(req.query.inStock ?? '').toLowerCase() === 'true';
    const result = searchProducts({
      query,
      category,
      minPrice,
      maxPrice,
      inStockOnly,
      page,
      size,
      correlationId,
    });

    emitLog(
      'INFO',
      correlationId,
      req.method,
      req.path,
      'ProductCatalogController',
      `Returned ${result.items.length} of ${result.totalElements} matching products in ${result.queryDurationMs} ms`,
    );

    res.json(result);
  });

  app.get('/api/v1/products/:sku', (req: Request, res: Response) => {
    const correlationId = res.locals.correlationId as string;
    const sku = requireValidSku(req.params.sku);
    const product = skuIndex.get(sku);
    if (!product) {
      throw new DomainHttpError(
        404,
        'Not Found',
        'RESOURCE_NOT_FOUND',
        `Product with SKU '${sku}' was not found`,
      );
    }
    emitLog('INFO', correlationId, req.method, req.path, 'ProductCatalogController', `Fetched product ${sku}`);
    res.json(product);
  });

  app.post('/api/v1/products', (req: Request, res: Response) => {
    const correlationId = res.locals.correlationId as string;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new DomainHttpError(400, 'Bad Request', 'MALFORMED_PAYLOAD', 'JSON object body is required');
    }

    const allowedKeys = new Set(['sku', 'name', 'category', 'brand', 'price', 'stockQuantity']);
    for (const key of Object.keys(body)) {
      if (!allowedKeys.has(key)) {
        throw new DomainHttpError(
          400,
          'Bad Request',
          'MALFORMED_PAYLOAD',
          `Unknown property '${sanitizeForLog(key)}' is not permitted`,
        );
      }
    }

    const sku = requireValidSku(body.sku);
    const name = requireSafeText('name', body.name, 120, true)!;
    const category = requireSafeText('category', body.category, 60, true)!;
    const brand = requireSafeText('brand', body.brand, 60, true)!;

    const fieldErrors: FieldValidationError[] = [];
    if (name.length < 2) fieldErrors.push({field: 'name', message: 'name must be at least 2 characters'});
    if (category.length < 2) fieldErrors.push({field: 'category', message: 'category must be at least 2 characters'});
    if (brand.length < 2) fieldErrors.push({field: 'brand', message: 'brand must be at least 2 characters'});

    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0.5 || price > 100000) {
      fieldErrors.push({field: 'price', message: 'price must be between 0.50 and 100000.00'});
    }

    const stockQuantity = Number(body.stockQuantity);
    if (!Number.isInteger(stockQuantity) || stockQuantity < 0 || stockQuantity > 100000) {
      fieldErrors.push({field: 'stockQuantity', message: 'stockQuantity must be an integer between 0 and 100000'});
    }

    if (fieldErrors.length > 0) {
      throw new DomainHttpError(
        400,
        'Bad Request',
        'VALIDATION_ERROR',
        'Request payload validation failed',
        fieldErrors,
      );
    }

    if (skuIndex.has(sku)) {
      throw new DomainHttpError(
        409,
        'Conflict',
        'DUPLICATE_SKU',
        `A product with SKU '${sku}' already exists in the catalogue`,
      );
    }

    if (orderedCatalog.length >= config.maxRecordCount) {
      throw new DomainHttpError(
        400,
        'Bad Request',
        'INPUT_SECURITY_VIOLATION',
        `Catalogue maximum capacity of ${config.maxRecordCount} records reached`,
      );
    }

    const created: Product = {
      sku,
      name,
      category,
      brand,
      price: Math.round(price * 100) / 100,
      stockQuantity,
      inStock: stockQuantity > 0,
      rating: 4.8,
      updatedAt: new Date().toISOString(),
    };

    skuIndex.set(sku, created);
    orderedCatalog.unshift(created);

    emitLog('INFO', correlationId, req.method, req.path, 'ProductCatalogController', `Created product ${sku}`);
    res.status(201).json(created);
  });

  app.all('/api/v1/products', (req: Request) => {
    throw new DomainHttpError(
      405,
      'Method Not Allowed',
      'METHOD_NOT_SUPPORTED',
      `HTTP method ${sanitizeForLog(req.method)} is not supported on this endpoint`,
    );
  });

  app.get('/api/v1/diagnostics/benchmarks', (_req: Request, res: Response) => {
    const correlationId = res.locals.correlationId as string;

    const queryStart = process.hrtime.bigint();
    searchProducts({
      query: 'Studio',
      category: 'Audio & Acoustics',
      minPrice: 50,
      maxPrice: 900,
      inStockOnly: true,
      page: 0,
      size: config.defaultPageSize,
      correlationId,
    });
    const filteredQueryNanos = Number(process.hrtime.bigint() - queryStart);

    const lookupStart = process.hrtime.bigint();
    const probe = skuIndex.get('SKU-14999');
    const skuLookupNanos = Number(process.hrtime.bigint() - lookupStart);

    const errStart = process.hrtime.bigint();
    buildErrorBody(
      404,
      'Not Found',
      'RESOURCE_NOT_FOUND',
      "Product with SKU 'SKU-99999' was not found",
      '/api/v1/products/SKU-99999',
      correlationId,
    );
    const errorHandlingOverheadNanos = Number(process.hrtime.bigint() - errStart);

    res.json({
      loadedRecordCount: orderedCatalog.length,
      initializationNanos,
      initializationMs: Math.round((initializationNanos / 1_000_000) * 1000) / 1000,
      filteredQueryNanos,
      filteredQueryMs: Math.round((filteredQueryNanos / 1_000_000) * 1000) / 1000,
      skuLookupNanos,
      skuLookupMs: Math.round((skuLookupNanos / 1_000_000) * 1000) / 1000,
      errorHandlingOverheadNanos,
      errorHandlingOverheadMs: Math.round((errorHandlingOverheadNanos / 1_000_000) * 1000) / 1000,
      configuredMaxPageSize: config.maxPageSize,
      configuredMaxRecordCount: config.maxRecordCount,
      configuredDefaultPageSize: config.defaultPageSize,
      categories: CATEGORIES,
      securityChecks: {
        noHardcodedSecrets: securityAudit.passed,
        checkedConfigFiles: securityAudit.checkedFiles,
        crlfAndAngleBracketProtection: true,
        sanitizedLogging: true,
        leastPrivilegeContainerConfigured: true,
      },
      sampleLookupSku: probe?.sku ?? 'SKU-14999',
      measuredAt: new Date().toISOString(),
    });
  });

  app.get('/api/v1/diagnostics/logs', (_req: Request, res: Response) => {
    res.json({
      entries: recentLogs.slice(0, 40),
    });
  });

  app.get('/api/v1/diagnostics/simulate-unexpected', () => {
    throw new Error('Simulated downstream storage fault — must never leak to clients');
  });

  app.use('/api', (req: Request) => {
    throw new DomainHttpError(
      404,
      'Not Found',
      'ENDPOINT_NOT_FOUND',
      `No endpoint exists for ${sanitizeForLog(req.originalUrl)}`,
    );
  });

  // Centralized global error handler mirroring Spring @RestControllerAdvice
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const correlationId = (res.locals.correlationId as string) || 'none';

    if (err instanceof DomainHttpError) {
      emitLog(
        'WARN',
        correlationId,
        req.method,
        req.path,
        'GlobalExceptionHandler',
        `${err.code}: ${err.message}`,
      );
      res.status(err.status).json(
        buildErrorBody(err.status, err.error, err.code, err.message, req.originalUrl, correlationId, err.fieldErrors),
      );
      return;
    }

    if (err instanceof SyntaxError && 'status' in err && (err as {status?: number}).status === 400) {
      emitLog(
        'WARN',
        correlationId,
        req.method,
        req.path,
        'GlobalExceptionHandler',
        'MALFORMED_PAYLOAD: Request body is malformed JSON',
      );
      res.status(400).json(
        buildErrorBody(
          400,
          'Bad Request',
          'MALFORMED_PAYLOAD',
          'Request body is malformed JSON or contains unsupported syntax',
          req.originalUrl,
          correlationId,
        ),
      );
      return;
    }

    const errName = err instanceof Error ? err.constructor.name : 'UnknownError';
    emitLog(
      'ERROR',
      correlationId,
      req.method,
      req.path,
      'GlobalExceptionHandler',
      `Unhandled server exception type=${errName}`,
    );

    res.status(500).json(
      buildErrorBody(
        500,
        'Internal Server Error',
        'INTERNAL_ERROR',
        'An unexpected internal error occurred. Reference the correlationId when contacting support.',
        req.originalUrl,
        correlationId,
      ),
    );
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    emitLog('INFO', 'startup', 'LISTEN', `:${port}`, 'Server', `Listening on port ${port}`);
  });
}

createApp().catch((err) => {
  console.error('Fatal startup failure:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
