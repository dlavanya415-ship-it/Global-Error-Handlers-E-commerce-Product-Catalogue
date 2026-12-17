package com.catalogue;

import com.catalogue.service.ProductCatalogService;
import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class ProductCatalogScaleAndTimingTest {

    private static final Logger log = LoggerFactory.getLogger(ProductCatalogScaleAndTimingTest.class);

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ProductCatalogService catalogService;

    @Test
    void loadsFifteenThousandProductsAndMeetsTimingBudgets() throws Exception {
        assertThat(catalogService.getTotalCount()).isGreaterThanOrEqualTo(15000);
        assertThat(catalogService.getInitializationNanos()).isPositive();

        long startNanos = System.nanoTime();
        mockMvc.perform(get("/api/v1/products")
                        .param("category", "Audio & Acoustics")
                        .param("inStock", "true")
                        .param("page", "0")
                        .param("size", "24"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(24))
                .andExpect(jsonPath("$.totalElements").isNumber())
                .andExpect(jsonPath("$.queryDurationNanos").isNumber())
                .andExpect(jsonPath("$.correlationId").isNotEmpty());
        long roundTripNanos = System.nanoTime() - startNanos;

        log.info(
                "Measured 15k MockMvc filtered query round-trip: {} ms ({} ns)",
                roundTripNanos / 1_000_000.0,
                roundTripNanos
        );
        assertThat(roundTripNanos).isLessThan(2_000_000_000L);
    }

    @Test
    void looksUpFirstAndLastSeededProductsAndBenchmarksEndpoint() throws Exception {
        mockMvc.perform(get("/api/v1/products/SKU-00001"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sku").value("SKU-00001"));

        mockMvc.perform(get("/api/v1/products/SKU-15000"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sku").value("SKU-15000"));

        mockMvc.perform(get("/api/v1/diagnostics/benchmarks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loadedRecordCount").value(org.hamcrest.Matchers.greaterThanOrEqualTo(15000)))
                .andExpect(jsonPath("$.initializationNanos").isNumber())
                .andExpect(jsonPath("$.filteredQueryNanos").isNumber())
                .andExpect(jsonPath("$.skuLookupNanos").isNumber())
                .andExpect(jsonPath("$.errorHandlingOverheadNanos").isNumber());
    }

    @Test
    void createsValidProductAndRejectsDuplicateSku() throws Exception {
        String payload = """
                {
                  "sku": "SKU-TEST-901",
                  "name": "Klangwerk Reference Condenser",
                  "category": "Audio & Acoustics",
                  "brand": "Klangwerk",
                  "price": 349.50,
                  "stockQuantity": 18
                }
                """;

        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.sku").value("SKU-TEST-901"))
                .andExpect(jsonPath("$.inStock").value(true));

        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_SKU"));
    }
}
