package com.cherryoj.problemservice.api;

import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.problemservice.application.ProblemPackageService;
import com.cherryoj.problemservice.storage.ProblemPackageCodec;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@Validated
@RestController
@RequestMapping("/internal/admin/problems")
public class ProblemPackageController {
    private final ProblemPackageService packages;
    private final ProblemPackageCodec codec;

    public ProblemPackageController(ProblemPackageService packages, ProblemPackageCodec codec) {
        this.packages = packages;
        this.codec = codec;
    }

    @PostMapping(value = "/import/preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<JsonNode> preview(HttpServletRequest request) throws IOException {
        return noStore(packages.preview(request.getInputStream(), null));
    }

    @PostMapping(value = "/import", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<ProblemPackageService.Imported> restore(
            HttpServletRequest request,
            @RequestParam @Size(max = 128) @Pattern(regexp = "[a-z0-9]+(?:-[a-z0-9]+)*") String slug,
            @RequestHeader("Idempotency-Key") @Pattern(regexp = AdminProblemDtos.UUID_PATTERN) String key)
            throws IOException {
        var result = packages.importPackage(
                request.getInputStream(), slug, key, CurrentCall.requireUser().id());
        return ResponseEntity.created(URI.create("/api/admin/problems/" + result.id()))
                .cacheControl(CacheControl.noStore())
                .body(result);
    }

    @GetMapping("/{problemId}/package")
    void download(
            @PathVariable @Pattern(regexp = AdminProblemDtos.UUID_PATTERN) String problemId,
            @RequestHeader(value = "traceparent", required = false) String traceparent,
            HttpServletResponse response)
            throws IOException {
        try (var export = packages.exportPackage(problemId, CurrentCall.requireUser(), traceparent)) {
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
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

    @GetMapping("/{problemId}/package/materials")
    ResponseEntity<JsonNode> materials(
            @PathVariable @Pattern(regexp = AdminProblemDtos.UUID_PATTERN) String problemId,
            @RequestHeader(value = "traceparent", required = false) String traceparent) {
        return noStore(packages.materials(problemId, CurrentCall.requireUser(), traceparent));
    }

    @PutMapping(value = "/{problemId}/package/materials", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<JsonNode> save(
            @PathVariable @Pattern(regexp = AdminProblemDtos.UUID_PATTERN) String problemId, HttpServletRequest request)
            throws IOException {
        var material = codec.readMaterials(request.getInputStream());
        return noStore(packages.saveMaterials(
                problemId, material, CurrentCall.requireUser().id()));
    }

    private static ResponseEntity<JsonNode> noStore(JsonNode body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
