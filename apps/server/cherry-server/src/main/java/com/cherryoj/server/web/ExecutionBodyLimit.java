package com.cherryoj.server.web;

import com.cherryoj.http.ExecutionJsonLimits;
import com.cherryoj.http.LimitedRequestBody;
import com.cherryoj.submissionservice.api.SubmissionException;
import java.io.IOException;
import java.lang.reflect.Type;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

@ControllerAdvice(assignableTypes = {CustomRunController.class, SubmissionsController.class})
final class ExecutionBodyLimit extends RequestBodyAdviceAdapter {
    @Override
    public boolean supports(MethodParameter p, Type t, Class<? extends HttpMessageConverter<?>> c) {
        return true;
    }

    @Override
    public HttpInputMessage beforeBodyRead(
            HttpInputMessage input, MethodParameter p, Type t, Class<? extends HttpMessageConverter<?>> c)
            throws IOException {
        return LimitedRequestBody.read(
                input,
                ExecutionJsonLimits.PUBLIC_RUN_BYTES,
                () -> new SubmissionException(HttpStatus.CONTENT_TOO_LARGE, "RUN_INPUT_TOO_LARGE", "请求正文过大。"));
    }
}
