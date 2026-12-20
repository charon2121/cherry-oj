package com.cherryoj.http;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Flow;
import org.junit.jupiter.api.Test;
import org.springframework.mock.http.MockHttpInputMessage;

class LimitedBodyTests {
    @Test
    void sizesAreMeasuredAcrossBuffersAndSubscriptionsStopOnOverflow() {
        var subscription = mock(Flow.Subscription.class);
        var body = new LimitedHttpBody(3);
        body.onSubscribe(subscription);
        body.onNext(List.of(ByteBuffer.wrap(new byte[] {1}), ByteBuffer.wrap(new byte[] {2, 3})));
        body.onNext(List.of(ByteBuffer.wrap(new byte[] {4})));
        var error = assertThrows(
                CompletionException.class,
                () -> body.getBody().toCompletableFuture().join());
        assertInstanceOf(LimitedHttpBody.TooLarge.class, error.getCause());
        verify(subscription).cancel();
        verify(subscription, times(2)).request(1);
    }

    @Test
    void exactLimitIsAcceptedAndInvalidLimitsCannotOverflow() throws Exception {
        byte[] data = {1, 2, 3};
        var body = new LimitedHttpBody(data.length);
        body.onSubscribe(mock(Flow.Subscription.class));
        body.onNext(List.of(ByteBuffer.wrap(data)));
        body.onComplete();
        assertArrayEquals(data, body.getBody().toCompletableFuture().join());
        var request = new MockHttpInputMessage(data);
        for (int invalid : new int[] {-1, 0, Integer.MAX_VALUE})
            assertThrows(
                    IllegalArgumentException.class,
                    () -> LimitedRequestBody.read(request, invalid, IllegalStateException::new));
        assertArrayEquals(
                data,
                LimitedRequestBody.read(request, data.length, IllegalStateException::new)
                        .getBody()
                        .readAllBytes());
    }
}
