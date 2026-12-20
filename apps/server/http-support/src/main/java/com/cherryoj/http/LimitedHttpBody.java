package com.cherryoj.http;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** 在订阅阶段限流，不能先聚合不受限正文再检查长度。 */
public final class LimitedHttpBody implements HttpResponse.BodySubscriber<byte[]> {
    public static final class TooLarge extends IOException {}

    public static HttpClient newClient(Duration connectTimeout) {
        return HttpClient.newBuilder()
                .connectTimeout(connectTimeout)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    // JDK 21 的请求超时不能覆盖 ofInputStream 之后的读取。等待完整正文，超时或中断即取消订阅。
    public static HttpResponse<byte[]> send(HttpClient client, HttpRequest request, int maxBytes, Duration timeout)
            throws IOException, InterruptedException {
        var subscriber = new LimitedHttpBody(maxBytes);
        long budget = timeout.toNanos();
        long start = System.nanoTime();
        var future = client.sendAsync(request, ignored -> subscriber);
        try {
            return future.get(budget - (System.nanoTime() - start), TimeUnit.NANOSECONDS);
        } catch (TimeoutException error) {
            throw new HttpTimeoutException("response deadline exceeded");
        } catch (ExecutionException error) {
            if (error.getCause() instanceof IOException io) throw io;
            throw new IOException("HTTP exchange failed", error.getCause());
        } finally {
            if (!future.isDone()) future.cancel(true);
        }
    }

    private final int limit;
    private final CompletableFuture<byte[]> result = new CompletableFuture<>();
    private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    private Flow.Subscription subscription;

    public LimitedHttpBody(int limit) {
        if (limit < 1) throw new IllegalArgumentException("positive body limit required");
        this.limit = limit;
    }

    @Override
    public CompletionStage<byte[]> getBody() {
        return result;
    }

    @Override
    public void onSubscribe(Flow.Subscription value) {
        subscription = value;
        value.request(1);
    }

    @Override
    public void onNext(List<ByteBuffer> buffers) {
        for (var buffer : buffers) {
            if (buffer.remaining() > limit - bytes.size()) {
                result.completeExceptionally(new TooLarge());
                subscription.cancel();
                return;
            }
            byte[] chunk = new byte[buffer.remaining()];
            buffer.get(chunk);
            bytes.writeBytes(chunk);
        }
        subscription.request(1);
    }

    @Override
    public void onError(Throwable error) {
        result.completeExceptionally(error);
    }

    @Override
    public void onComplete() {
        result.complete(bytes.toByteArray());
    }
}
