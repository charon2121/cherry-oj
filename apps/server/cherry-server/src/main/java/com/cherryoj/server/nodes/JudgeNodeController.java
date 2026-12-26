package com.cherryoj.server.nodes;

import com.cherryoj.judging.api.JudgeNodeDtos;
import com.cherryoj.judging.api.JudgingApiException;
import com.cherryoj.judging.application.JudgeNodeRegistry;
import com.cherryoj.server.web.api.HttpFailures;
import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/judge-nodes/v1")
final class JudgeNodeController {
    private final JudgeNodeRegistry registry;
    private final ApplicationEventPublisher events;

    JudgeNodeController(JudgeNodeRegistry registry, ApplicationEventPublisher events) {
        this.registry = registry;
        this.events = events;
    }

    @PostMapping("/register")
    public JudgeNodeDtos.Lease register(@Valid @RequestBody JudgeNodeDtos.Registration request) {
        var lease = registry.register(request);
        events.publishEvent(new NodeRegistered());
        return lease;
    }

    @PostMapping("/heartbeat")
    public JudgeNodeDtos.Lease heartbeat(@Valid @RequestBody JudgeNodeDtos.Heartbeat request) {
        return registry.heartbeat(request);
    }

    // 节点协议只返回 code 和 detail，不暴露解析器细节。
    @ExceptionHandler(JudgingApiException.class)
    ResponseEntity<Map<String, String>> problem(JudgingApiException error) {
        return ResponseEntity.status(HttpFailures.status(error.kind()))
                .body(Map.of("code", error.code(), "detail", error.getMessage()));
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    ResponseEntity<Map<String, String>> invalid(Exception ignored) {
        return ResponseEntity.badRequest()
                .body(Map.of("code", "NODE_INVALID_REQUEST", "detail", "Node request invalid"));
    }
}
