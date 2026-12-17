package com.catalogue.security;

import java.util.regex.Pattern;

public final class LogSanitizer {

    private static final int MAX_LOG_FIELD_LENGTH = 160;
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\r\\n\\t\\p{Cntrl}]");
    private static final Pattern SENSITIVE_KV = Pattern.compile(
            "(?i)(password|passwd|secret|token|api[_-]?key|authorization|bearer)\\s*([=:])\\s*([^\\s,;]+)"
    );

    private LogSanitizer() {
    }

    public static String sanitize(String input) {
        if (input == null) {
            return "null";
        }
        String stripped = CONTROL_CHARS.matcher(input).replaceAll("_");
        String masked = SENSITIVE_KV.matcher(stripped).replaceAll("$1$2[REDACTED]");
        if (masked.length() > MAX_LOG_FIELD_LENGTH) {
            return masked.substring(0, MAX_LOG_FIELD_LENGTH) + "...(truncated)";
        }
        return masked;
    }
}
