package com.catalogue.controller;

import com.catalogue.model.BenchmarkSnapshot;
import com.catalogue.service.CatalogBenchmarkService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/diagnostics")
public class DiagnosticsController {

    private final CatalogBenchmarkService benchmarkService;

    public DiagnosticsController(CatalogBenchmarkService benchmarkService) {
        this.benchmarkService = benchmarkService;
    }

    @GetMapping("/benchmarks")
    public ResponseEntity<BenchmarkSnapshot> getBenchmarks() {
        return ResponseEntity.ok(benchmarkService.runBenchmarks());
    }

    @GetMapping("/simulate-unexpected")
    public ResponseEntity<Void> simulateUnexpectedError() {
        throw new IllegalStateException("Simulated downstream storage fault for error-handler verification");
    }
}
