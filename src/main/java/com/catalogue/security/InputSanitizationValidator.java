package com.catalogue.security;

import com.catalogue.exception.InvalidInputSecurityException;
import org.springframework.stereotype.Component;

import java.util.regex.Pattern;

@Component
public class InputSanitizationValidator {

    private static final Pattern SKU_PATTERN = Pattern.compile("^SKU-[A-Z0-9-]{3,24}$");
    private static final Pattern CORRELATION_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._-]{8,64}$");

    public String requireSafeText(String fieldName, String value, int maxLength, boolean required) {
        if (value == null || value.isBlank()) {
            if (required) {
                throw new InvalidInputSecurityException(fieldName, fieldName + " must not be blank");
            }
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.length() > maxLength) {
            throw new InvalidInputSecurityException(
                    fieldName,
                    fieldName + " exceeds maximum allowed length of " + maxLength + " characters"
            );
        }
        assertNoDangerousCharacters(fieldName, value);
        return trimmed;
    }

    public String requireValidSku(String sku) {
        String safe = requireSafeText("sku", sku, 28, true);
        String normalized = safe.toUpperCase();
        if (!SKU_PATTERN.matcher(normalized).matches()) {
            throw new InvalidInputSecurityException(
                    "sku",
                    "sku must match pattern SKU-[A-Z0-9-]{3,24}"
            );
        }
        return normalized;
    }

    public String sanitizeCorrelationId(String candidate) {
        if (candidate == null || candidate.isBlank()) {
            return null;
        }
        if (containsControlOrAngleBrackets(candidate)) {
            return null;
        }
        String trimmed = candidate.trim();
        return CORRELATION_ID_PATTERN.matcher(trimmed).matches() ? trimmed : null;
    }

    public void assertNoDangerousCharacters(String fieldName, String rawValue) {
        if (rawValue == null) {
            return;
        }
        for (int i = 0; i < rawValue.length(); i++) {
            char ch = rawValue.charAt(i);
            if (ch == '\r' || ch == '\n') {
                throw new InvalidInputSecurityException(
                        fieldName,
                        fieldName + " contains forbidden CR/LF line-break characters"
                );
            }
            if (ch < 0x20 || ch == 0x7F) {
                throw new InvalidInputSecurityException(
                        fieldName,
                        fieldName + " contains forbidden control characters"
                );
            }
            if (ch == '<' || ch == '>') {
                throw new InvalidInputSecurityException(
                        fieldName,
                        fieldName + " contains forbidden HTML angle-bracket characters"
                );
            }
        }
    }

    private boolean containsControlOrAngleBrackets(String value) {
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch == '\r' || ch == '\n' || ch < 0x20 || ch == 0x7F || ch == '<' || ch == '>') {
                return true;
            }
        }
        return false;
    }
}
