package com.cherryoj.server.files;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;

final class PngImages {
    private static final long SIGNATURE = 0x89504e470d0a1a0aL;
    private static final int IHDR = 0x49484452;
    private static final int IDAT = 0x49444154;
    private static final int IEND = 0x49454e44;
    private static final int ANIMATION_CONTROL = 0x6163544c; // acTL

    private PngImages() {}

    static byte[] square(byte[] source, int side) {
        // ImageIO 可以读取缺少结束块或带额外尾部的图片。先检查容器和像素尺寸再分配像素缓冲。
        verify(source, side);
        var reader = ImageIO.getImageReadersByFormatName("PNG").next();
        BufferedImage image;
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(source))) {
            reader.setInput(input, true, true);
            image = reader.read(0);
        } catch (IOException | RuntimeException invalid) {
            throw new IllegalArgumentException("PNG 解码失败", invalid);
        } finally {
            reader.dispose();
        }
        // 只转存像素，去掉文字、位置、色彩配置等附带数据。
        var clean = new BufferedImage(side, side, BufferedImage.TYPE_INT_ARGB);
        clean.setRGB(0, 0, side, side, image.getRGB(0, 0, side, side, null, 0, side), 0, side);
        var encoded = new ByteArrayOutputStream();
        try (var output = new MemoryCacheImageOutputStream(encoded)) {
            if (!ImageIO.write(clean, "png", output)) throw new IllegalStateException("未安装 PNG 编码器");
        } catch (IOException failure) {
            throw new IllegalStateException("PNG 编码失败", failure);
        }
        return encoded.toByteArray();
    }

    private static void verify(byte[] source, int side) {
        var bytes = ByteBuffer.wrap(source);
        if (bytes.remaining() < 33 || bytes.getLong() != SIGNATURE) throw new IllegalArgumentException("PNG 文件头无效");
        var crc = new CRC32();
        boolean pixels = false;
        while (bytes.remaining() >= 12) {
            int length = bytes.getInt();
            int offset = bytes.position();
            int type = bytes.getInt();
            if (length < 0 || length > bytes.remaining() - 4) throw new IllegalArgumentException("PNG 数据块长度无效");
            crc.reset();
            crc.update(source, offset, length + 4);
            bytes.position(offset + 4 + length);
            if (bytes.getInt() != (int) crc.getValue()) throw new IllegalArgumentException("PNG 校验失败");
            if (offset == 12) {
                if (type != IHDR || length != 13 || bytes.getInt(16) != side || bytes.getInt(20) != side)
                    throw new IllegalArgumentException("PNG 图像尺寸无效");
            } else if (type == IHDR || type == ANIMATION_CONTROL) {
                throw new IllegalArgumentException("PNG 只支持单幅图像");
            } else if (type == IDAT) {
                pixels = true;
            } else if (type == IEND) {
                if (pixels && length == 0 && !bytes.hasRemaining()) return;
                break;
            }
        }
        throw new IllegalArgumentException("PNG 文件结束块无效");
    }
}
