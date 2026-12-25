package com.cherryoj.http;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Flow;
import org.junit.jupiter.api.Test;

class LimitedBodyTests {
    private static final class Subscription implements Flow.Subscription {
        final List<Long> requests = new ArrayList<>();
        int cancellations;

        @Override
        public void request(long n) {
            requests.add(n);
        }

        @Override
        public void cancel() {
            cancellations++;
        }
    }

    @Test
    void sizesAreMeasuredAcrossBuffersAndSubscriptionsStopOnOverflow() {
        var subscription = new Subscription();
        var body = new LimitedHttpBody(3);
        body.onSubscribe(subscription);
        body.onNext(List.of(ByteBuffer.wrap(new byte[] {1}), ByteBuffer.wrap(new byte[] {2, 3})));
        body.onNext(List.of(ByteBuffer.wrap(new byte[] {4})));
        var error = assertThrows(
                CompletionException.class,
                () -> body.getBody().toCompletableFuture().join());
        assertInstanceOf(LimitedHttpBody.TooLarge.class, error.getCause());
        assertEquals(1, subscription.cancellations);
        assertEquals(List.of(1L, 1L), subscription.requests);
    }

    @Test
    void responseAtTheExactLimitIsAccepted() {
        byte[] data = {1, 2, 3};
        var body = new LimitedHttpBody(data.length);
        var subscription = new Subscription();
        body.onSubscribe(subscription);
        body.onNext(List.of(ByteBuffer.wrap(data)));
        body.onComplete();
        assertArrayEquals(data, body.getBody().toCompletableFuture().join());
        assertEquals(0, subscription.cancellations);
    }
}
