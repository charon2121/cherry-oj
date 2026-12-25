package com.cherryoj.http;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;

public final class LoginClientIp {
    private final List<CidrRule> trustedProxies;

    public LoginClientIp(List<String> trustedProxies) {
        this.trustedProxies = parseTrustedProxies(trustedProxies);
    }

    public String resolve(String remoteAddress, String forwardedFor) {
        InetAddress directAddress = remoteAddress == null ? null : parseLiteralIp(remoteAddress);
        if (directAddress == null) return "unknown";
        String directIp = directAddress.getHostAddress();
        if (trustedProxies.isEmpty() || !isTrustedProxy(directAddress)) {
            return directIp;
        }
        if (forwardedFor == null || forwardedFor.isBlank()) {
            return directIp;
        }
        // 从右向左跳过可信代理链，取最右侧首个不可信 IP，防止客户端伪造左侧 X-Forwarded-For 绕过限流。
        String[] parts = forwardedFor.split(",");
        for (int i = parts.length - 1; i >= 0; i--) {
            String candidate = parts[i].trim();
            if (candidate.isEmpty()) continue;
            InetAddress parsed = parseLiteralIp(candidate);
            if (parsed == null) continue;
            if (!isTrustedProxy(parsed)) {
                return parsed.getHostAddress();
            }
        }
        return directIp;
    }

    private boolean isTrustedProxy(InetAddress address) {
        for (CidrRule rule : trustedProxies) {
            if (rule.matches(address)) {
                return true;
            }
        }
        return false;
    }

    private static List<CidrRule> parseTrustedProxies(List<String> rawEntries) {
        if (rawEntries == null || rawEntries.isEmpty()) {
            return List.of();
        }
        var rules = new ArrayList<CidrRule>();
        for (String entry : rawEntries) {
            if (entry == null || entry.isBlank()) continue;
            for (String token : entry.split(",")) {
                String trimmed = token.trim();
                if (!trimmed.isEmpty()) {
                    rules.add(CidrRule.parse(trimmed));
                }
            }
        }
        return List.copyOf(rules);
    }

    private static InetAddress parseLiteralIp(String literal) {
        // 仅接受纯 IP 字面量，绝不做 DNS 解析。
        if (!literal.matches("[0-9.]+") && !(literal.contains(":") && literal.matches("[0-9a-fA-F:.]+"))) {
            return null;
        }
        try {
            return InetAddress.getByName(literal);
        } catch (UnknownHostException error) {
            return null;
        }
    }

    private record CidrRule(byte[] network, int prefixBits) {
        static CidrRule parse(String spec) {
            String[] parts = spec.split("/", 2);
            InetAddress address = parseLiteralIp(parts[0].trim());
            if (address == null) {
                throw new IllegalArgumentException("Invalid trusted proxy IP/CIDR: " + spec);
            }
            byte[] bytes = address.getAddress();
            int maxBits = bytes.length * 8;
            int prefix = parts.length == 2 ? Integer.parseInt(parts[1].trim()) : maxBits;
            if (prefix < 0 || prefix > maxBits) {
                throw new IllegalArgumentException("Invalid trusted proxy CIDR prefix: " + spec);
            }
            return new CidrRule(bytes, prefix);
        }

        boolean matches(InetAddress candidate) {
            byte[] other = candidate.getAddress();
            if (other.length != network.length) {
                return false;
            }
            int fullBytes = prefixBits / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (network[i] != other[i]) return false;
            }
            int remainingBits = prefixBits % 8;
            if (remainingBits == 0) return true;
            int mask = 0xFF << (8 - remainingBits);
            return (network[fullBytes] & mask) == (other[fullBytes] & mask);
        }
    }
}
