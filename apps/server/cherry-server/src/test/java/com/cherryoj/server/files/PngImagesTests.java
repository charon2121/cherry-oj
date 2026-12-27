package com.cherryoj.server.files;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

class PngImagesTests {
    @Test
    void keepsOnlyPixelsAndRejectsAnimationOrTrailingData() throws IOException {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(16, 16, BufferedImage.TYPE_INT_ARGB), "png", bytes);
        byte[] plain = bytes.toByteArray();
        byte[] tagged = insert(plain, "tEXtComment\0private location");
        assertThat(PngImages.square(tagged, 16)).isEqualTo(PngImages.square(plain, 16));
        byte[] animated = insert(plain, "acTL\0\0\0\2\0\0\0\0");
        assertThatIllegalArgumentException().isThrownBy(() -> PngImages.square(animated, 16));
        bytes.write(1);
        assertThatIllegalArgumentException().isThrownBy(() -> PngImages.square(bytes.toByteArray(), 16));
    }

    private byte[] insert(byte[] png, String chunk) throws IOException {
        var bytes = new ByteArrayOutputStream();
        var output = new DataOutputStream(bytes);
        var crc = new CRC32();
        byte[] data = chunk.getBytes(StandardCharsets.US_ASCII);
        crc.update(data);
        output.write(png, 0, 33);
        output.writeInt(data.length - 4);
        output.write(data);
        output.writeInt((int) crc.getValue());
        output.write(png, 33, png.length - 33);
        return bytes.toByteArray();
    }
}
