package com.catalogue.model;

import java.util.List;

public record PagedProductResponse(
        List<Product> items,
        int page,
        int size,
        long totalElements,
        int totalPages,
        long queryDurationNanos,
        double queryDurationMs,
        String correlationId
) {
}
