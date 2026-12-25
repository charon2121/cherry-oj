package com.cherryoj.server.web;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;

/** 按实际字节数限制正文，缺少 Content-Length 时也在 JSON 解码前生效。 */
record LimitedRequestBody(int maxBytes, String code, String detail) {
    LimitedRequestBody {
        if (maxBytes <= 0 || maxBytes == Integer.MAX_VALUE)
            throw new IllegalArgumentException("invalid request body limit");
    }

    byte[] read(InputStream input) throws IOException {
        byte[] bytes = input.readNBytes(maxBytes + 1);
        if (bytes.length > maxBytes) throw new BrowserErrors.Rejection(413, code, detail);
        return bytes;
    }

    HttpInputMessage buffer(HttpInputMessage input) throws IOException {
        byte[] bytes = read(input.getBody());
        return new HttpInputMessage() {
            @Override
            public InputStream getBody() {
                return new ByteArrayInputStream(bytes);
            }

            @Override
            public HttpHeaders getHeaders() {
                return input.getHeaders();
            }
        };
    }
}
