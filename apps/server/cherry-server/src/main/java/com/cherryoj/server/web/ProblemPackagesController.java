package com.cherryoj.server.web;

import com.cherryoj.contract.States;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.problemservice.application.ProblemPackageService;
import com.cherryoj.problemservice.storage.ProblemPackageCodec;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/admin/problems")
final class ProblemPackagesController {
    private final ProblemPackageService packages;
    private final ProblemPackageCodec codec;

    ProblemPackagesController(ProblemPackageService packages, ProblemPackageCodec codec) {
        this.packages = packages;
        this.codec = codec;
    }

    @PostMapping(value = "/import/preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiSuccess<JsonNode> preview(HttpServletRequest request) throws IOException {
        return ApiSuccess.of(
                packages.preview(request.getInputStream(), null), request.getHeader(BrowserRequests.HEADER));
    }

    @PostMapping(value = "/import", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<ApiSuccess<ProblemPackageService.Imported>> restore(
            HttpServletRequest request,
            @RequestParam @Size(max = 128) @Pattern(regexp = "[a-z0-9]+(?:-[a-z0-9]+)*") String slug,
            @RequestHeader("Idempotency-Key") @Pattern(regexp = States.UUID_PATTERN) String key,
            @RequestAttribute(BrowserSessions.ADMIN) String admin)
            throws IOException {
        var result = packages.importPackage(request.getInputStream(), slug, key, admin);
        return ResponseEntity.created(URI.create("/api/admin/problems/" + result.id()))
                .body(ApiSuccess.of(result, request.getHeader(BrowserRequests.HEADER)));
    }

    @GetMapping("/{id}/package")
    void download(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            HttpServletResponse response)
            throws IOException {
        try (var export = packages.exportPackage(id, admin, null)) {
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.setHeader(
                    HttpHeaders.CONTENT_DISPOSITION,
                    ContentDisposition.attachment()
                            .filename(export.slug() + ".cherry-problem.json")
                            .build()
                            .toString());
            response.setContentLengthLong(Files.size(export.path()));
            Files.copy(export.path(), response.getOutputStream());
        }
    }

    @GetMapping("/{id}/package/materials")
    ApiSuccess<JsonNode> materials(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(packages.materials(id, admin, null), requestId);
    }

    @PutMapping(value = "/{id}/package/materials", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiSuccess<JsonNode> save(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            HttpServletRequest request)
            throws IOException {
        var material = codec.readMaterials(request.getInputStream());
        return ApiSuccess.of(packages.saveMaterials(id, material, admin), request.getHeader(BrowserRequests.HEADER));
    }
}
