package com.cherryoj.problemservice.api;

import com.cherryoj.identity.resource.CurrentCall;
import com.cherryoj.problemservice.application.TestDataService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.Pattern;
import java.io.IOException;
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
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;

@Validated
@RestController
@RequestMapping("/internal/admin/problems/{problemId}/test-data")
public class TestDataController {

    private static final String ID = AdminProblemDtos.UUID_PATTERN;
    private static final int MAX_EDIT_BODY_BYTES = 2 << 20;

    private final TestDataService testData;
    private final ObjectMapper json;

    public TestDataController(TestDataService testData, ObjectMapper json) {
        this.testData = testData;
        this.json = json;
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
                        problemId, readEdit(request), CurrentCall.requireUser().id()));
    }

    /** 上传即替换：题目只有一份测试数据。 */
    @PutMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ResponseEntity<TestDataDtos.TestData> upload(
            @PathVariable @Pattern(regexp = ID) String problemId, @RequestPart("file") MultipartFile file) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(testData.upload(problemId, file, CurrentCall.requireUser().id()));
    }

    private TestDataDtos.EditTestDataRequest readEdit(HttpServletRequest request) {
        try {
            byte[] bytes = request.getInputStream().readNBytes(MAX_EDIT_BODY_BYTES + 1);
            if (bytes.length > MAX_EDIT_BODY_BYTES) {
                throw new ProblemApiException(HttpStatus.PAYLOAD_TOO_LARGE, "PAYLOAD_TOO_LARGE", "测试数据编辑请求不能超过 2 MiB。");
            }
            var body = json.reader()
                    .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(bytes);
            if (body == null || !body.isObject()) throw invalidEditBody();
            return TestDataDtos.EditTestDataRequest.parse(body);
        } catch (IOException | JacksonException error) {
            throw invalidEditBody();
        }
    }

    private static ProblemApiException invalidEditBody() {
        return new ProblemApiException(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "测试数据编辑请求需要一个 JSON 对象。");
    }
}
