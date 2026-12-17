package com.catalogue.service;

import com.catalogue.config.CatalogProperties;
import com.catalogue.exception.GlobalExceptionHandler;
import com.catalogue.exception.ResourceNotFoundException;
import com.catalogue.model.BenchmarkSnapshot;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Service;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.time.Instant;

@Service
public class CatalogBenchmarkService {

    private final ProductCatalogService catalogService;
    private final GlobalExceptionHandler exceptionHandler;
    private final CatalogProperties catalogProperties;
    private final HttpServletRequest benchmarkRequestStub;

    public CatalogBenchmarkService(
            ProductCatalogService catalogService,
            GlobalExceptionHandler exceptionHandler,
            CatalogProperties catalogProperties
    ) {
        this.catalogService = catalogService;
        this.exceptionHandler = exceptionHandler;
        this.catalogProperties = catalogProperties;
        this.benchmarkRequestStub = createRequestStub();
    }

    public BenchmarkSnapshot runBenchmarks() {
        long initNanos = catalogService.getInitializationNanos();

        long queryStart = System.nanoTime();
        catalogService.searchProducts(
                "Studio",
                "Audio & Acoustics",
                BigDecimal.valueOf(50),
                BigDecimal.valueOf(900),
                true,
                0,
                catalogProperties.getDefaultPageSize()
        );
        long queryNanos = System.nanoTime() - queryStart;

        long lookupStart = System.nanoTime();
        catalogService.getBySku("SKU-14999");
        long lookupNanos = System.nanoTime() - lookupStart;

        long errorStart = System.nanoTime();
        exceptionHandler.handleResourceNotFound(
                new ResourceNotFoundException("SKU-99999", "Benchmark not found probe"),
                benchmarkRequestStub
        );
        long errorNanos = System.nanoTime() - errorStart;

        return new BenchmarkSnapshot(
                catalogService.getTotalCount(),
                initNanos,
                roundMs(initNanos),
                queryNanos,
                roundMs(queryNanos),
                lookupNanos,
                roundMs(lookupNanos),
                errorNanos,
                roundMs(errorNanos),
                catalogProperties.getMaxPageSize(),
                catalogProperties.getMaxRecordCount(),
                ProductCatalogService.CATEGORIES,
                Instant.now()
        );
    }

    private HttpServletRequest createRequestStub() {
        return (HttpServletRequest) Proxy.newProxyInstance(
                HttpServletRequest.class.getClassLoader(),
                new Class<?>[]{HttpServletRequest.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "getRequestURI" -> "/api/v1/products/SKU-99999";
                    case "getMethod" -> "GET";
                    case "getAttribute" -> null;
                    default -> null;
                }
        );
    }

    private double roundMs(long nanos) {
        return Math.round((nanos / 1_000_000.0) * 1000.0) / 1000.0;
    }
}
