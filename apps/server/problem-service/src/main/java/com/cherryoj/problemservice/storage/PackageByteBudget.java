package com.cherryoj.problemservice.storage;

import com.cherryoj.problemservice.api.ProblemApiException;
import java.io.FilterInputStream;
import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import org.springframework.http.HttpStatus;

/** 同时适用于未知 Content-Length 的请求和 JSON 转义后的实际输出。 */
final class PackageByteBudget {
    private final String field;
    private final long limit;
    private long count;

    PackageByteBudget(String field, long limit) {
        this.field = field;
        this.limit = limit;
    }

    long count() {
        return count;
    }

    void add(long bytes) {
        count += bytes;
        if (count > limit) {
            throw new ProblemApiException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "PAYLOAD_TOO_LARGE",
                    field + " 已达 " + count + " 字节，上限为 " + limit + " 字节。");
        }
    }

    InputStream limit(InputStream source) {
        return new FilterInputStream(source) {
            @Override
            public int read() throws IOException {
                int next = in.read();
                if (next != -1) add(1);
                return next;
            }

            @Override
            public int read(byte[] buffer, int offset, int length) throws IOException {
                int read = in.read(buffer, offset, length);
                if (read > 0) add(read);
                return read;
            }
        };
    }

    OutputStream limit(OutputStream target) {
        return new FilterOutputStream(target) {
            @Override
            public void write(int next) throws IOException {
                add(1);
                out.write(next);
            }

            @Override
            public void write(byte[] buffer, int offset, int length) throws IOException {
                add(length);
                out.write(buffer, offset, length);
            }
        };
    }
}
