package com.cherryoj.problemservice.api;

import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.problemservice.application.TestDataService;
import com.cherryoj.problemservice.application.TestDataService.PrivateBaseline;
import com.cherryoj.problemservice.application.TestDataService.ReuseLimits;
import com.cherryoj.problemservice.application.TestDataService.UploadConfirmation;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;
import java.util.List;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.ObjectMapper;

@Validated
@RestController
@RequestMapping("/internal/admin/problems/{problemId}/test-data")
public class TestDataController {

    private static final String ID = AdminProblemDtos.UUID_PATTERN;

    private final TestDataService testData;
    private final JsonObjectRequest<TestDataDtos.EditTestDataRequest> editInput;

    public TestDataController(TestDataService testData, ObjectMapper json) {
        this.testData = testData;
        this.editInput = new JsonObjectRequest<>(
                json, 2 << 20, "测试数据编辑请求不能超过 2 MiB。", "测试数据编辑请求需要一个 JSON 对象。", TestDataDtos.EditTestDataRequest::parse);
    }

    @GetMapping
    ResponseEntity<TestDataDtos.TestData> get(@PathVariable @Pattern(regexp = ID) String problemId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(testData.get(problemId));
    }

    @GetMapping(value = "/files/{fileName}", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    ResponseEntity<InputStreamResource> file(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @PathVariable @Pattern(regexp = TestDataDtos.FILE_NAME_PATTERN) String fileName,
            @RequestParam @Pattern(regexp = TestDataDtos.DIGEST_PATTERN) String digest) {
        var file = testData.getFile(problemId, fileName, digest);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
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
    ResponseEntity<TestDataDtos.TestData> edit(
            @PathVariable @Pattern(regexp = ID) String problemId, HttpServletRequest request) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(testData.edit(
                        problemId,
                        editInput.read(request),
                        CurrentCall.requireUser().id(),
                        confirmation(
                                request,
                                singleHeader(request, "X-Test-Data-Base"),
                                singleHeader(request, "X-Reuse-Limits"))));
    }

    /** 上传即替换：题目只有一份测试数据。 */
    @PutMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ResponseEntity<TestDataDtos.TestData> upload(
            @PathVariable @Pattern(regexp = ID) String problemId,
            @RequestPart("file") MultipartFile file,
            HttpServletRequest request) {
        String base = singleHeader(request, "X-Test-Data-Base");
        String reuse = singleHeader(request, "X-Reuse-Limits");
        UploadConfirmation review;
        if (base != null && reuse == null) {
            if (!base.equals("NONE") && !base.matches(TestDataDtos.DIGEST_PATTERN)) throw invalidConfirmation();
            review = new PrivateBaseline(base.equals("NONE") ? null : base);
        } else {
            review = confirmation(request, base, reuse);
        }
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(testData.upload(problemId, file, CurrentCall.requireUser().id(), review));
    }

    private static ReuseLimits confirmation(HttpServletRequest request, String base, String reuse) {
        if (base == null && reuse == null) return null;
        if (base == null || !base.matches(TestDataDtos.DIGEST_PATTERN) || reuse == null || reuse.length() > 1183)
            throw invalidConfirmation();
        List<String> ids = List.of(reuse.split(",", -1));
        if (ids.size() > 32
                || ids.stream().anyMatch(id -> !id.matches(ID))
                || ids.stream().distinct().count() != ids.size()) throw invalidConfirmation();
        return new ReuseLimits(base, ids, CurrentCall.requireUser(), request.getHeader("traceparent"));
    }

    private static String singleHeader(HttpServletRequest request, String name) {
        var values = request.getHeaders(name);
        if (!values.hasMoreElements()) return null;
        String value = values.nextElement();
        if (values.hasMoreElements()) throw invalidConfirmation();
        return value;
    }

    private static ProblemApiException invalidConfirmation() {
        return new ProblemApiException(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "测试数据基线或运行限制确认格式有误。");
    }
}
