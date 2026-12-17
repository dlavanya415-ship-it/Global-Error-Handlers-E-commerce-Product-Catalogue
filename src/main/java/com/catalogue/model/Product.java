package com.catalogue.model;

import java.math.BigDecimal;
import java.time.Instant;

public record Product(
        String sku,
        String name,
        String category,
        String brand,
        BigDecimal price,
        int stockQuantity,
        boolean inStock,
        double rating,
        Instant updatedAt
) {
}
