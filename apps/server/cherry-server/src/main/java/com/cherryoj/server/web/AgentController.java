package com.cherryoj.server.web;

import com.cherryoj.agent.AgentConnections;
import com.cherryoj.agent.AgentDtos.*;
import com.cherryoj.agent.AgentService;
import com.cherryoj.server.agent.AgentStream;
import com.cherryoj.server.web.api.ApiSuccess;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/admin/agent")
final class AgentController {
    private static final String CHAT = "/conversations/{conversationId}";
    private static final String CONNECTION = "/connections/{connectionId}";
    private static final String BOT = "/bots/{botId}";
    private static final String MEMORY = BOT + "/memories";
    private final AgentService service;
    private final AgentConnections connections;
    private final AgentStream stream;
    private final BrowserSessions sessions;

    AgentController(AgentService service, AgentConnections connections, AgentStream stream, BrowserSessions sessions) {
        this.service = service;
        this.connections = connections;
        this.stream = stream;
        this.sessions = sessions;
    }

    record Items<T>(List<T> items) {}

    @ExceptionHandler(AsyncRequestNotUsableException.class)
    void disconnected() {
        // 切换会话会中止 fetch。已断开的输出流不能再写一份 JSON 错误。
    }

    @GetMapping("/config")
    ApiSuccess<Config> config(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(connections.config(owner), requestId);
    }

    @PutMapping("/config")
    ApiSuccess<Config> updateConfig(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody ConfigUpdate body) {
        return ApiSuccess.of(connections.save(owner, body), requestId);
    }

    @DeleteMapping("/config")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteConfig(@RequestAttribute(BrowserSessions.ADMIN) String owner, @RequestParam @Min(0) long version) {
        connections.delete(owner, version);
    }

    @PostMapping("/connections")
    ApiSuccess<Config> createConnection(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody ConnectionRequest body) {
        return ApiSuccess.of(connections.create(owner, body), requestId);
    }

    @PutMapping(CONNECTION)
    ApiSuccess<Config> updateConnection(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String connectionId,
            @RequestBody ConnectionRequest body) {
        return ApiSuccess.of(connections.update(owner, connectionId, body), requestId);
    }

    @PutMapping(CONNECTION + "/default")
    ApiSuccess<Config> setDefaultConnection(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String connectionId,
            @RequestBody Version body) {
        return ApiSuccess.of(connections.setDefault(owner, connectionId, body.version()), requestId);
    }

    @DeleteMapping(CONNECTION)
    ApiSuccess<Config> deleteConnection(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String connectionId,
            @RequestParam @Min(0) long version) {
        return ApiSuccess.of(connections.delete(owner, connectionId, version), requestId);
    }

    @GetMapping("/bots")
    ApiSuccess<Items<Bot>> bots(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(new Items<>(service.bots(owner)), requestId);
    }

    @PostMapping("/bots")
    ApiSuccess<Bot> createBot(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody BotRequest body) {
        return ApiSuccess.of(service.createBot(owner, body), requestId);
    }

    @PutMapping(BOT)
    ApiSuccess<Bot> updateBot(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody BotUpdate body,
            @PathVariable String botId) {
        return ApiSuccess.of(service.updateBot(owner, botId, body), requestId);
    }

    @PutMapping(BOT + "/enabled")
    ApiSuccess<Bot> setEnabled(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String botId,
            @Valid @RequestBody BotEnabled body) {
        return ApiSuccess.of(service.setEnabled(owner, botId, body), requestId);
    }

    @PostMapping(BOT + "/copy")
    ApiSuccess<Bot> copyBot(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String botId,
            @Valid @RequestBody BotCopy body) {
        return ApiSuccess.of(service.copyBot(owner, botId, body), requestId);
    }

    @DeleteMapping(BOT + "/history")
    ApiSuccess<Bot> clearHistory(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String botId,
            @RequestParam @Min(0) long version,
            @RequestParam @Min(0) long revision) {
        return ApiSuccess.of(service.clearHistory(owner, botId, version, revision), requestId);
    }

    @DeleteMapping(BOT)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteBot(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @PathVariable String botId,
            @RequestParam @Min(0) long version,
            @RequestParam @Min(0) long revision) {
        service.deleteBot(owner, botId, version, revision);
    }

    @GetMapping(MEMORY)
    ApiSuccess<Items<Memory>> memories(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String botId) {
        return ApiSuccess.of(new Items<>(service.memories(owner, botId)), requestId);
    }

    @PostMapping(MEMORY)
    ApiSuccess<Memory> remember(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody MemoryRequest body,
            @PathVariable String botId) {
        return ApiSuccess.of(service.remember(owner, botId, body), requestId);
    }

    @PutMapping(MEMORY + "/{memoryId}")
    ApiSuccess<Memory> editMemory(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody MemoryUpdate body,
            @PathVariable String botId,
            @PathVariable String memoryId) {
        return ApiSuccess.of(service.editMemory(owner, botId, memoryId, body), requestId);
    }

    @DeleteMapping(MEMORY + "/{memoryId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteMemory(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @PathVariable String botId,
            @PathVariable String memoryId,
            @RequestParam @Min(0) long version) {
        service.deleteMemory(owner, botId, memoryId, version);
    }

    @GetMapping("/conversations")
    ApiSuccess<Items<Conversation>> conversations(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId) {
        return ApiSuccess.of(new Items<>(service.conversations(owner)), requestId);
    }

    @PutMapping(CHAT + "/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void markRead(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @PathVariable String conversationId,
            @RequestBody ReadRequest body) {
        service.markRead(owner, conversationId, body.sequence());
    }

    @GetMapping(CHAT)
    ApiSuccess<Detail> detail(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String conversationId,
            @RequestParam(required = false) Long before) {
        return ApiSuccess.of(service.detail(owner, conversationId, before), requestId);
    }

    @PostMapping(CHAT + "/messages")
    @ResponseStatus(HttpStatus.ACCEPTED)
    ApiSuccess<Message> send(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody MessageRequest body,
            @PathVariable String conversationId,
            HttpServletResponse response) {
        var message = service.send(owner, conversationId, body);
        response.setHeader("Location", "/api/admin/agent/conversations/" + conversationId);
        return ApiSuccess.of(message, requestId);
    }

    @PostMapping(CHAT + "/runs/{runId}/stop")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void stop(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @PathVariable String conversationId,
            @PathVariable String runId) {
        service.stop(owner, conversationId, runId);
    }

    @GetMapping(CHAT + "/actions/{actionId}")
    ApiSuccess<ActionDetail> action(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String conversationId,
            @PathVariable String actionId) {
        return ApiSuccess.of(service.action(owner, conversationId, actionId), requestId);
    }

    @PostMapping(CHAT + "/actions/{actionId}/revert")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void revert(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestBody Version body,
            @PathVariable String conversationId,
            @PathVariable String actionId) {
        service.revert(owner, conversationId, actionId, body.version());
    }

    @PostMapping(CHAT + "/actions/{actionId}/decision")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void decide(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestBody Decision body,
            @PathVariable String conversationId,
            @PathVariable String actionId) {
        service.decide(owner, conversationId, actionId, body);
    }

    @GetMapping(CHAT + "/artifacts/{artifactId}")
    ApiSuccess<ArtifactDetail> artifact(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @PathVariable String conversationId,
            @PathVariable String artifactId) {
        return ApiSuccess.of(service.artifact(owner, conversationId, artifactId), requestId);
    }

    @PostMapping(CHAT + "/triggers")
    ApiSuccess<Trigger> addTrigger(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @RequestHeader(BrowserRequests.HEADER) String requestId,
            @RequestBody TriggerRequest body,
            @PathVariable String conversationId) {
        return ApiSuccess.of(service.addTrigger(owner, conversationId, body), requestId);
    }

    @DeleteMapping(CHAT + "/triggers/{triggerId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteTrigger(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            @PathVariable String conversationId,
            @PathVariable String triggerId) {
        service.deleteTrigger(owner, conversationId, triggerId);
    }

    @GetMapping(value = "/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter events(
            @RequestAttribute(BrowserSessions.ADMIN) String owner,
            HttpServletRequest request,
            HttpServletResponse response) {
        response.setHeader("X-Accel-Buffering", "no");
        return stream.open(owner, sessions.streamAccess(request, owner));
    }
}
