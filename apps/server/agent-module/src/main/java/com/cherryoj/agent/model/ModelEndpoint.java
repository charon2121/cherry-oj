package com.cherryoj.agent.model;

import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.Locale;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.core5.net.InetAddressUtils;

public final class ModelEndpoint {
    private static final String RESPONSES = "/responses";

    private ModelEndpoint() {}

    /** 保存时只做本地校验。连接时仍需用受限的 DNS 解析器核对每个候选地址。 */
    public static String normalize(String baseUrl) {
        if (baseUrl == null || baseUrl.length() > 1024) throw invalid();
        URI uri;
        try {
            uri = new URI(baseUrl);
        } catch (URISyntaxException error) {
            // 解析异常可能包含误粘贴到地址里的凭据。
            throw invalid();
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())
                || uri.getHost() == null
                || uri.getRawUserInfo() != null
                || uri.getRawQuery() != null
                || uri.getRawFragment() != null
                || uri.getRawAuthority().endsWith(":")
                || uri.getPort() == 0
                || uri.getPort() > 65535) throw invalid();

        var host = uri.getHost().toLowerCase(Locale.ROOT);
        validateHost(host);
        var path = uri.getRawPath();
        if (path.endsWith("/")) path = path.substring(0, path.length() - 1);
        if (!path.isEmpty()) {
            for (String segment : path.substring(1).split("/", -1)) {
                if (!segment.matches("[A-Za-z0-9._~-]+") || segment.equals(".") || segment.equals(".."))
                    throw invalid();
            }
        }
        if (path.endsWith(RESPONSES)) {
            path = path.substring(0, path.length() - RESPONSES.length());
            if (path.endsWith(RESPONSES)) throw invalid();
        }
        String port = uri.getPort() == -1 || uri.getPort() == 443 ? "" : ":" + uri.getPort();
        return "https://" + host + port + path;
    }

    static URI responses(String baseUrl) {
        return URI.create(normalize(baseUrl) + RESPONSES);
    }

    private static void validateHost(String host) {
        if (host.contains("%")) throw invalid();
        // 只转换确定的 IP 字面量。JDK 对过长数字和部分非标准写法会回退到 DNS。
        if (host.startsWith("[") || InetAddressUtils.isIPv4(host)) {
            try {
                var address = InetAddress.getByName(host);
                if (!isPublic(address) || (address.getAddress().length == 4 && !host.equals(address.getHostAddress())))
                    throw invalid();
            } catch (UnknownHostException error) {
                throw invalid();
            }
            return;
        }
        if (!host.contains(".")
                || host.length() > 253
                || !host.substring(host.lastIndexOf('.') + 1).matches("[a-z][a-z0-9-]*")
                || host.endsWith(".localhost")
                || host.endsWith(".local")
                || host.endsWith(".internal")
                || host.endsWith(".localdomain")
                || host.equals("home.arpa")
                || host.endsWith(".home.arpa")) throw invalid();
        for (String label : host.split("\\.")) if (label.length() > 63) throw invalid();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Model base URL must be a public HTTPS address");
    }

    // 由连接管理器直接使用检查过的 InetAddress 建立套接字，TLS 仍按原域名校验。
    static final DnsResolver PUBLIC_DNS = new DnsResolver() {
        @Override
        public InetAddress[] resolve(String host) throws UnknownHostException {
            return publicAddresses(InetAddress.getAllByName(host));
        }

        @Override
        public String resolveCanonicalHostname(String host) {
            return host;
        }
    };

    static InetAddress[] publicAddresses(InetAddress... addresses) throws UnknownHostException {
        if (addresses.length == 0) throw new UnknownHostException();
        for (var address : addresses) if (!isPublic(address)) throw new UnknownHostException();
        return addresses;
    }

    // 补齐 JDK 未作为内网识别的共享、文档、保留、过渡与平台专用地址段。
    private static boolean isPublic(InetAddress address) {
        if (address.isAnyLocalAddress()
                || address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isMulticastAddress()) return false;
        var bytes = address.getAddress();
        int first = bytes[0] & 255;
        int second = bytes[1] & 255;
        int third = bytes[2] & 255;
        if (bytes.length == 4) {
            return first != 0
                    && first < 224
                    && !(first == 100 && second >= 64 && second <= 127)
                    && !(first == 168 && second == 63 && third == 129 && bytes[3] == 16)
                    && !(first == 192 && second == 0 && (third == 0 || third == 2))
                    && !(first == 192 && second == 88 && third == 99)
                    && !(first == 198 && (second == 18 || second == 19))
                    && !(first == 198 && second == 51 && third == 100)
                    && !(first == 203 && second == 0 && third == 113);
        }
        int prefix = (first << 8) | second;
        return prefix >= 0x2000
                && prefix < 0x4000
                && !(prefix == 0x2001 && third <= 1)
                && !(prefix == 0x2001 && third == 0x0d && (bytes[3] & 255) == 0xb8)
                && prefix != 0x2002
                && !(prefix == 0x3fff && third < 0x10);
    }
}
