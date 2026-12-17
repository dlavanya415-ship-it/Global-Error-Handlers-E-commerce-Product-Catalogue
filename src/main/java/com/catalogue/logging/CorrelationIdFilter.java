package com.catalogue.logging;

import com.catalogue.security.InputSanitizationValidator;
import com.catalogue.security.LogSanitizer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class CorrelationIdFilter extends OncePerRequestFilter {

    public static final String CORRELATION_HEADER = "X-Correlation-Id";
    public static final String MDC_CORRELATION_ID = "correlationId";
    public static final String MDC_HTTP_METHOD = "httpMethod";
    public static final String MDC_REQUEST_PATH = "requestPath";

    private final InputSanitizationValidator inputValidator;

    public CorrelationIdFilter(InputSanitizationValidator inputValidator) {
        this.inputValidator = inputValidator;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String incoming = request.getHeader(CORRELATION_HEADER);
        String sanitized = inputValidator.sanitizeCorrelationId(incoming);
        String correlationId = sanitized != null ? sanitized : UUID.randomUUID().toString();

        MDC.put(MDC_CORRELATION_ID, correlationId);
        MDC.put(MDC_HTTP_METHOD, LogSanitizer.sanitize(request.getMethod()));
        MDC.put(MDC_REQUEST_PATH, LogSanitizer.sanitize(request.getRequestURI()));
        response.setHeader(CORRELATION_HEADER, correlationId);
        request.setAttribute(MDC_CORRELATION_ID, correlationId);

        try {
            filterChain.doFilter(request, response);
        } finally {
            MDC.clear();
        }
    }
}
