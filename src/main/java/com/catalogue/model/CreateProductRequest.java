package com.catalogue.model;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;

public record CreateProductRequest(
        @NotBlank(message = "sku is required")
        @Size(min = 7, max = 28, message = "sku must be between 7 and 28 characters")
        String sku,

        @NotBlank(message = "name is required")
        @Size(min = 2, max = 120, message = "name must be between 2 and 120 characters")
        String name,

        @NotBlank(message = "category is required")
        @Size(min = 2, max = 60, message = "category must be between 2 and 60 characters")
        String category,

        @NotBlank(message = "brand is required")
        @Size(min = 2, max = 60, message = "brand must be between 2 and 60 characters")
        String brand,

        @NotNull(message = "price is required")
        @DecimalMin(value = "0.50", message = "price must be at least 0.50")
        @DecimalMax(value = "100000.00", message = "price cannot exceed 100000.00")
        BigDecimal price,

        @Min(value = 0, message = "stockQuantity cannot be negative")
        @Max(value = 100000, message = "stockQuantity cannot exceed 100000")
        int stockQuantity
) {
}
