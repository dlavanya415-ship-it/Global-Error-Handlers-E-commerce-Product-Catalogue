package com.catalogue.exception;

import com.catalogue.logging.CorrelationIdFilter;
import com.catalogue.security.LogSanitizer;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.time.Instant;
import java.util.List;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<ApiErrorResponse> handleResourceNotFound(
            ResourceNotFoundException ex,
            HttpServletRequest request
    ) {
        log.warn("Resource not found: resourceId={}", LogSanitizer.sanitize(ex.getResourceId()));
        return buildError(
                HttpStatus.NOT_FOUND,
                "RESOURCE_NOT_FOUND",
                ex.getMessage(),
                request,
                List.of()
        );
    }

    @ExceptionHandler(DuplicateSkuException.class)
    public ResponseEntity<ApiErrorResponse> handleDuplicateSku(
            DuplicateSkuException ex,
            HttpServletRequest request
    ) {
        log.warn("Duplicate SKU conflict: sku={}", LogSanitizer.sanitize(ex.getSku()));
        return buildError(
                HttpStatus.CONFLICT,
                "DUPLICATE_SKU",
                ex.getMessage(),
                request,
                List.of()
        );
    }

    @ExceptionHandler(InvalidInputSecurityException.class)
    public ResponseEntity<ApiErrorResponse> handleInvalidInputSecurity(
            InvalidInputSecurityException ex,
            HttpServletRequest request
    ) {
        log.warn(
                "Input security validation rejected field={}: {}",
                LogSanitizer.sanitize(ex.getField()),
                LogSanitizer.sanitize(ex.getMessage())
        );
        return buildError(
                HttpStatus.BAD_REQUEST,
                "INPUT_SECURITY_VIOLATION",
                ex.getMessage(),
                request,
                List.of(new ApiErrorResponse.FieldValidationError(
                        LogSanitizer.sanitize(ex.getField()),
                        ex.getMessage()
                ))
        );
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiErrorResponse> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex,
            HttpServletRequest request
    ) {
        List<ApiErrorResponse.FieldValidationError> fieldErrors = ex.getBindingResult()
                .getFieldErrors()
                .stream()
                .map(err -> new ApiErrorResponse.FieldValidationError(
                        err.getField(),
                        err.getDefaultMessage() != null ? err.getDefaultMessage() : "Invalid value"
                ))
                .toList();

        log.warn("Request body validation failed with {} error(s)", fieldErrors.size());
        return buildError(
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
                "Request payload validation failed",
                request,
                fieldErrors
        );
    }

    @ExceptionHandler(ConstraintViolationException.class)
    public ResponseEntity<ApiErrorResponse> handleConstraintViolation(
            ConstraintViolationException ex,
            HttpServletRequest request
    ) {
        List<ApiErrorResponse.FieldValidationError> fieldErrors = ex.getConstraintViolations()
                .stream()
                .map(violation -> new ApiErrorResponse.FieldValidationError(
                        violation.getPropertyPath().toString(),
                        violation.getMessage()
                ))
                .toList();

        log.warn("Constraint violation on request parameters: count={}", fieldErrors.size());
        return buildError(
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
                "Request parameter validation failed",
                request,
                fieldErrors
        );
    }

    @ExceptionHandler(HandlerMethodValidationException.class)
    public ResponseEntity<ApiErrorResponse> handleHandlerMethodValidation(
            HandlerMethodValidationException ex,
            HttpServletRequest request
    ) {
        log.warn("Handler method validation failed: {}", LogSanitizer.sanitize(ex.getMessage()));
        return buildError(
                HttpStatus.BAD_REQUEST,
                "VALIDATION_ERROR",
                "Request parameter bounds validation failed",
                request,
                List.of()
        );
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiErrorResponse> handleMalformedJson(
            HttpMessageNotReadableException ex,
            HttpServletRequest request
    ) {
        log.warn("Malformed JSON request payload rejected: {}", LogSanitizer.sanitize(ex.getMostSpecificCause().getMessage()));
        return buildError(
                HttpStatus.BAD_REQUEST,
                "MALFORMED_PAYLOAD",
                "Request body is malformed JSON or contains unsupported fields",
                request,
                List.of()
        );
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<ApiErrorResponse> handleMethodNotSupported(
            HttpRequestMethodNotSupportedException ex,
            HttpServletRequest request
    ) {
        log.warn("Unsupported HTTP method: {}", LogSanitizer.sanitize(ex.getMethod()));
        return buildError(
                HttpStatus.METHOD_NOT_ALLOWED,
                "METHOD_NOT_SUPPORTED",
                "HTTP method " + LogSanitizer.sanitize(ex.getMethod()) + " is not supported on this endpoint",
                request,
                List.of()
        );
    }

    @ExceptionHandler({MethodArgumentTypeMismatchException.class, MissingServletRequestParameterException.class})
    public ResponseEntity<ApiErrorResponse> handleParameterErrors(
            Exception ex,
            HttpServletRequest request
    ) {
        log.warn("Invalid or missing request parameter: {}", LogSanitizer.sanitize(ex.getMessage()));
        return buildError(
                HttpStatus.BAD_REQUEST,
                "INVALID_PARAMETER",
                "One or more request parameters are missing or have an invalid type",
                request,
                List.of()
        );
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ApiErrorResponse> handleNoResourceFound(
            NoResourceFoundException ex,
            HttpServletRequest request
    ) {
        log.warn("Unknown endpoint requested: path={}", LogSanitizer.sanitize(request.getRequestURI()));
        return buildError(
                HttpStatus.NOT_FOUND,
                "ENDPOINT_NOT_FOUND",
                "No endpoint exists for " + LogSanitizer.sanitize(request.getRequestURI()),
                request,
                List.of()
        );
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiErrorResponse> handleUnexpectedException(
            Exception ex,
            HttpServletRequest request
    ) {
        log.error(
                "Unhandled server exception on path={}: type={}",
                LogSanitizer.sanitize(request.getRequestURI()),
                ex.getClass().getSimpleName()
        );
        return buildError(
                HttpStatus.INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "An unexpected internal error occurred. Reference the correlationId when contacting support.",
                request,
                List.of()
        );
    }

    private ResponseEntity<ApiErrorResponse> buildError(
            HttpStatus status,
            String code,
            String message,
            HttpServletRequest request,
            List<ApiErrorResponse.FieldValidationError> fieldErrors
    ) {
        String correlationId = MDC.get(CorrelationIdFilter.MDC_CORRELATION_ID);
        if (correlationId == null) {
            Object attr = request.getAttribute(CorrelationIdFilter.MDC_CORRELATION_ID);
            correlationId = attr != null ? attr.toString() : "none";
        }
        ApiErrorResponse body = new ApiErrorResponse(
                Instant.now(),
                status.value(),
                status.getReasonPhrase(),
                code,
                message,
                LogSanitizer.sanitize(request.getRequestURI()),
                correlationId,
                fieldErrors
        );
        return ResponseEntity.status(status).body(body);
    }
}
