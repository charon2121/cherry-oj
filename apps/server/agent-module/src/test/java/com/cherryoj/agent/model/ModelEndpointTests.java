package com.cherryoj.agent.model;

import static org.junit.jupiter.api.Assertions.*;

import java.net.InetAddress;
import java.net.UnknownHostException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ModelEndpointTests {
    @Test
    void appendsResponsesOnlyOnceAndKeepsProviderPathAndPort() {
        assertEquals("https://api.openai.com/v1", ModelEndpoint.normalize("HTTPS://API.OPENAI.COM:443/v1/"));
        assertEquals(
                "https://models.example.org:8443/Gateway-v2/openai/v1/responses",
                ModelEndpoint.responses("https://models.example.org:8443/Gateway-v2/openai/v1/responses/")
                        .toString());
        assertEquals("https://example.org", ModelEndpoint.normalize("https://example.org/responses"));
        assertEquals(
                "https://example.org/responses",
                ModelEndpoint.responses("https://example.org").toString());
        assertEquals("https://example.org:8443/v2", ModelEndpoint.normalize("https://example.org:8443/v2"));
        assertEquals("https://123.api.example.org", ModelEndpoint.normalize("https://123.api.example.org"));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "http://example.org/v1",
                "file:///etc/passwd",
                "https:////example.org/v1",
                "https://@example.org/v1",
                "https://name:secret@example.org/v1",
                "https://example.org/?key=secret",
                "https://example.org/#secret",
                "https://example.org/%2e%2e/v1",
                "https://example.org/../v1",
                "https://example.org/v1/.",
                "https://example.org//v1",
                "https://example.org/v1//",
                "https://example.org/v1/responses/responses",
                "https://example.org:0",
                "https://example.org:65536",
                "https://example.org:",
                "https://example.org./",
                "https://localhost",
                "https://x.localhost",
                "https://10.1",
                "https://2130706433",
                "https://123456789012345678901",
                "https://1.2.3.000000000000000000001",
                "https://1.2.3.04",
                "https://0x7f.0.0.1",
                "https://127.0.0.0x1",
                "https://0x08080808",
                "https://0177.0.0.1",
                "https://models.local",
                "https://metadata.google.internal",
                "https://[fe80::1%25eth0]",
                "https://secret\r\n.example.org"
            })
    void rejectsAmbiguousPrivateOrCredentialBearingUrls(String raw) {
        var error = assertThrows(IllegalArgumentException.class, () -> ModelEndpoint.normalize(raw));
        assertFalse(error.getMessage().contains("secret"));
        assertNull(error.getCause());
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "0.0.0.0",
                "0.1.2.3",
                "10.0.0.1",
                "100.64.0.1",
                "100.127.255.255",
                "127.0.0.1",
                "168.63.129.16",
                "169.254.169.254",
                "172.16.0.1",
                "172.31.255.255",
                "192.0.0.170",
                "192.0.2.1",
                "192.88.99.1",
                "192.168.0.1",
                "198.18.0.1",
                "198.19.0.1",
                "198.51.100.1",
                "203.0.113.1",
                "224.0.0.1",
                "240.0.0.1",
                "255.255.255.255",
                "::",
                "::1",
                "::ffff:127.0.0.1",
                "64:ff9b::a00:1",
                "100::1",
                "2001::1",
                "2001:db8::1",
                "2002:0a01::1",
                "3fff::1",
                "fc00::1",
                "fd00::1",
                "fe80::1",
                "ff00::1"
            })
    void rejectsNonPublicLiteralsAndDnsAnswers(String address) {
        String host = address.contains(":") ? "[" + address + "]" : address;
        assertThrows(IllegalArgumentException.class, () -> ModelEndpoint.normalize("https://" + host + "/v1"));
        assertThrows(UnknownHostException.class, () -> ModelEndpoint.PUBLIC_DNS.resolve(address, 443));
    }

    @Test
    void validatesTheWholeAnswerAndConnectsOnlyToResolvedAddresses() throws Exception {
        assertThrows(
                UnknownHostException.class,
                () -> ModelEndpoint.publicAddresses(
                        InetAddress.getByName("1.1.1.1"), InetAddress.getByName("192.168.2.1")));
        for (String ip : new String[] {"1.1.1.1", "2606:4700:4700::1111"}) {
            String host = ip.contains(":") ? "[" + ip + "]" : ip;
            assertEquals("https://" + host, ModelEndpoint.normalize("https://" + host));
            var candidate = ModelEndpoint.PUBLIC_DNS.resolve(ip, 443).getFirst();
            assertFalse(candidate.isUnresolved());
            assertEquals(InetAddress.getByName(ip), candidate.getAddress());
        }
    }
}
