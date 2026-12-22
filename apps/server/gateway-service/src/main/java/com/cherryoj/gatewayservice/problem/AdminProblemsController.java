package com.cherryoj.gatewayservice.problem;

import com.cherryoj.contract.ExecutionLimits;
import com.cherryoj.contract.ProblemTextLimits;
import com.cherryoj.contract.States;
import com.cherryoj.gatewayservice.api.ApiProblemException;
import com.cherryoj.gatewayservice.api.ApiRequestContext;
import com.cherryoj.gatewayservice.api.ApiSuccess;
import com.cherryoj.gatewayservice.api.PagePagination;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import com.cherryoj.http.Utf8Size;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.hibernate.validator.constraints.CodePointLength;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.codec.multipart.FilePartEvent;
import org.springframework.http.codec.multipart.PartEvent;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

@RestController
@RequestMapping("/api/admin/problems")
@Validated
public class AdminProblemsController {

    private static final String UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
    private static final String TEST_DATA_FILE = "^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\\.(?:in|out)$";
    private static final String TEST_DATA_DIGEST = "^[a-f0-9]{64}$";
    private static final MediaType APPLICATION_ZIP = MediaType.parseMediaType("application/zip");

    private final AdminProblemCalls admin;
    private final ProblemServiceClient problemService;

    AdminProblemsController(AdminGatewayAccess adminAccess, ProblemServiceClient problemService) {
        this.admin = new AdminProblemCalls(adminAccess);
        this.problemService = problemService;
    }

    @GetMapping
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblemListData>>> list(
            @RequestParam(required = false) @CodePointLength(min = 1, max = ProblemTextLimits.MAX_KEYWORD_CODE_POINTS)
                    String q,
            @RequestParam(required = false) @Pattern(regexp = States.ProblemStatus.PATTERN) String status,
            @RequestParam(required = false) @Pattern(regexp = States.Visibility.PATTERN) String visibility,
            @RequestParam(defaultValue = "1") @Min(1) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return admin.call(exchange, identity -> problemService.listAdmin(identity, q, status, visibility, page, size))
                .map(result -> ResponseEntity.ok()
                        .cacheControl(CacheControl.noStore())
                        .body(ApiSuccess.of(
                                new ProblemDtos.AdminProblemListData(result.items()),
                                requestId,
                                new PagePagination(
                                        result.page(), result.size(), result.totalElements(), result.totalPages()))));
    }

    @PostMapping
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> create(
            @Valid @RequestBody CreateProblemRequest request, ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return admin.call(exchange, identity -> problemService.createProblem(identity, request))
                .map(problem -> ResponseEntity.created(URI.create("/api/admin/problems/" + problem.id()))
                        .cacheControl(CacheControl.noStore())
                        .body(ApiSuccess.of(problem, requestId)));
    }

    @GetMapping("/{problemId}")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> get(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.getProblem(identity, problemId));
    }

    @PatchMapping("/{problemId}")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> update(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody UpdateProblemRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.updateProblem(identity, problemId, request));
    }

    @PostMapping("/{problemId}/archive")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> archive(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.archiveProblem(identity, problemId, request));
    }

    @DeleteMapping("/{problemId}")
    Mono<ResponseEntity<Void>> delete(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @RequestParam @Min(0) long rowVersion,
            ServerWebExchange exchange) {
        return admin.noContent(exchange, identity -> problemService.deleteProblem(identity, problemId, rowVersion));
    }

    @GetMapping("/{problemId}/preview")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.ProblemDetail>>> preview(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.preview(identity, problemId));
    }

    @GetMapping("/{problemId}/test-data")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.TestData>>> getTestData(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.getTestData(identity, problemId));
    }

    @GetMapping(path = "/{problemId}/test-data/files/{fileName}", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    Mono<ResponseEntity<Flux<DataBuffer>>> getTestDataFile(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @PathVariable @Pattern(regexp = TEST_DATA_FILE) String fileName,
            @RequestParam @Pattern(regexp = TEST_DATA_DIGEST) String digest,
            ServerWebExchange exchange) {
        return admin.call(exchange, identity -> problemService.getTestDataFile(identity, problemId, fileName, digest))
                .map(file -> ResponseEntity.ok()
                        .contentType(MediaType.APPLICATION_OCTET_STREAM)
                        .contentLength(file.sizeBytes())
                        .header(
                                HttpHeaders.CONTENT_DISPOSITION,
                                ContentDisposition.attachment()
                                        .filename(fileName)
                                        .build()
                                        .toString())
                        .cacheControl(CacheControl.noStore())
                        .body(file.content()));
    }

    @PatchMapping(path = "/{problemId}/test-data", consumes = MediaType.APPLICATION_JSON_VALUE)
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.TestData>>> editTestData(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> {
            var confirmation = testDataHeaders(exchange, false);
            return TestDataEditBody.read(exchange.getRequest().getBody())
                    .flatMap(body -> problemService.editTestData(identity, problemId, body, confirmation));
        });
    }

    @PutMapping(path = "/{problemId}/test-data", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.TestData>>> replaceTestData(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @RequestBody Flux<PartEvent> parts,
            ServerWebExchange exchange) {
        return admin.ok(
                exchange,
                identity -> problemService.replaceTestData(
                        identity, problemId, zipContent(parts), testDataHeaders(exchange, true)));
    }

    @PostMapping("/{problemId}/calibration")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.LanguageCalibration>>> calibrate(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody LimitRequests.CalibrateProblemRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.calibrate(identity, problemId, request));
    }

    @DeleteMapping("/{problemId}/calibration/overrides/{languageId}")
    Mono<ResponseEntity<Void>> revokeOverride(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @PathVariable @Pattern(regexp = States.LANGUAGE_ID_PATTERN) String languageId,
            @RequestParam @Pattern(regexp = UUID) String calibrationId,
            @RequestParam @Pattern(regexp = TEST_DATA_DIGEST) String testDataDigest,
            ServerWebExchange exchange) {
        return admin.noContent(
                exchange,
                identity ->
                        problemService.revokeOverride(identity, problemId, languageId, calibrationId, testDataDigest));
    }

    @GetMapping("/{problemId}/publish-check")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.PublishCheck>>> publishCheck(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.publishCheck(identity, problemId));
    }

    @PutMapping("/{problemId}/languages")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> languages(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody ReplaceProblemLanguagesRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.replaceLanguages(identity, problemId, request));
    }

    @PutMapping("/{problemId}/limits")
    Mono<ResponseEntity<Void>> setLimits(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody LimitRequests.SetProblemLimitsRequest request,
            ServerWebExchange exchange) {
        return admin.noContent(exchange, identity -> problemService.setLimits(identity, problemId, request));
    }

    @GetMapping("/{problemId}/limits")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.ProblemLanguageLimitsList>>> limits(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.limits(identity, problemId));
    }

    @PostMapping("/{problemId}/publish")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> publish(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.publish(identity, problemId, request));
    }

    @PostMapping("/{problemId}/unpublish")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> unpublish(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            ServerWebExchange exchange) {
        return admin.ok(exchange, identity -> problemService.unpublish(identity, problemId, request));
    }

    private static HttpHeaders testDataHeaders(ServerWebExchange exchange, boolean zip) {
        var request = exchange.getRequest().getHeaders();
        List<String> base = request.get("X-Test-Data-Base");
        List<String> reuse = request.get("X-Reuse-Limits");
        if (base == null && reuse == null) return HttpHeaders.EMPTY;
        if (base == null || base.size() != 1) throw invalidConfirmation();
        var headers = new HttpHeaders();
        String digest = base.getFirst();
        headers.set("X-Test-Data-Base", digest);
        if (zip && reuse == null && ("NONE".equals(digest) || digest.matches(TEST_DATA_DIGEST))) return headers;
        if (!digest.matches(TEST_DATA_DIGEST)
                || reuse == null
                || reuse.size() != 1
                || reuse.getFirst().length() > 32 * 37 - 1) {
            throw invalidConfirmation();
        }
        List<String> ids = List.of(reuse.getFirst().split(",", -1));
        if (ids.size() > 32
                || ids.stream().anyMatch(id -> !id.matches(UUID))
                || ids.stream().distinct().count() != ids.size()) throw invalidConfirmation();
        headers.set("X-Reuse-Limits", reuse.getFirst());
        return headers;
    }

    private static ApiProblemException invalidConfirmation() {
        return new ApiProblemException(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "请求格式错误", "测试数据基线或运行限制确认格式有误。");
    }

    private static Flux<DataBuffer> zipContent(Flux<PartEvent> parts) {
        return Flux.defer(() -> {
            AtomicBoolean completed = new AtomicBoolean();
            return parts.switchOnFirst((signal, stream) -> {
                if (!signal.hasValue()
                        || !(signal.get() instanceof FilePartEvent first)
                        || !"file".equals(first.name())) {
                    if (signal.hasValue()) {
                        DataBufferUtils.release(signal.get().content());
                    }
                    return Flux.error(invalidMultipart());
                }
                return stream.<DataBuffer>handle((part, sink) -> {
                            if (completed.get() || !(part instanceof FilePartEvent) || !"file".equals(part.name())) {
                                DataBufferUtils.release(part.content());
                                sink.error(invalidMultipart());
                                return;
                            }
                            sink.next(part.content());
                            if (part.isLast()) {
                                completed.set(true);
                            }
                        })
                        .concatWith(Flux.defer(() -> completed.get() ? Flux.empty() : Flux.error(invalidMultipart())));
            });
        });
    }

    private static ApiProblemException invalidMultipart() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST, "MALFORMED_REQUEST", "请求格式错误", "multipart 必须且只能包含一个 file 文件部分。");
    }

    record CreateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @CodePointLength(max = ProblemTextLimits.MAX_TITLE_CODE_POINTS)
            String title,

            @NotBlank @Pattern(regexp = States.Difficulty.PATTERN)
            String difficulty,

            @NotBlank @Pattern(regexp = States.CodeMode.PATTERN)
            String codeMode,

            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String languageId) {}

    /** 题目没有版本：一次请求保存题目的全部可编辑内容。 */
    // judgeTemplate 只有 CORE 题目才带；为空时不转发，ACM 题目的请求体保持原样
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    record UpdateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @CodePointLength(max = ProblemTextLimits.MAX_TITLE_CODE_POINTS)
            String title,

            @NotNull @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String statementMarkdown,

            @NotNull @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String inputDescriptionMarkdown,

            @NotNull @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String outputDescriptionMarkdown,

            @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String constraintsMarkdown,

            @Utf8Size(max = ProblemTextLimits.MAX_MARKDOWN_BYTES)
            String hintMarkdown,

            @NotBlank @Pattern(regexp = States.Difficulty.PATTERN)
            String difficulty,

            @NotNull @Size(max = 20) List<@NotBlank @CodePointLength(max = 32) String> tags,
            @NotNull @Size(max = 100) List<@NotNull @Valid SampleInput> samples,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_STARTER_CODE_POINTS)
            String starterCode,

            @Utf8Size(min = 1, max = ExecutionLimits.MAX_DRIVER_BYTES)
            String judgeTemplate,

            @Min(0) long rowVersion) {}

    record RowVersionRequest(@Min(0) long rowVersion) {}

    record ProblemLanguageInput(
            @NotBlank @Pattern(regexp = States.LANGUAGE_ID_PATTERN)
            String id,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_STARTER_CODE_POINTS)
            String starterCode,

            @com.fasterxml.jackson.annotation.JsonProperty(required = true)
            @Utf8Size(min = 1, max = ExecutionLimits.MAX_DRIVER_BYTES)
            String judgeTemplate) {}

    record ReplaceProblemLanguagesRequest(
            @NotNull @Min(0) Long rowVersion,
            @NotNull @Size(min = 1, max = 32) List<@NotNull @Valid ProblemLanguageInput> allowedLanguages) {}

    record SampleInput(
            @Min(1) @Max(100) int ordinal,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_SAMPLE_CODE_POINTS)
            String input,

            @NotNull @CodePointLength(max = ProblemTextLimits.MAX_SAMPLE_CODE_POINTS)
            String output,

            @CodePointLength(max = ProblemTextLimits.MAX_SAMPLE_CODE_POINTS)
            String explanationMarkdown) {}
}
