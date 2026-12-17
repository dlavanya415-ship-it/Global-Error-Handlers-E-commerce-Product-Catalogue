package com.catalogue;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.catalogue.exception.GlobalExceptionHandler;
import com.catalogue.logging.CorrelationIdFilter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class GlobalExceptionHandlerMockMvcTest {

    @Autowired
    private MockMvc mockMvc;

    private ListAppender<ILoggingEvent> logAppender;
    private Logger handlerLogger;

    @BeforeEach
    void attachLogbackAppender() {
        handlerLogger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        logAppender = new ListAppender<>();
        logAppender.start();
        handlerLogger.addAppender(logAppender);
    }

    @AfterEach
    void detachLogbackAppender() {
        if (handlerLogger != null && logAppender != null) {
            handlerLogger.detachAppender(logAppender);
            logAppender.stop();
        }
    }

    @Test
    void returnsNotFoundJsonAndLogsCorrelationIdInMdc() throws Exception {
        String corrId = "corr-check-123456";

        mockMvc.perform(get("/api/v1/products/SKU-99999")
                        .header(CorrelationIdFilter.CORRELATION_HEADER, corrId))
                .andExpect(status().isNotFound())
                .andExpect(header().string(CorrelationIdFilter.CORRELATION_HEADER, corrId))
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.correlationId").value(corrId));

        assertThat(logAppender.list).isNotEmpty();
        ILoggingEvent event = logAppender.list.get(logAppender.list.size() - 1);
        assertThat(event.getMDCPropertyMap()).containsEntry("correlationId", corrId);
        assertThat(event.getFormattedMessage()).contains("SKU-99999");
    }

    @Test
    void rejectsCrLfAndHtmlAngleBracketsInQueryAndPayload() throws Exception {
        mockMvc.perform(get("/api/v1/products")
                        .param("q", "Audio\r\nX-Injected: true"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPUT_SECURITY_VIOLATION"));

        mockMvc.perform(get("/api/v1/products")
                        .param("q", "<script>alert(1)</script>"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPUT_SECURITY_VIOLATION"));

        String xssBody = """
                {
                  "sku": "SKU-TEST-902",
                  "name": "<b>Unsafe Lamp</b>",
                  "category": "Industrial Lighting",
                  "brand": "Nordlicht",
                  "price": 120.00,
                  "stockQuantity": 5
                }
                """;
        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(xssBody))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INPUT_SECURITY_VIOLATION"));
    }

    @Test
    void rejectsOutOfRangeBoundsMalformedJsonUnsupportedMethodAndSanitizes500() throws Exception {
        mockMvc.perform(get("/api/v1/products")
                        .param("page", "-1")
                        .param("size", "500"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

        mockMvc.perform(post("/api/v1/products")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sku\": \"SKU-100\","))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("MALFORMED_PAYLOAD"));

        mockMvc.perform(delete("/api/v1/products"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.code").value("METHOD_NOT_SUPPORTED"));

        mockMvc.perform(get("/api/v1/diagnostics/simulate-unexpected"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("Simulated downstream storage fault")
                )));
    }

    @Test
    void replacesUnsafeCorrelationIdHeaderWithFreshUuid() throws Exception {
        mockMvc.perform(get("/api/v1/products/SKU-99999")
                        .header(CorrelationIdFilter.CORRELATION_HEADER, "bad\r\nheader"))
                .andExpect(status().isNotFound())
                .andExpect(header().exists(CorrelationIdFilter.CORRELATION_HEADER))
                .andExpect(jsonPath("$.correlationId").value(org.hamcrest.Matchers.not("bad\r\nheader")));
    }
}
