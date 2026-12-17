package com.catalogue.exception;

public class InvalidInputSecurityException extends RuntimeException {
    private final String field;

    public InvalidInputSecurityException(String field, String message) {
        super(message);
        this.field = field;
    }

    public String getField() {
        return field;
    }
}
