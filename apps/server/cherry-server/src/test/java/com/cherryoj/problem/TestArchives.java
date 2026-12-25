package com.cherryoj.problem;

import com.cherryoj.problem.application.TestDataService.ZipUpload;
import java.io.ByteArrayInputStream;

public final class TestArchives {
    private TestArchives() {}

    public static ZipUpload uploadZip(byte[] bytes) {
        return new ZipUpload(bytes.length, () -> new ByteArrayInputStream(bytes));
    }
}
