package com.cherryoj.server.web;

import com.cherryoj.contract.States;
import com.cherryoj.server.files.AvatarFiles;
import com.cherryoj.server.web.api.ApiSuccess;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/files")
final class AdminFilesController {
    private static final LimitedRequestBody PNG =
            new LimitedRequestBody(AvatarFiles.MAX_BYTES, "PAYLOAD_TOO_LARGE", "头像不能超过 2 MiB。");
    private final AvatarFiles files;

    AdminFilesController(AvatarFiles files) {
        this.files = files;
    }

    record Upload(UUID id) {}

    @PostMapping(value = "/avatars", consumes = MediaType.IMAGE_PNG_VALUE)
    ApiSuccess<Upload> upload(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            HttpServletRequest request)
            throws IOException {
        byte[] bytes = PNG.read(request.getInputStream());
        if (bytes.length == 0) throw BrowserErrors.malformed();
        try {
            return ApiSuccess.of(new Upload(files.upload(owner, bytes)), requestId);
        } catch (IllegalArgumentException invalid) {
            throw new BrowserErrors.Rejection(422, "VALIDATION_FAILED", "请上传裁剪后的 512 × 512 PNG 图片。");
        } catch (IOException error) {
            throw unavailable(error);
        }
    }

    @GetMapping(value = "/{fileId}", produces = MediaType.IMAGE_PNG_VALUE)
    ResponseEntity<byte[]> get(@RequestAttribute(BrowserSessions.ADMIN) String owner, @PathVariable String fileId) {
        if (!fileId.matches(States.UUID_PATTERN)) throw BrowserErrors.malformed();
        try {
            byte[] bytes = files.get(owner, UUID.fromString(fileId))
                    .orElseThrow(() -> new BrowserErrors.Rejection(404, "NOT_FOUND", "文件不存在或已过期。"));
            return ResponseEntity.ok()
                    .contentType(MediaType.IMAGE_PNG)
                    .contentLength(bytes.length)
                    .body(bytes);
        } catch (IOException error) {
            throw unavailable(error);
        }
    }

    private static BrowserErrors.Rejection unavailable(IOException error) {
        LoggerFactory.getLogger(AdminFilesController.class)
                .warn("file.storage.failed type={}", error.getClass().getSimpleName());
        return new BrowserErrors.Rejection(503, "SERVICE_UNAVAILABLE", "文件暂时无法存取，请稍后重试。");
    }
}
