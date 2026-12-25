package com.cherryoj.server.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.function.Supplier;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRequestHandler;
import org.springframework.security.web.csrf.XorCsrfTokenRequestAttributeHandler;

/** 保留 Spring 的动态掩码，只接受单个请求头，禁止回退到 URL 或表单参数。 */
final class HeaderCsrfHandler implements CsrfTokenRequestHandler {
    private final XorCsrfTokenRequestAttributeHandler masked = new XorCsrfTokenRequestAttributeHandler();

    @Override
    public void handle(HttpServletRequest request, HttpServletResponse response, Supplier<CsrfToken> token) {
        masked.handle(request, response, token);
    }

    @Override
    public String resolveCsrfTokenValue(HttpServletRequest request, CsrfToken token) {
        var values = request.getHeaders(token.getHeaderName());
        if (!values.hasMoreElements() || values.nextElement().isBlank() || values.hasMoreElements()) return null;
        return masked.resolveCsrfTokenValue(request, token);
    }
}
