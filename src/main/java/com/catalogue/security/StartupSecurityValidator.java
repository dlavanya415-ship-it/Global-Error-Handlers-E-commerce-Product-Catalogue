package com.catalogue.security;

import com.catalogue.config.CatalogProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

@Component
public class StartupSecurityValidator implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(StartupSecurityValidator.class);

    private static final List<String> FORBIDDEN_KEY_FRAGMENTS = List.of(
            "secret", "password", "passwd", "api-key", "api_key", "apikey", "private-key", "private_key", "auth-token"
    );

    private static final Pattern SECRET_VALUE_PREFIX = Pattern.compile(
            "^(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{16,}|ghp_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16})$"
    );

    private final ConfigurableEnvironment environment;
    private final CatalogProperties catalogProperties;

    public StartupSecurityValidator(ConfigurableEnvironment environment, CatalogProperties catalogProperties) {
        this.environment = environment;
        this.catalogProperties = catalogProperties;
    }

    @Override
    public void run(ApplicationArguments args) {
        validateConfigurationBounds();
        validateNoHardcodedSecrets();
        log.info(
                "Startup security & config checks passed: initialRecordCount={}, maxRecordCount={}, defaultPageSize={}, maxPageSize={}",
                catalogProperties.getInitialRecordCount(),
                catalogProperties.getMaxRecordCount(),
                catalogProperties.getDefaultPageSize(),
                catalogProperties.getMaxPageSize()
        );
    }

    public void validateConfigurationBounds() {
        if (catalogProperties.getInitialRecordCount() > catalogProperties.getMaxRecordCount()) {
            throw new IllegalStateException(
                    "Invalid configuration: catalog.initial-record-count cannot exceed catalog.max-record-count"
            );
        }
        if (catalogProperties.getDefaultPageSize() > catalogProperties.getMaxPageSize()) {
            throw new IllegalStateException(
                    "Invalid configuration: catalog.default-page-size cannot exceed catalog.max-page-size"
            );
        }
    }

    public void validateNoHardcodedSecrets() {
        for (PropertySource<?> source : environment.getPropertySources()) {
            String sourceName = source.getName();
            if (isExternalProcessEnvironment(sourceName)) {
                continue;
            }
            if (source instanceof EnumerablePropertySource<?> enumerable) {
                for (String key : enumerable.getPropertyNames()) {
                    inspectKeyAndValue(key, enumerable.getProperty(key));
                }
            }
        }
    }

    private void inspectKeyAndValue(String key, Object rawValue) {
        if (key == null || rawValue == null) {
            return;
        }
        String normalizedKey = key.toLowerCase(Locale.ROOT);
        String valueStr = String.valueOf(rawValue).trim();
        if (valueStr.isEmpty()) {
            return;
        }
        for (String fragment : FORBIDDEN_KEY_FRAGMENTS) {
            if (normalizedKey.contains(fragment)) {
                throw new IllegalStateException(
                        "Security policy violation: forbidden secret-like configuration key detected: "
                                + LogSanitizer.sanitize(key)
                );
            }
        }
        if (SECRET_VALUE_PREFIX.matcher(valueStr).matches()) {
            throw new IllegalStateException(
                    "Security policy violation: credential-like value detected for configuration key: "
                            + LogSanitizer.sanitize(key)
            );
        }
    }

    private boolean isExternalProcessEnvironment(String sourceName) {
        if (sourceName == null) {
            return true;
        }
        return sourceName.equals("systemEnvironment") || sourceName.equals("systemProperties");
    }
}
