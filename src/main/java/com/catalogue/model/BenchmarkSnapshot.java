package com.catalogue.model;

import java.time.Instant;
import java.util.List;

public record BenchmarkSnapshot(
        int loadedRecordCount,
        long initializationNanos,
        double initializationMs,
        long filteredQueryNanos,
        double filteredQueryMs,
        long skuLookupNanos,
        double skuLookupMs,
        long errorHandlingOverheadNanos,
        double errorHandlingOverheadMs,
        int configuredMaxPageSize,
        int configuredMaxRecordCount,
        List<String> categories,
        Instant measuredAt
) {
}
