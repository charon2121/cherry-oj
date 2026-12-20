package com.cherryoj.gatewayservice.problem;

import com.cherryoj.gatewayservice.api.ApiMeta;
import com.cherryoj.gatewayservice.api.ApiRequestContext;
import com.cherryoj.gatewayservice.api.ApiSuccess;
import com.cherryoj.gatewayservice.auth.AdminGatewayAccess;
import jakarta.validation.constraints.Pattern;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.springframework.core.codec.DecodingException;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.core.io.buffer.DataBufferUtils;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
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
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@Validated
@RequestMapping("/api/admin/problems")
public class AdminProblemPackageController {
    private static final String ID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
    private static final String SLUG = "^(?=.{1,128}$)[a-z0-9]+(?:-[a-z0-9]+)*$";
    private final AdminGatewayAccess access;
    private final ProblemServiceClient service;
    private final ObjectMapper json;

    AdminProblemPackageController(AdminGatewayAccess access, ProblemServiceClient service, ObjectMapper json) {
        this.access = access;
        this.service = service;
        this.json = json;
    }

    @PostMapping(value = "/import/preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    Mono<ResponseEntity<ApiSuccess<JsonNode>>> preview(ServerWebExchange exchange) {
        return action("/import/preview", null, null, HttpStatus.OK, exchange);
    }

    @PostMapping(value = "/import", consumes = MediaType.APPLICATION_JSON_VALUE)
    Mono<ResponseEntity<ApiSuccess<JsonNode>>> restore(
            @RequestParam @Pattern(regexp = SLUG) String slug,
            @RequestHeader("Idempotency-Key") UUID key,
            ServerWebExchange exchange) {
        return action("/import", slug, key, HttpStatus.CREATED, exchange);
    }

    @PostMapping(value = "/{problemId}/package/rebuild", consumes = MediaType.APPLICATION_JSON_VALUE)
    Mono<ResponseEntity<ApiSuccess<JsonNode>>> rebuild(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @RequestHeader("Idempotency-Key") UUID key,
            ServerWebExchange exchange) {
        return action("/" + problemId + "/package/rebuild", null, key, HttpStatus.ACCEPTED, exchange);
    }

    private Mono<ResponseEntity<ApiSuccess<JsonNode>>> action(
            String path, String slug, UUID key, HttpStatus status, ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        return access.actingUser(exchange, requestId)
                .flatMap(actor -> service.packageAction(
                        actor,
                        path,
                        slug,
                        key == null ? null : key.toString(),
                        exchange.getRequest().getBody()))
                .map(data -> {
                    var reply = ResponseEntity.status(status).cacheControl(CacheControl.noStore());
                    if (status != HttpStatus.OK) {
                        String id = (status == HttpStatus.CREATED ? data : data.path("job"))
                                .path("id")
                                .asString();
                        if (!id.matches(ID)) throw new DecodingException("Invalid object id");
                        String suffix = status == HttpStatus.CREATED
                                ? "/" + id
                                : path.replace("/package/rebuild", "/authoring/jobs/" + id);
                        reply.location(URI.create("/api/admin/problems" + suffix));
                    }
                    return reply.body(ApiSuccess.of(data, requestId));
                })
                .onErrorMap(error -> ProblemApiErrors.map(error, false, requestId));
    }

    @GetMapping("/{problemId}/package")
    Mono<ResponseEntity<Flux<DataBuffer>>> download(
            @PathVariable @Pattern(regexp = ID) String problemId, ServerWebExchange exchange) {
        return stream(problemId, HttpMethod.GET, true, exchange);
    }

    @GetMapping("/{problemId}/package/materials")
    Mono<ResponseEntity<Flux<DataBuffer>>> materials(
            @PathVariable @Pattern(regexp = ID) String problemId, ServerWebExchange exchange) {
        return stream(problemId, HttpMethod.GET, false, exchange);
    }

    @PutMapping(value = "/{problemId}/package/materials", consumes = MediaType.APPLICATION_JSON_VALUE)
    Mono<ResponseEntity<Flux<DataBuffer>>> save(
            @PathVariable @Pattern(regexp = ID) String problemId, ServerWebExchange exchange) {
        return stream(problemId, HttpMethod.PUT, false, exchange);
    }

    private Mono<ResponseEntity<Flux<DataBuffer>>> stream(
            String id, HttpMethod method, boolean attachment, ServerWebExchange exchange) {
        String requestId = ApiRequestContext.requestId(exchange);
        String path = "/" + id + "/package" + (attachment ? "" : "/materials");
        return access.actingUser(exchange, requestId)
                .flatMap(actor -> service.packageStream(
                        actor,
                        method,
                        path,
                        method == HttpMethod.GET ? null : exchange.getRequest().getBody()))
                .flatMap(upstream -> {
                    var body = upstream.getBody();
                    var headers = upstream.getHeaders();
                    var reply = ResponseEntity.ok()
                            .contentType(MediaType.APPLICATION_JSON)
                            .cacheControl(CacheControl.noStore());
                    boolean valid = headers.getContentType() != null
                            && MediaType.APPLICATION_JSON.isCompatibleWith(headers.getContentType());
                    if (attachment) {
                        String filename = headers.getContentDisposition().getFilename();
                        valid &= filename != null
                                && filename.matches("[a-z0-9-]{1,128}\\.cherry-problem\\.json")
                                && headers.getContentLength() > 0;
                        if (valid)
                            return Mono.just(reply.contentLength(headers.getContentLength())
                                    .header(
                                            HttpHeaders.CONTENT_DISPOSITION,
                                            ContentDisposition.attachment()
                                                    .filename(filename)
                                                    .build()
                                                    .toString())
                                    .body(body));
                    } else if (valid) {
                        var buffers = exchange.getResponse().bufferFactory();
                        byte[] end = (",\"meta\":" + json.writeValueAsString(new ApiMeta(requestId)) + "}")
                                .getBytes(StandardCharsets.UTF_8);
                        var wrapped = Flux.concat(
                                Mono.fromSupplier(() -> buffers.wrap("{\"data\":".getBytes(StandardCharsets.UTF_8))),
                                body,
                                Mono.fromSupplier(() -> buffers.wrap(end)));
                        return Mono.just(reply.body(wrapped));
                    }
                    return body.take(1)
                            .doOnNext(DataBufferUtils::release)
                            .then(Mono.error(new DecodingException("Invalid package headers")));
                })
                .onErrorMap(error -> ProblemApiErrors.map(error, false, requestId));
    }
}
