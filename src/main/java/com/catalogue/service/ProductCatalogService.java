package com.catalogue.service;

import com.catalogue.config.CatalogProperties;
import com.catalogue.exception.DuplicateSkuException;
import com.catalogue.exception.InvalidInputSecurityException;
import com.catalogue.exception.ResourceNotFoundException;
import com.catalogue.logging.CorrelationIdFilter;
import com.catalogue.model.CreateProductRequest;
import com.catalogue.model.PagedProductResponse;
import com.catalogue.model.Product;
import com.catalogue.security.InputSanitizationValidator;
import com.catalogue.security.LogSanitizer;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.locks.ReentrantReadWriteLock;

@Service
public class ProductCatalogService {

    private static final Logger log = LoggerFactory.getLogger(ProductCatalogService.class);

    public static final List<String> CATEGORIES = List.of(
            "Audio & Acoustics",
            "Precision Optics",
            "Industrial Lighting",
            "Workstation Hardware",
            "Measurement Tools"
    );

    private static final List<String> BRANDS = List.of(
            "Klangwerk",
            "OptikLab",
            "Nordlicht",
            "Taktil",
            "MesserPro",
            "Bauteil",
            "Aetheris",
            "Stahlform"
    );

    private static final List<String> DESCRIPTORS = List.of(
            "Reference", "Studio", "Anodized", "Modular", "Calibrated",
            "Precision", "Machined", "Balanced", "Compact", "Series-II"
    );

    private static final List<String> NOUNS = List.of(
            "Monitor", "Converter", "Rangefinder", "Task Lamp", "Enclosure",
            "Multimeter", "Preamp", "Collimator", "Array Panel", "Docking Hub",
            "Thermal Probe", "Microphone", "Loupe", "Switch Matrix", "Caliper"
    );

    private final CatalogProperties properties;
    private final InputSanitizationValidator inputValidator;
    private final ReentrantReadWriteLock lock = new ReentrantReadWriteLock();
    private final Map<String, Product> skuIndex = new HashMap<>();
    private final List<Product> orderedCatalog = new ArrayList<>();

    private volatile long initializationNanos;

    public ProductCatalogService(
            CatalogProperties properties,
            InputSanitizationValidator inputValidator
    ) {
        this.properties = properties;
        this.inputValidator = inputValidator;
    }

    @PostConstruct
    public void initializeCatalog() {
        long startNanos = System.nanoTime();
        int targetCount = properties.getInitialRecordCount();

        lock.writeLock().lock();
        try {
            skuIndex.clear();
            orderedCatalog.clear();
            Instant baseTime = Instant.parse("2026-01-15T10:00:00Z");

            for (int i = 1; i <= targetCount; i++) {
                String sku = String.format("SKU-%05d", i);
                String category = CATEGORIES.get((i - 1) % CATEGORIES.size());
                String brand = BRANDS.get((i * 3) % BRANDS.size());
                String descriptor = DESCRIPTORS.get((i * 7) % DESCRIPTORS.size());
                String noun = NOUNS.get((i * 5) % NOUNS.size());
                String name = brand + " " + descriptor + " " + noun + " " + (100 + (i % 900));

                double rawPrice = 24.0 + ((i * 19) % 1450) + ((i % 99) / 100.0);
                BigDecimal price = BigDecimal.valueOf(rawPrice).setScale(2, RoundingMode.HALF_UP);
                int stock = (i % 13 == 0) ? 0 : 1 + ((i * 7) % 140);
                double rating = Math.round((3.6 + ((i % 15) * 0.09)) * 10.0) / 10.0;
                Instant updatedAt = baseTime.plusSeconds(i * 17L);

                Product product = new Product(
                        sku,
                        name,
                        category,
                        brand,
                        price,
                        stock,
                        stock > 0,
                        Math.min(5.0, rating),
                        updatedAt
                );
                skuIndex.put(sku, product);
                orderedCatalog.add(product);
            }
        } finally {
            lock.writeLock().unlock();
        }

        this.initializationNanos = System.nanoTime() - startNanos;
        log.info(
                "Initialized {} product records in {} ms ({} ns)",
                targetCount,
                String.format(Locale.ROOT, "%.3f", initializationNanos / 1_000_000.0),
                initializationNanos
        );
    }

    public PagedProductResponse searchProducts(
            String query,
            String category,
            BigDecimal minPrice,
            BigDecimal maxPrice,
            Boolean inStockOnly,
            Integer requestedPage,
            Integer requestedSize
    ) {
        long startNanos = System.nanoTime();

        String safeQuery = inputValidator.requireSafeText("q", query, 80, false);
        String safeCategory = inputValidator.requireSafeText("category", category, 60, false);

        int page = requestedPage != null ? requestedPage : 0;
        int size = requestedSize != null ? requestedSize : properties.getDefaultPageSize();

        if (page < 0 || page > 10000) {
            throw new InvalidInputSecurityException("page", "page must be between 0 and 10000");
        }
        if (size < 1 || size > properties.getMaxPageSize()) {
            throw new InvalidInputSecurityException(
                    "size",
                    "size must be between 1 and " + properties.getMaxPageSize()
            );
        }
        if (minPrice != null && minPrice.compareTo(BigDecimal.ZERO) < 0) {
            throw new InvalidInputSecurityException("minPrice", "minPrice cannot be negative");
        }
        if (maxPrice != null && maxPrice.compareTo(BigDecimal.ZERO) < 0) {
            throw new InvalidInputSecurityException("maxPrice", "maxPrice cannot be negative");
        }
        if (minPrice != null && maxPrice != null && minPrice.compareTo(maxPrice) > 0) {
            throw new InvalidInputSecurityException("minPrice", "minPrice cannot exceed maxPrice");
        }

        String normalizedQuery = safeQuery != null ? safeQuery.toLowerCase(Locale.ROOT) : null;
        String normalizedCategory = safeCategory != null ? safeCategory.toLowerCase(Locale.ROOT) : null;

        List<Product> filtered = new ArrayList<>();
        lock.readLock().lock();
        try {
            for (Product p : orderedCatalog) {
                if (normalizedCategory != null && !p.category().toLowerCase(Locale.ROOT).equals(normalizedCategory)) {
                    continue;
                }
                if (Boolean.TRUE.equals(inStockOnly) && !p.inStock()) {
                    continue;
                }
                if (minPrice != null && p.price().compareTo(minPrice) < 0) {
                    continue;
                }
                if (maxPrice != null && p.price().compareTo(maxPrice) > 0) {
                    continue;
                }
                if (normalizedQuery != null) {
                    boolean matches = p.sku().toLowerCase(Locale.ROOT).contains(normalizedQuery)
                            || p.name().toLowerCase(Locale.ROOT).contains(normalizedQuery)
                            || p.brand().toLowerCase(Locale.ROOT).contains(normalizedQuery);
                    if (!matches) {
                        continue;
                    }
                }
                filtered.add(p);
            }
        } finally {
            lock.readLock().unlock();
        }

        long totalElements = filtered.size();
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / size);
        int fromIndex = Math.min(page * size, filtered.size());
        int toIndex = Math.min(fromIndex + size, filtered.size());
        List<Product> pageItems = filtered.subList(fromIndex, toIndex);

        long elapsedNanos = System.nanoTime() - startNanos;
        double elapsedMs = Math.round((elapsedNanos / 1_000_000.0) * 1000.0) / 1000.0;

        log.info(
                "Catalog query returned {} items (totalMatches={}) in {} ms [query={}, category={}]",
                pageItems.size(),
                totalElements,
                elapsedMs,
                LogSanitizer.sanitize(safeQuery),
                LogSanitizer.sanitize(safeCategory)
        );

        String correlationId = MDC.get(CorrelationIdFilter.MDC_CORRELATION_ID);
        return new PagedProductResponse(
                pageItems,
                page,
                size,
                totalElements,
                totalPages,
                elapsedNanos,
                elapsedMs,
                correlationId != null ? correlationId : "none"
        );
    }

    public Product getBySku(String rawSku) {
        String sku = inputValidator.requireValidSku(rawSku);
        lock.readLock().lock();
        try {
            Product product = skuIndex.get(sku);
            if (product == null) {
                throw new ResourceNotFoundException(sku, "Product with SKU '" + sku + "' was not found");
            }
            return product;
        } finally {
            lock.readLock().unlock();
        }
    }

    public Product createProduct(CreateProductRequest request) {
        String sku = inputValidator.requireValidSku(request.sku());
        String name = inputValidator.requireSafeText("name", request.name(), 120, true);
        String category = inputValidator.requireSafeText("category", request.category(), 60, true);
        String brand = inputValidator.requireSafeText("brand", request.brand(), 60, true);

        lock.writeLock().lock();
        try {
            if (skuIndex.containsKey(sku)) {
                throw new DuplicateSkuException(sku);
            }
            if (orderedCatalog.size() >= properties.getMaxRecordCount()) {
                throw new InvalidInputSecurityException(
                        "catalog",
                        "Catalogue maximum capacity of " + properties.getMaxRecordCount() + " records reached"
                );
            }

            Product created = new Product(
                    sku,
                    name,
                    category,
                    brand,
                    request.price().setScale(2, RoundingMode.HALF_UP),
                    request.stockQuantity(),
                    request.stockQuantity() > 0,
                    4.8,
                    Instant.now()
            );
            skuIndex.put(sku, created);
            orderedCatalog.add(0, created);
            log.info("Created product sku={} category={}", LogSanitizer.sanitize(sku), LogSanitizer.sanitize(category));
            return created;
        } finally {
            lock.writeLock().unlock();
        }
    }

    public int getTotalCount() {
        lock.readLock().lock();
        try {
            return orderedCatalog.size();
        } finally {
            lock.readLock().unlock();
        }
    }

    public long getInitializationNanos() {
        return initializationNanos;
    }
}
