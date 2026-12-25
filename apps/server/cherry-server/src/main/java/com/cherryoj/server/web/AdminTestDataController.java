package com.cherryoj.server.web;

import com.cherryoj.contract.States;
import com.cherryoj.http.TestDataHeaders;
import com.cherryoj.http.api.ApiSuccess;
import com.cherryoj.problemservice.api.JsonObjectRequest;
import com.cherryoj.problemservice.api.TestDataDtos;
import com.cherryoj.problemservice.api.TestDataDtos.EditTestDataRequest;
import com.cherryoj.problemservice.api.TestDataDtos.TestData;
import com.cherryoj.problemservice.application.TestDataService;
import com.cherryoj.problemservice.application.TestDataService.*;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;
import java.io.IOException;
import java.util.Collections;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/admin/problems/{id}/test-data")
final class AdminTestDataController {
    private final TestDataService data;
    private final JsonObjectRequest<EditTestDataRequest> edits;

    AdminTestDataController(TestDataService data, ObjectMapper json) {
        this.data = data;
        edits = new JsonObjectRequest<>(
                json, 2 << 20, "测试数据编辑请求不能超过 2 MiB。", "测试数据编辑请求需要一个 JSON 对象。", EditTestDataRequest::parse);
    }

    @GetMapping
    ApiSuccess<TestData> get(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(data.get(id), requestId);
    }

    @GetMapping(value = "/files/{fileName}", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    ResponseEntity<InputStreamResource> file(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @PathVariable @Pattern(regexp = TestDataDtos.FILE_NAME_PATTERN) String fileName,
            @RequestParam @Pattern(regexp = States.TEST_DATA_DIGEST) String digest) {
        var file = data.getFile(id, fileName, digest);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .contentLength(file.sizeBytes())
                .header(
                        HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment()
                                .filename(fileName)
                                .build()
                                .toString())
                .body(new InputStreamResource(file.content()));
    }

    @PatchMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiSuccess<TestData> edit(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            HttpServletRequest request) {
        var check = headers(request, false);
        return ApiSuccess.of(
                data.edit(id, edits.read(request), admin, reuse(check)), request.getHeader(BrowserRequests.HEADER));
    }

    @PutMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ApiSuccess<TestData> upload(
            @PathVariable @Pattern(regexp = States.UUID_PATTERN) String id,
            @RequestPart("file") MultipartFile file,
            @RequestAttribute(BrowserSessions.ADMIN) String admin,
            HttpServletRequest request)
            throws IOException, ServletException {
        if (request.getParts().size() != 1) throw BrowserErrors.malformed();
        var check = headers(request, true);
        UploadConfirmation review = check.base() != null && check.ids().isEmpty()
                ? new PrivateBaseline(check.base().equals("NONE") ? null : check.base())
                : reuse(check);
        return ApiSuccess.of(data.upload(id, file, admin, review), request.getHeader(BrowserRequests.HEADER));
    }

    private static ReuseLimits reuse(TestDataHeaders check) {
        return check.base() == null ? null : new ReuseLimits(check.base(), check.ids(), null);
    }

    private static TestDataHeaders headers(HttpServletRequest request, boolean zip) {
        return TestDataHeaders.read(
                Collections.list(request.getHeaders(TestDataHeaders.BASE)),
                Collections.list(request.getHeaders(TestDataHeaders.REUSE)),
                zip,
                () -> new BrowserErrors.Rejection(400, "VALIDATION_FAILED", "测试数据基线或运行限制确认格式有误。"));
    }
}
