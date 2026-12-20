package com.cherryoj.gatewayservice.problem;

import com.cherryoj.gatewayservice.api.ApiProblemException;
import com.cherryoj.gatewayservice.api.ApiRequestContext;
import com.cherryoj.gatewayservice.api.ApiSuccess;
import com.cherryoj.gatewayservice.api.PagePagination;
import com.cherryoj.gatewayservice.auth.ActingUser;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import com.fasterxml.jackson.annotation.JsonCreator;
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
import java.util.function.Function;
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
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/admin/problems")
@Validated
public class AdminProblemsController {

    private static final String UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
    private static final String TEST_DATA_FILE = "^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\\.(?:in|out)$";
    private static final String TEST_DATA_DIGEST = "^[a-f0-9]{64}$";
    private static final MediaType APPLICATION_ZIP = MediaType.parseMediaType("application/zip");

    private final AdminGatewayAccess adminAccess;
    private final ProblemServiceClient problemService;

    AdminProblemsController(AdminGatewayAccess adminAccess, ProblemServiceClient problemService) {
        this.adminAccess = adminAccess;
        this.problemService = problemService;
    }

    @GetMapping
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblemListData>>> list(
            @RequestParam(required = false) @Size(min = 1, max = 100) String q,
            @RequestParam(required = false) @Pattern(regexp = "^(ACTIVE|ARCHIVED)$") String status,
            @RequestParam(required = false) @Pattern(regexp = "^(PRIVATE|PUBLIC)$") String visibility,
            @RequestParam(defaultValue = "1") @Min(1) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(
                        exchange,
                        requestId,
                        identity -> problemService.listAdmin(identity, q, status, visibility, page, size))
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
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.createProblem(identity, request))
                .map(problem -> ResponseEntity.created(URI.create("/api/admin/problems/" + problem.id()))
                        .cacheControl(CacheControl.noStore())
                        .body(ApiSuccess.of(problem, requestId)));
    }

    @GetMapping("/{problemId}")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> get(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.getProblem(identity, problemId))
                .map(problem -> ok(problem, requestId));
    }

    @PatchMapping("/{problemId}")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> update(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody UpdateProblemRequest request,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.updateProblem(identity, problemId, request))
                .map(problem -> ok(problem, requestId));
    }

    @PostMapping("/{problemId}/archive")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> archive(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.archiveProblem(identity, problemId, request))
                .map(problem -> ok(problem, requestId));
    }

    @DeleteMapping("/{problemId}")
    Mono<ResponseEntity<Void>> delete(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @RequestParam @Min(0) long rowVersion,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.deleteProblem(identity, problemId, rowVersion))
                .thenReturn(ResponseEntity.noContent()
                        .cacheControl(CacheControl.noStore())
                        .build());
    }

    @GetMapping("/{problemId}/preview")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.ProblemDetail>>> preview(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.preview(identity, problemId))
                .map(detail -> ok(detail, requestId));
    }

    @GetMapping("/{problemId}/test-data")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.TestData>>> getTestData(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.getTestData(identity, problemId))
                .map(testData -> ok(testData, requestId));
    }

    @GetMapping(path = "/{problemId}/test-data/files/{fileName}", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    Mono<ResponseEntity<Flux<DataBuffer>>> getTestDataFile(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @PathVariable @Pattern(regexp = TEST_DATA_FILE) String fileName,
            @RequestParam @Pattern(regexp = TEST_DATA_DIGEST) String digest,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(
                        exchange,
                        requestId,
                        identity -> problemService.getTestDataFile(identity, problemId, fileName, digest))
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
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> {
                    var confirmation = testDataHeaders(exchange);
                    return TestDataEditBody.read(exchange.getRequest().getBody())
                            .flatMap(body -> problemService.editTestData(identity, problemId, body, confirmation));
                })
                .map(testData -> ok(testData, requestId));
    }

    @PutMapping(path = "/{problemId}/test-data", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.TestData>>> replaceTestData(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @RequestBody Flux<PartEvent> parts,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(
                        exchange,
                        requestId,
                        identity -> problemService.replaceTestData(
                                identity, problemId, zipContent(parts), testDataHeaders(exchange)))
                .map(testData -> ok(testData, requestId));
    }

    @PostMapping("/{problemId}/calibration")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.LanguageCalibration>>> calibrate(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody CalibrateProblemRequest request,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.calibrate(identity, problemId, request))
                .map(calibration -> ok(calibration, requestId));
    }

    @DeleteMapping("/{problemId}/calibration/overrides/{languageId}")
    Mono<ResponseEntity<Void>> revokeOverride(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @PathVariable @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$") String languageId,
            @RequestParam @Pattern(regexp = UUID) String calibrationId,
            @RequestParam @Pattern(regexp = TEST_DATA_DIGEST) String testDataDigest,
            ServerWebExchange exchange) {
        return admin(
                        exchange,
                        requestId(exchange),
                        identity -> problemService.revokeOverride(
                                identity, problemId, languageId, calibrationId, testDataDigest))
                .thenReturn(ResponseEntity.noContent()
                        .cacheControl(CacheControl.noStore())
                        .build());
    }

    @GetMapping("/{problemId}/publish-check")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.PublishCheck>>> publishCheck(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.publishCheck(identity, problemId))
                .map(check -> ok(check, requestId));
    }

    @PutMapping("/{problemId}/languages")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> languages(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody ReplaceProblemLanguagesRequest request,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.replaceLanguages(identity, problemId, request))
                .map(value -> ok(value, requestId));
    }

    @PutMapping("/{problemId}/limits")
    Mono<ResponseEntity<Void>> setLimits(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody SetProblemLimitsRequest request,
            ServerWebExchange exchange) {
        return admin(exchange, requestId(exchange), identity -> problemService.setLimits(identity, problemId, request))
                .thenReturn(ResponseEntity.noContent()
                        .cacheControl(CacheControl.noStore())
                        .build());
    }

    @GetMapping("/{problemId}/limits")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.ProblemLanguageLimitsList>>> limits(
            @PathVariable @Pattern(regexp = UUID) String problemId, ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.limits(identity, problemId))
                .map(value -> ok(value, requestId));
    }

    @PostMapping("/{problemId}/publish")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> publish(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.publish(identity, problemId, request))
                .map(problem -> ok(problem, requestId));
    }

    @PostMapping("/{problemId}/unpublish")
    Mono<ResponseEntity<ApiSuccess<ProblemDtos.AdminProblem>>> unpublish(
            @PathVariable @Pattern(regexp = UUID) String problemId,
            @Valid @RequestBody RowVersionRequest request,
            ServerWebExchange exchange) {
        String requestId = requestId(exchange);
        return admin(exchange, requestId, identity -> problemService.unpublish(identity, problemId, request))
                .map(problem -> ok(problem, requestId));
    }

    private <T> Mono<T> admin(ServerWebExchange exchange, String requestId, Function<ActingUser, Mono<T>> action) {
        return adminAccess
                .actingUser(exchange, requestId)
                .flatMap(action)
                .onErrorMap(error -> ProblemApiErrors.map(error, false, requestId));
    }

    private static String requestId(ServerWebExchange exchange) {
        return ApiRequestContext.requestId(exchange);
    }

    private static HttpHeaders testDataHeaders(ServerWebExchange exchange) {
        var request = exchange.getRequest().getHeaders();
        List<String> base = request.get("X-Test-Data-Base");
        List<String> reuse = request.get("X-Reuse-Limits");
        if (base == null && reuse == null) return HttpHeaders.EMPTY;
        if (base == null
                || base.size() != 1
                || !base.getFirst().matches(TEST_DATA_DIGEST)
                || reuse == null
                || reuse.size() != 1
                || reuse.getFirst().length() > 32 * 37 - 1) {
            throw invalidConfirmation();
        }
        List<String> ids = List.of(reuse.getFirst().split(",", -1));
        if (ids.size() > 32
                || ids.stream().anyMatch(id -> !id.matches(UUID))
                || ids.stream().distinct().count() != ids.size()) throw invalidConfirmation();
        var headers = new HttpHeaders();
        headers.set("X-Test-Data-Base", base.getFirst());
        headers.set("X-Reuse-Limits", reuse.getFirst());
        return headers;
    }

    private static ApiProblemException invalidConfirmation() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "请求格式错误", "请同时提供数据指纹与不重复的运行限制记录编号。");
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

    private static <T> ResponseEntity<ApiSuccess<T>> ok(T body, String requestId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiSuccess.of(body, requestId));
    }

    record CreateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @Size(max = 512) String title,

            @NotBlank @Pattern(regexp = "^(UNRATED|EASY|MEDIUM|HARD)$")
            String difficulty,

            @NotBlank @Pattern(regexp = "^(ACM|CORE)$") String codeMode,

            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId) {}

    /** 题目没有版本：一次请求保存题目的全部可编辑内容。 */
    // judgeTemplate 只有 CORE 题目才带；为空时不转发，ACM 题目的请求体保持原样
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    record UpdateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z0-9]+(?:-[a-z0-9]+)*$") @Size(max = 128)
            String slug,

            @NotBlank @Size(max = 512) String title,
            @NotNull @Size(max = 16_777_215) String statementMarkdown,
            @NotNull @Size(max = 16_777_215) String inputDescriptionMarkdown,
            @NotNull @Size(max = 16_777_215) String outputDescriptionMarkdown,
            @Size(max = 16_777_215) String constraintsMarkdown,
            @Size(max = 16_777_215) String hintMarkdown,

            @NotBlank @Pattern(regexp = "^(UNRATED|EASY|MEDIUM|HARD)$")
            String difficulty,

            @NotNull @Size(max = 20) List<@NotBlank @Size(max = 32) String> tags,
            @NotNull @Size(max = 100) List<@Valid SampleInput> samples,
            @NotNull @Size(max = 1_048_576) String starterCode,
            @Size(min = 1, max = 1_048_576) String judgeTemplate,
            @Min(0) long rowVersion) {}

    record RowVersionRequest(@Min(0) long rowVersion) {}

    record ProblemLanguageInput(
            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String id,

            @NotNull @Size(max = 1_048_576) String starterCode,

            @com.fasterxml.jackson.annotation.JsonProperty(required = true) @Size(min = 1, max = 1_048_576)
            String judgeTemplate) {}

    record ReplaceProblemLanguagesRequest(
            @NotNull @Min(0) Long rowVersion,
            @NotNull @Size(min = 1, max = 32) List<@NotNull @Valid ProblemLanguageInput> allowedLanguages) {}

    record SampleInput(
            @Min(1) @Max(100) int ordinal,
            @NotNull @Size(max = 1_048_576) String input,
            @NotNull @Size(max = 1_048_576) String output,
            @Size(max = 1_048_576) String explanationMarkdown) {}

    record SetProblemLimitsRequest(
            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId,

            @NotBlank @Pattern(regexp = "^(BASE|OVERRIDE)$") String kind,
            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,
            @NotBlank @Pattern(regexp = TEST_DATA_DIGEST) String testDataDigest,
            @Pattern(regexp = UUID) String expectedCalibrationId) {

        // 两个可空字段均须显式提交，尤其不能把漏传的并发前提解释为“尚无限制”。
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static SetProblemLimitsRequest fromJson(JsonNode body) {
            if (!body.isObject() || body.size() != 7) throw new IllegalArgumentException("Invalid limit fields");
            var clock = body.required("clockNs");
            var expected = body.required("expectedCalibrationId");
            return new SetProblemLimitsRequest(
                    text(body.required("languageId")),
                    text(body.required("kind")),
                    integer(body.required("cpuNs")),
                    integer(body.required("memoryBytes")),
                    clock.isNull() ? null : integer(clock),
                    text(body.required("testDataDigest")),
                    expected.isNull() ? null : text(expected));
        }

        private static String text(JsonNode value) {
            if (!value.isString()) throw new IllegalArgumentException("Expected a string");
            return value.asString();
        }

        private static long integer(JsonNode value) {
            if (!value.isIntegralNumber() || !value.canConvertToLong())
                throw new IllegalArgumentException("Expected an integer");
            return value.longValue();
        }
    }

    record CalibrateProblemRequest(
            @NotBlank @Pattern(regexp = "^[a-z][a-z0-9-]{0,31}$")
            String languageId,

            @Min(1) long cpuNs,
            @Min(1) long memoryBytes,
            @Min(1) Long clockNs,
            @NotBlank @Size(max = 1_048_576) String referenceSource,

            @Pattern(regexp = "^(BASE|OVERRIDE)$") String kind) {
        @com.fasterxml.jackson.annotation.JsonCreator
        public static CalibrateProblemRequest fromJson(
                @com.fasterxml.jackson.annotation.JsonProperty("languageId") String languageId,
                @com.fasterxml.jackson.annotation.JsonProperty("cpuNs") long cpuNs,
                @com.fasterxml.jackson.annotation.JsonProperty("memoryBytes") long memoryBytes,
                @com.fasterxml.jackson.annotation.JsonProperty("clockNs") Long clockNs,
                @com.fasterxml.jackson.annotation.JsonProperty("referenceSource") String referenceSource,
                @com.fasterxml.jackson.annotation.JsonProperty("kind") tools.jackson.databind.JsonNode kind) {
            // JsonNode distinguishes omitted kind from an explicit JSON null; only omission defaults to BASE.
            String value = kind == null ? "BASE" : kind.isString() ? kind.asString() : "";
            return new CalibrateProblemRequest(languageId, cpuNs, memoryBytes, clockNs, referenceSource, value);
        }

        public CalibrateProblemRequest {
            if (kind == null) kind = "BASE";
        }

        public CalibrateProblemRequest(
                String languageId, long cpuNs, long memoryBytes, Long clockNs, String referenceSource) {
            this(languageId, cpuNs, memoryBytes, clockNs, referenceSource, "BASE");
        }
    }
}
