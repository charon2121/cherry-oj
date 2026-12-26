package com.cherryoj.server.web;

import com.cherryoj.contract.ExecutionLimits;
import java.io.IOException;
import java.lang.reflect.Type;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

@ControllerAdvice(assignableTypes = {CustomRunController.class, SubmissionsController.class, AgentController.class})
final class ExecutionBodyLimit extends RequestBodyAdviceAdapter {
    // JSON 转义后每个原始字节最多占 6 字节，另给元数据预留 128 KiB。解码后仍按字段分别校验。
    private static final int MAX_BODY_BYTES =
            128 * 1024 + 6 * (ExecutionLimits.MAX_SOURCE_BYTES + ExecutionLimits.MAX_INPUT_BYTES);
    private static final LimitedRequestBody BODY =
            new LimitedRequestBody(MAX_BODY_BYTES, "RUN_INPUT_TOO_LARGE", "请求正文过大。");
    private static final LimitedRequestBody AGENT =
            new LimitedRequestBody(256 * 1024, "AGENT_INPUT_TOO_LARGE", "对话请求正文过大。");

    @Override
    public boolean supports(MethodParameter p, Type t, Class<? extends HttpMessageConverter<?>> c) {
        return true;
    }

    @Override
    public HttpInputMessage beforeBodyRead(
            HttpInputMessage input, MethodParameter p, Type t, Class<? extends HttpMessageConverter<?>> c)
            throws IOException {
        return (p.getContainingClass() == AgentController.class ? AGENT : BODY).buffer(input);
    }
}
