package com.cherryoj.problemservice.storage;

import com.cherryoj.problemservice.config.TestDataStorageProperties;
import com.cherryoj.problemservice.domain.Sha256;
import com.cherryoj.problemservice.storage.TestDataMetadata.FileEntry;
import com.cherryoj.problemservice.storage.TestDataStore.AssetException;
import com.cherryoj.problemservice.storage.TestDataStore.Reason;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.DigestOutputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.CheckedInputStream;
import org.apache.commons.compress.archivers.zip.UnixStat;
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipFile;
import org.springframework.util.unit.DataSize;

/** 读取上传的 ZIP，产出已校验的测试点。目录发布由存储负责。 */
final class TestDataArchiveReader {
    private static final int DOS_DIRECTORY = 0x10;

    private static final Pattern WRAPPER_NAME = Pattern.compile("^[\\p{L}\\p{N}][\\p{L}\\p{N} ._-]{0,127}$");

    private final TestDataStorageProperties properties;

    TestDataArchiveReader(TestDataStorageProperties properties) {
        this.properties = properties;
    }

    /** 每个文件只解压一次。校验未完成的目录由调用方丢弃。 */
    TestDataMetadata.Document extract(Path path, Path directory, List<String> order) throws AssetException {
        try (ZipFile archive = ZipFile.builder()
                .setPath(path)
                .setCharset(StandardCharsets.UTF_8)
                .get()) {
            return extractEntries(archive, directory, order);
        } catch (IOException | RuntimeException error) {
            throw invalidZip(error);
        }
    }

    private TestDataMetadata.Document extractEntries(ZipFile archive, Path directory, List<String> order)
            throws IOException, AssetException {
        Map<String, Map<String, FileEntry>> pairs = new HashMap<>();
        Set<String> physicalNames = new HashSet<>();
        Set<String> wrappers = new HashSet<>();
        long remaining = properties.maxExpandedSize().toBytes();
        String wrapper = null;
        var entries = archive.getEntries();
        while (entries.hasMoreElements()) {
            ZipArchiveEntry entry = entries.nextElement();
            if (physicalNames.size() >= properties.maxFiles()) {
                throw new AssetException(Reason.TOO_MANY_FILES, null, String.valueOf(properties.maxFiles()));
            }
            String name = entry.getName();
            if (!isSafeEntryPath(name)) {
                throw new AssetException(Reason.UNSAFE_ENTRY_PATH);
            }
            if (!physicalNames.add(name)) {
                throw new AssetException(Reason.DUPLICATE_ENTRY, name);
            }
            if (!archive.canReadEntryData(entry) || !allowedType(entry)) {
                throw new AssetException(Reason.ENTRY_NOT_REGULAR_FILE, name);
            }
            MetadataPath metadata = metadataPath(name);
            if (metadata != null) {
                if (metadata.wrapper() != null) wrappers.add(metadata.wrapper());
                continue;
            }
            if (entry.isDirectory()) {
                wrappers.add(trimTrailingSlash(name));
                continue;
            }
            TestcasePath file = testcasePath(name);
            if (file == null) {
                throw new AssetException(Reason.UNEXPECTED_ENTRY, name);
            }
            if (pairs.isEmpty()) {
                wrapper = file.wrapper();
            } else if (!Objects.equals(wrapper, file.wrapper())) {
                throw new AssetException(Reason.MIXED_ROOTS, name);
            }
            var pair = pairs.computeIfAbsent(file.testcaseName(), ignored -> new HashMap<>());
            if (pair.containsKey(file.extension())) {
                throw new AssetException(Reason.DUPLICATE_ENTRY, file.logicalName());
            }
            var extracted = extractEntry(archive, entry, directory.resolve(file.logicalName()), remaining);
            remaining -= extracted.sizeBytes();
            pair.put(file.extension(), extracted);
        }
        if (pairs.isEmpty()) {
            throw new AssetException(Reason.NO_TESTCASES);
        }
        wrappers.remove(wrapper);
        var stray = wrappers.stream().sorted().findFirst();
        if (stray.isPresent()) {
            throw new AssetException(Reason.MIXED_ROOTS, stray.get() + "/");
        }
        return documentFor(pairs, order);
    }

    private static TestDataMetadata.Document documentFor(Map<String, Map<String, FileEntry>> pairs, List<String> order)
            throws AssetException {
        // 报出排在最前的那个缺失文件，例如只有 3.in 时是 3.out。
        var missing = pairs.entrySet().stream()
                .filter(pair -> pair.getValue().size() != 2)
                .map(pair -> pair.getKey() + (pair.getValue().containsKey("in") ? ".out" : ".in"))
                .sorted()
                .findFirst();
        if (missing.isPresent()) {
            throw new AssetException(Reason.CASE_PAIR_REQUIRED, missing.get());
        }
        if (pairs.size() > TestDataMetadata.MAX_CASES) {
            throw new AssetException(Reason.TOO_MANY_CASES, null, String.valueOf(TestDataMetadata.MAX_CASES));
        }
        if (order != null && (order.size() != pairs.size() || !new HashSet<>(order).equals(pairs.keySet()))) {
            throw new AssetException(Reason.ARCHIVE_CHANGED);
        }
        var names = order == null ? pairs.keySet().stream().sorted(TestDataMetadata.defaultOrder()) : order.stream();
        return TestDataMetadata.Document.of(names.map(name -> new TestDataMetadata.TestcaseEntry(
                        name, pairs.get(name).get("in"), pairs.get(name).get("out")))
                .toList());
    }

    private FileEntry extractEntry(ZipFile archive, ZipArchiveEntry entry, Path target, long remaining)
            throws IOException, AssetException {
        if (entry.getSize() > properties.maxEntrySize().toBytes()) {
            throw new AssetException(Reason.ENTRY_TOO_LARGE, entry.getName(), size(properties.maxEntrySize()));
        }
        var digest = Sha256.newDigest();
        var crc = new CRC32();
        var decoder = StandardCharsets.UTF_8.newDecoder();
        ByteBuffer encoded = ByteBuffer.allocate(8192);
        CharBuffer decoded = CharBuffer.allocate(encoded.capacity());
        long size = 0;
        try (var input = new CheckedInputStream(archive.getInputStream(entry), crc)) {
            try (var output =
                    new DigestOutputStream(Files.newOutputStream(target, StandardOpenOption.CREATE_NEW), digest)) {
                while (true) {
                    int offset = encoded.position();
                    int read = readEntry(input, encoded);
                    if (read == -1) break;
                    size += read;
                    checkSize(entry, size, remaining);
                    encoded.position(offset + read);
                    output.write(encoded.array(), offset, read);
                    decode(decoder, encoded, decoded, false);
                }
                decode(decoder, encoded, decoded, true);
            } catch (CharacterCodingException error) {
                throw new AssetException(Reason.FILE_NOT_UTF8, entry.getName());
            } catch (IOException error) {
                throw new AssetException(Reason.STORAGE_WRITE_FAILED, error);
            }
        }
        if (size != entry.getSize() || crc.getValue() != entry.getCrc()) {
            throw new AssetException(Reason.INVALID_ZIP, entry.getName());
        }
        return new FileEntry(size, HexFormat.of().formatHex(digest.digest()));
    }

    // 解压失败属于 ZIP 无效，不能与暂存目录写入失败混淆。
    private static int readEntry(InputStream input, ByteBuffer buffer) throws AssetException {
        try {
            return input.read(buffer.array(), buffer.position(), buffer.remaining());
        } catch (IOException error) {
            throw invalidZip(error);
        }
    }

    private void checkSize(ZipArchiveEntry entry, long bytes, long remaining) throws AssetException {
        if (bytes > properties.maxEntrySize().toBytes()) {
            throw new AssetException(Reason.ENTRY_TOO_LARGE, entry.getName(), size(properties.maxEntrySize()));
        }
        if (bytes > remaining) {
            throw new AssetException(Reason.EXPANDED_SIZE_EXCEEDED, null, size(properties.maxExpandedSize()));
        }
        long compressed = entry.getCompressedSize();
        if (bytes > 0 && (compressed <= 0 || (double) bytes / compressed > properties.maxCompressionRatio())) {
            throw new AssetException(
                    Reason.COMPRESSION_RATIO_EXCEEDED,
                    entry.getName(),
                    new java.math.BigDecimal(String.valueOf(properties.maxCompressionRatio()))
                            .stripTrailingZeros()
                            .toPlainString());
        }
    }

    private static void decode(
            java.nio.charset.CharsetDecoder decoder, ByteBuffer encoded, CharBuffer decoded, boolean end)
            throws CharacterCodingException {
        encoded.flip();
        while (true) {
            var result = decoder.decode(encoded, decoded.clear(), end);
            if (result.isError()) result.throwException();
            if (!result.isOverflow()) break;
        }
        encoded.compact();
    }

    private static boolean allowedType(ZipArchiveEntry entry) {
        int mode = entry.getUnixMode();
        // Python zipfile.writestr 可能只写入 0600，不携带文件类型。落盘时不应用这些权限。
        int type = mode & UnixStat.FILE_TYPE_FLAG;
        if (!entry.isDirectory() && (entry.getExternalAttributes() & DOS_DIRECTORY) != 0) return false;
        return (mode & ~0777) == 0 || type == (entry.isDirectory() ? UnixStat.DIR_FLAG : UnixStat.FILE_FLAG);
    }

    private static boolean isSafeEntryPath(String name) {
        if (name == null
                || name.isBlank()
                || name.length() > 512
                || name.startsWith("/")
                || name.indexOf('\\') >= 0
                || name.indexOf('\0') >= 0) {
            return false;
        }
        String candidate = trimTrailingSlash(name);
        if (candidate.isEmpty()) return false;
        for (String component : candidate.split("/", -1)) {
            if (component.isEmpty()
                    || component.equals(".")
                    || component.equals("..")
                    || component.chars().anyMatch(Character::isISOControl)) {
                return false;
            }
        }
        return true;
    }

    private static MetadataPath metadataPath(String name) {
        String candidate = trimTrailingSlash(name);
        if (candidate.equals("__MACOSX") || candidate.startsWith("__MACOSX/")) {
            return new MetadataPath(null);
        }
        int slash = candidate.indexOf('/');
        if (slash >= 0 && candidate.indexOf('/', slash + 1) >= 0) return null;
        String leaf = slash < 0 ? candidate : candidate.substring(slash + 1);
        if (!leaf.equals(".DS_Store") && !leaf.startsWith("._")) return null;
        return new MetadataPath(slash < 0 ? null : candidate.substring(0, slash));
    }

    private static TestcasePath testcasePath(String name) {
        int slash = name.indexOf('/');
        if (slash >= 0 && name.indexOf('/', slash + 1) >= 0) return null;
        String wrapper = slash < 0 ? null : name.substring(0, slash);
        String logicalName = slash < 0 ? name : name.substring(slash + 1);
        if (wrapper != null && !WRAPPER_NAME.matcher(wrapper).matches()) return null;
        Matcher matcher = TestDataMetadata.CASE_FILE.matcher(logicalName);
        return matcher.matches() ? new TestcasePath(wrapper, logicalName, matcher.group(1), matcher.group(2)) : null;
    }

    private static String trimTrailingSlash(String name) {
        return name.endsWith("/") ? name.substring(0, name.length() - 1) : name;
    }

    void stage(InputStream input, Path staged) throws IOException, AssetException {
        long limit = properties.maxArchiveSize().toBytes();
        try (OutputStream output = Files.newOutputStream(staged, StandardOpenOption.CREATE_NEW)) {
            byte[] buffer = new byte[8192];
            long totalBytes = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                totalBytes += read;
                if (totalBytes > limit)
                    throw new AssetException(Reason.ARCHIVE_TOO_LARGE, null, size(properties.maxArchiveSize()));
                output.write(buffer, 0, read);
            }
        }
    }

    private static AssetException invalidZip(Exception cause) {
        return new AssetException(Reason.INVALID_ZIP, cause);
    }

    private static String size(DataSize size) {
        return TestDataStorageProperties.readable(size);
    }

    private record MetadataPath(String wrapper) {}

    private record TestcasePath(String wrapper, String logicalName, String testcaseName, String extension) {}
}
