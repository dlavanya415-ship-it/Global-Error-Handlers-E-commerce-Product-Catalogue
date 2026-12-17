package com.catalogue;

import com.catalogue.config.CatalogProperties;
import com.catalogue.security.LogSanitizer;
import com.catalogue.security.StartupSecurityValidator;
import com.catalogue.service.ProductCatalogService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.MapPropertySource;
import org.springframework.mock.env.MockEnvironment;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(properties = {
        "catalog.initial-record-count=250",
        "catalog.max-record-count=1000",
        "catalog.default-page-size=12",
        "catalog.max-page-size=50"
})
class ExternalConfigAndSecurityStartupTest {

    @Autowired
    private CatalogProperties properties;

    @Autowired
    private ProductCatalogService catalogService;

    @Test
    void bindsExternalizedConfigurationBounds() {
        assertThat(properties.getInitialRecordCount()).isEqualTo(250);
        assertThat(properties.getMaxRecordCount()).isEqualTo(1000);
        assertThat(properties.getDefaultPageSize()).isEqualTo(12);
        assertThat(properties.getMaxPageSize()).isEqualTo(50);
        assertThat(catalogService.getTotalCount()).isEqualTo(250);
    }

    @Test
    void startupSecurityValidatorRejectsHardcodedSecretsAndInvalidBounds() {
        CatalogProperties invalidBounds = new CatalogProperties();
        invalidBounds.setInitialRecordCount(2000);
        invalidBounds.setMaxRecordCount(1000);

        MockEnvironment cleanEnv = new MockEnvironment();
        StartupSecurityValidator boundsValidator = new StartupSecurityValidator(cleanEnv, invalidBounds);
        assertThatThrownBy(boundsValidator::validateConfigurationBounds)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("initial-record-count");

        MockEnvironment secretKeyEnv = new MockEnvironment();
        secretKeyEnv.getPropertySources().addFirst(
                new MapPropertySource("applicationConfig", Map.of("catalog.api-secret", "unsafe-value"))
        );
        StartupSecurityValidator keyValidator = new StartupSecurityValidator(secretKeyEnv, new CatalogProperties());
        assertThatThrownBy(keyValidator::validateNoHardcodedSecrets)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("forbidden secret-like configuration key");

        MockEnvironment secretValueEnv = new MockEnvironment();
        secretValueEnv.getPropertySources().addFirst(
                new MapPropertySource("applicationConfig", Map.of("catalog.custom-ref", "ghp_1234567890abcdefghij12345"))
        );
        StartupSecurityValidator valueValidator = new StartupSecurityValidator(secretValueEnv, new CatalogProperties());
        assertThatThrownBy(valueValidator::validateNoHardcodedSecrets)
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void logSanitizerNeutralizesCrLfAndRedactsCredentials() {
        String raw = "user=alice\r\nFAKE_LOG_LINE password=superSecret123 token=abc.def.ghi";
        String sanitized = LogSanitizer.sanitize(raw);

        assertThat(sanitized).doesNotContain("\r").doesNotContain("\n");
        assertThat(sanitized).doesNotContain("superSecret123");
        assertThat(sanitized).doesNotContain("abc.def.ghi");
        assertThat(sanitized).contains("[REDACTED]");
    }
}
