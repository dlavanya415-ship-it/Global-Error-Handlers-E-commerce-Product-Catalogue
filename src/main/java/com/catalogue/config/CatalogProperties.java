package com.catalogue.config;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "catalog")
public class CatalogProperties {

    @Min(1)
    @Max(50000)
    private int initialRecordCount = 15000;

    @Min(1)
    @Max(50000)
    private int maxRecordCount = 50000;

    @Min(1)
    @Max(100)
    private int defaultPageSize = 24;

    @Min(1)
    @Max(100)
    private int maxPageSize = 100;

    public int getInitialRecordCount() {
        return initialRecordCount;
    }

    public void setInitialRecordCount(int initialRecordCount) {
        this.initialRecordCount = initialRecordCount;
    }

    public int getMaxRecordCount() {
        return maxRecordCount;
    }

    public void setMaxRecordCount(int maxRecordCount) {
        this.maxRecordCount = maxRecordCount;
    }

    public int getDefaultPageSize() {
        return defaultPageSize;
    }

    public void setDefaultPageSize(int defaultPageSize) {
        this.defaultPageSize = defaultPageSize;
    }

    public int getMaxPageSize() {
        return maxPageSize;
    }

    public void setMaxPageSize(int maxPageSize) {
        this.maxPageSize = maxPageSize;
    }
}
